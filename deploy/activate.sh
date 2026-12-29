#!/usr/bin/env bash
# =============================================================================
# Kourses — activation d'une release sur le serveur (root).
# =============================================================================
# Lancé par deploy.sh après l'envoi de la release dans /opt/kourses/.incoming :
#   1. provision.sh (idempotent : paquets, env, base, SELinux, systemd, nginx, TLS) ;
#   2. préparation de backend.new / frontend.new (droits, SELinux, anciens assets
#      conservés pour les onglets encore ouverts sur la version précédente) ;
#   3. bascule : release actuelle -> *.prev, nouvelle -> en place ;
#   4. redémarrage de kourses-backend, vérification de /api/health (version attendue) ;
#      en cas d'échec : journal, retour automatique à la release précédente, erreur ;
#   5. nginx -t && reload.
#
# Retour manuel à la release précédente :
#   sudo bash /opt/kourses/.incoming/deploy/activate.sh --rollback
#
# Variables : KOURSES_ROLLBACK=0 (pas de retour automatique), KOURSES_HEALTH_TRIES (45 × 2 s),
#             GEMINI_API_KEY / CERTBOT_EMAIL (transmises à provision.sh).
# =============================================================================
set -euo pipefail
umask 022

readonly APP_HOME="/opt/kourses"
readonly INCOMING="${APP_HOME}/.incoming"
readonly SERVICE="kourses-backend"
readonly HEALTH_URL="http://127.0.0.1:8081/api/health"
readonly NODE_BIN="/usr/local/bin/kourses-node"  # lien posé par provision.sh
HEALTH_TRIES="${KOURSES_HEALTH_TRIES:-45}"
AUTO_ROLLBACK="${KOURSES_ROLLBACK:-1}"
RESTART_TS=""   # heure du dernier redémarrage du service (journal affiché en cas d'échec)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

log()  { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33m[attention]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[ERREUR]\033[0m %s\n' "$*" >&2; exit 1; }

selinux_enabled() { command -v selinuxenabled >/dev/null 2>&1 && selinuxenabled; }

release_version() { sed -n 's/^KOURSES_VERSION=//p' "$1/release.env" 2>/dev/null | tail -n1; }
is_backend_release()  { [[ -f "$1/dist/server.js" ]]; }
is_frontend_release() { [[ -f "$1/index.html" ]]; }

http_get() {
  if command -v curl >/dev/null; then
    curl -fsS --max-time 5 "$1"
  else
    "${NODE_BIN}" -e 'fetch(process.argv[1]).then(async (r) => { if (!r.ok) process.exit(1); process.stdout.write(await r.text()); }, () => process.exit(1))' "$1"
  fi
}

# Vrai si /api/health répond { ok: true } avec la version attendue ('' = toute version).
health_matches() {
  "${NODE_BIN}" -e '
    const [body, expected] = process.argv.slice(1);
    let j; try { j = JSON.parse(body); } catch { process.exit(1); }
    process.exit(j && j.ok === true && (!expected || j.version === expected) ? 0 : 1);
  ' "$1" "$2"
}

wait_healthy() {
  local expected="$1" i body
  [[ "${HEALTH_TRIES}" =~ ^[0-9]+$ ]] || HEALTH_TRIES=45
  for ((i = 1; i <= HEALTH_TRIES; i++)); do
    if body="$(http_get "${HEALTH_URL}" 2>/dev/null)" && health_matches "${body}" "${expected}"; then
      info "Santé OK après ${i} essai(s) : ${body}"
      return 0
    fi
    # Service en échec définitif (limite de redémarrages atteinte) : inutile d'attendre.
    if systemctl is-failed --quiet "${SERVICE}"; then break; fi
    sleep 2
  done
  return 1
}

# Cette sortie est recopiée dans les journaux GitHub Actions, PUBLICS (dépôt public) :
# on n'y montre que les messages émis depuis le dernier redémarrage, sans les lignes
# de requêtes et en masquant ce qui identifie les membres ou donne accès à des
# données (IP, URL de médias servis sans authentification, codes d'invitation).
# Le journal complet est copié dans un fichier root 0600 sur le serveur.
redact_journal() {
  { grep -v -e '"incoming request"' -e '"request completed"' || true; } \
    | sed -E -e 's/"req":\{[^}]*\}/"req":"[masqué]"/g' \
             -e 's/"(remoteAddress|ip|ips|x-forwarded-for|x-real-ip)":("[^"]*"|\[[^]]*\])/"\1":"[masqué]"/g' \
             -e 's#/api/(media|auth/invitation)/[^"[:space:]]*#/api/\1/[masqué]#g'
}

show_logs() {
  # Ne doit jamais échouer (set -e) : le retour automatique à la release précédente suit.
  local full since=()
  if [[ -n "${RESTART_TS}" ]]; then since=(--since "${RESTART_TS}"); fi
  full="/var/log/kourses-deploy-$(date +%Y%m%d-%H%M%S).log"
  if ( umask 077 && : > "${full}" ) 2>/dev/null; then
    { systemctl --no-pager --full status "${SERVICE}" 2>&1 || true
      journalctl -u "${SERVICE}" -n 300 --no-pager -o short-iso 2>&1 || true; } >> "${full}" 2>/dev/null || true
  else
    full=""
  fi
  printf '\n----- systemctl status %s -----\n' "${SERVICE}" >&2
  systemctl --no-pager --full --lines=0 status "${SERVICE}" 2>&1 | head -n 15 >&2 || true
  printf '\n----- journalctl -u %s (depuis le redémarrage, requêtes masquées) -----\n' "${SERVICE}" >&2
  journalctl -u "${SERVICE}" "${since[@]}" --no-pager -o short-iso 2>&1 | redact_journal | tail -n 80 >&2 || true
  if [[ -n "${full}" ]]; then
    printf '\nJournal complet (sur le serveur, lisible par root seulement) : %s\n' "${full}" >&2
  fi
}

restart_backend() {
  RESTART_TS="$(date '+%Y-%m-%d %H:%M:%S')"
  systemctl reset-failed "${SERVICE}" 2>/dev/null || true
  systemctl enable --quiet "${SERVICE}"
  systemctl restart "${SERVICE}"
}

relabel_frontend() {
  if selinux_enabled; then restorecon -R "${APP_HOME}/frontend" 2>/dev/null || true; fi
}

reload_nginx() {
  local out
  if ! out="$(nginx -t 2>&1)"; then
    printf '%s\n' "${out}" >&2
    die "nginx -t échoue : nginx n'a pas été rechargé (configuration en service inchangée)."
  fi
  systemctl reload nginx
  info "nginx rechargé."
}

# Contrôle de bout en bout via nginx (sur le serveur lui-même) : avertissement seulement,
# la release étant déjà saine côté backend.
check_vhost() {
  command -v curl >/dev/null || return 0
  local domain="courses.argeneo.fr" scheme=http port=80
  if [[ -f "/etc/letsencrypt/live/${domain}/fullchain.pem" ]]; then scheme=https; port=443; fi
  if curl -fsS --max-time 10 --resolve "${domain}:${port}:127.0.0.1" "${scheme}://${domain}/api/health" >/dev/null 2>&1; then
    info "nginx sert Kourses : ${scheme}://${domain}/"
  else
    warn "nginx ne répond pas correctement sur ${scheme}://${domain}/api/health depuis le serveur (voir /var/log/nginx/kourses.error.log)."
  fi
}

# Échange release courante <-> précédente (pour le retour en arrière).
swap_with_prev() {
  local name="$1" dir="${APP_HOME}/$1"
  [[ -d "${dir}.prev" ]] || return 1
  rm -rf -- "${dir}.swap"
  if [[ -d "${dir}" ]]; then mv -- "${dir}" "${dir}.swap"; fi
  mv -- "${dir}.prev" "${dir}"
  if [[ -d "${dir}.swap" ]]; then mv -- "${dir}.swap" "${dir}.prev"; fi
  info "${name} : release précédente remise en place."
}

do_rollback() {
  log "Retour à la release précédente"
  [[ -d "${APP_HOME}/backend.prev" ]] || die "Aucune release précédente (${APP_HOME}/backend.prev absent)."
  swap_with_prev backend
  swap_with_prev frontend || warn "Pas de frontend précédent : frontend actuel conservé."
  relabel_frontend
  restart_backend
  if wait_healthy "$(release_version "${APP_HOME}/backend")"; then
    info "Release $(release_version "${APP_HOME}/backend") active."
  else
    show_logs
    die "La release précédente ne répond pas non plus."
  fi
}

validate_incoming() {
  local f
  for f in backend/dist/server.js backend/dist/cli.js backend/package.json backend/release.env frontend/index.html; do
    [[ -f "${INCOMING}/${f}" ]] || die "Release incomplète : ${INCOMING}/${f} absent."
  done
  [[ -d "${INCOMING}/backend/node_modules" ]] || die "Release incomplète : node_modules de production absent."
  compgen -G "${INCOMING}/backend/migrations/*.sql" >/dev/null || die "Release incomplète : aucune migration SQL."
  [[ -n "$(release_version "${INCOMING}/backend")" ]] || die "Version de release illisible (backend/release.env)."
}

prepare_new() {
  local new_b="${APP_HOME}/backend.new" new_f="${APP_HOME}/frontend.new" cur_f="${APP_HOME}/frontend"
  rm -rf -- "${new_b}" "${new_f}" "${APP_HOME}/backend.failed" "${APP_HOME}/frontend.failed"
  cp -a -- "${INCOMING}/backend" "${new_b}"
  cp -a -- "${INCOMING}/frontend" "${new_f}"

  # Liste des assets propres à cette build (fichier caché, jamais servi par nginx).
  if [[ -d "${new_f}/assets" ]]; then
    ( cd "${new_f}" && find assets -type f | LC_ALL=C sort ) > "${new_f}/.kourses-own-assets"
  else
    : > "${new_f}/.kourses-own-assets"
  fi
  # Conserve les assets de la build précédente : un onglet ouvert avant le
  # déploiement peut encore charger ses modules (pages chargées à la demande).
  local kept=0 rel
  if [[ -f "${cur_f}/.kourses-own-assets" ]]; then
    while IFS= read -r rel; do
      [[ "${rel}" =~ ^assets/[A-Za-z0-9._@+~/-]+$ && "${rel}" != *..* ]] || continue
      [[ -f "${cur_f}/${rel}" && ! -e "${new_f}/${rel}" ]] || continue
      mkdir -p -- "$(dirname "${new_f}/${rel}")"
      cp -p -- "${cur_f}/${rel}" "${new_f}/${rel}"
      kept=$((kept + 1))
    done < "${cur_f}/.kourses-own-assets"
  fi
  (( kept == 0 )) || info "${kept} asset(s) de la build précédente conservé(s)."

  chown -R root:root "${new_b}" "${new_f}"
  chmod -R u+rwX,go+rX,go-w "${new_b}" "${new_f}"
  # Étiquette finale posée AVANT la bascule : nginx lit les fichiers dès le mv.
  if selinux_enabled; then chcon -R -t httpd_sys_content_t "${new_f}"; fi
}

switch_release() {
  local name dir
  for name in backend frontend; do
    dir="${APP_HOME}/${name}"
    if [[ -d "${dir}" ]]; then
      if { [[ "${name}" == backend ]] && is_backend_release "${dir}"; } || \
         { [[ "${name}" == frontend ]] && is_frontend_release "${dir}"; }; then
        rm -rf -- "${dir}.prev"
        mv -- "${dir}" "${dir}.prev"
      else
        rm -rf -- "${dir}"   # dossier vide créé par provision.sh (premier déploiement)
      fi
    fi
    # Dossier absent (bascule interrompue) : le .prev existant est conservé.
    mv -- "${dir}.new" "${dir}"
  done
}

auto_rollback() {
  local name dir
  for name in backend frontend; do
    dir="${APP_HOME}/${name}"
    [[ -d "${dir}.prev" ]] || continue
    rm -rf -- "${dir}.failed"
    mv -- "${dir}" "${dir}.failed"
    mv -- "${dir}.prev" "${dir}"
  done
  relabel_frontend
  restart_backend
  if wait_healthy "$(release_version "${APP_HOME}/backend")"; then
    warn "Release précédente $(release_version "${APP_HOME}/backend") remise en service. Release en échec conservée dans ${APP_HOME}/backend.failed."
  else
    show_logs
    warn "La release précédente ne répond pas non plus : intervention manuelle nécessaire."
  fi
}

main() {
  [[ ${EUID} -eq 0 ]] || die "activate.sh doit être lancé en root (sudo)."
  exec 9>/run/lock/kourses-deploy.lock
  flock -w 900 9 || die "Un autre déploiement de Kourses est en cours."

  if [[ "${1:-}" == "--rollback" ]]; then
    do_rollback
    exit 0
  fi
  [[ $# -eq 0 ]] || die "Argument inconnu : $1 (seul --rollback est accepté)."

  validate_incoming
  local version previous=""
  version="$(release_version "${INCOMING}/backend")"
  if is_backend_release "${APP_HOME}/backend"; then previous="$(release_version "${APP_HOME}/backend")"; fi
  log "Activation de Kourses ${version}${previous:+ (actuellement ${previous})}"

  bash "${SCRIPT_DIR}/provision.sh"

  log "Bascule de la release"
  prepare_new
  switch_release
  relabel_frontend
  info "backend et frontend ${version} en place (précédents : ${APP_HOME}/*.prev)."

  log "Redémarrage de ${SERVICE} et vérification de santé"
  restart_backend
  if ! wait_healthy "${version}"; then
    show_logs
    if [[ "${AUTO_ROLLBACK}" == "1" && -d "${APP_HOME}/backend.prev" ]]; then
      log "Échec : retour automatique à la release précédente"
      auto_rollback
      die "Le backend ${version} ne répond pas sur ${HEALTH_URL} : déploiement annulé (voir le journal ci-dessus)."
    fi
    die "Le backend ${version} ne répond pas sur ${HEALTH_URL} (voir le journal ci-dessus)."
  fi

  log "nginx"
  reload_nginx
  check_vhost
  log "Assistant IA"
  # Information seulement (jamais bloquant) ; le message ne contient aucun secret.
  if [[ -x /usr/local/bin/kourses-cli ]]; then
    timeout 300 /usr/local/bin/kourses-cli ai-check --probe --bisect 2>&1 | grep -E '^Gemini' | tail -n 25 || warn "Test de Gemini impossible."
  fi
  # Appels des 3 derniers jours (étiquettes, raisons d'échec, durées : aucune donnée du foyer).
  if [[ -f "${SCRIPT_DIR}/bin/gemini-journal-summary.mjs" ]]; then
    journalctl -u kourses-backend --since "-3 days" -o cat 2>/dev/null \
      | timeout 30 "${NODE_BIN}" "${SCRIPT_DIR}/bin/gemini-journal-summary.mjs" 2>/dev/null \
      | head -n 20 || warn "Résumé des appels à Gemini impossible."
  fi
  log "Kourses ${version} est en service."
}

main "$@"
