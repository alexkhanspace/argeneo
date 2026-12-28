#!/usr/bin/env bash
# =============================================================================
# Kourses — provisioning du VPS (root, idempotent, rejoué à chaque déploiement)
# =============================================================================
# Cible : VPS Rocky Linux 10 (compatible EL9) qui héberge DÉJÀ Argeneo.
# Règle d'or : ne jamais rien casser d'Argeneo.
#   - aucun fichier d'Argeneo n'est lu ni modifié (seul nginx -t parcourt sa conf) ;
#   - PostgreSQL n'est jamais redémarré ni rechargé, pg_hba.conf jamais modifié ;
#   - le pare-feu est seulement vérifié (http/https), jamais modifié ;
#   - nginx n'est rechargé qu'après un « nginx -t » réussi ; en cas d'échec la
#     configuration précédente du vhost Kourses est restaurée.
#
# Appelé automatiquement par activate.sh (lui-même lancé par deploy.sh), ou à la main :
#   sudo bash /opt/kourses/.incoming/deploy/provision.sh
#
# Variables d'environnement facultatives :
#   GEMINI_API_KEY    si non vide : écrite/mise à jour dans /etc/kourses/kourses.env
#   CERTBOT_EMAIL     e-mail du compte Let's Encrypt (sinon compte existant ou sans e-mail)
#   KOURSES_NO_SWAP=1 ne jamais créer de fichier d'échange
#   KOURSES_NO_CERTBOT=1  ne pas demander de certificat
#
# Ce script peut aussi être « sourcé » (tests) : seules les fonctions sont
# définies, rien n'est exécuté (voir deploy/tests/nginx-render-test.sh).
# =============================================================================
set -euo pipefail

# --- Constantes -----------------------------------------------------------------
readonly APP_USER="kourses"
readonly APP_HOME="/opt/kourses"
readonly BACKEND_DIR="${APP_HOME}/backend"
readonly FRONTEND_DIR="${APP_HOME}/frontend"
readonly INCOMING_DIR="${APP_HOME}/.incoming"
readonly DATA_DIR="/var/lib/kourses"
readonly MEDIA_DIR="${DATA_DIR}/media"
readonly BACKUP_DIR="/var/backups/kourses"
readonly ETC_DIR="/etc/kourses"
readonly ENV_FILE="${ETC_DIR}/kourses.env"
readonly SHARE_DIR="/usr/local/share/kourses"
readonly DOMAIN="courses.argeneo.fr"
readonly REFERENCE_DOMAIN="argeneo.fr"   # même VPS : sert à vérifier le DNS
readonly PUBLIC_URL="https://${DOMAIN}"
readonly BACKEND_PORT="8081"
readonly NGINX_CONF="/etc/nginx/conf.d/${DOMAIN}.conf"
readonly ACME_WEBROOT="/var/www/html"
readonly LE_DIR="/etc/letsencrypt"
readonly CERT_DIR="${LE_DIR}/live/${DOMAIN}"
readonly LE_SSL_OPTIONS="${LE_DIR}/options-ssl-nginx.conf"
readonly LE_DHPARAM="${LE_DIR}/ssl-dhparams.pem"
readonly CERTBOT_FAILURE_MARK="${DATA_DIR}/.certbot-last-failure"
# Chemin stable utilisé par systemd et les scripts : lien vers le binaire Node réel
# (sur EL10, le paquet nodejs peut installer /usr/bin/node-22 sans /usr/bin/node).
readonly NODE_BIN="/usr/local/bin/kourses-node"
readonly NODE_MIN_MAJOR=20
readonly SWAP_FILE="/swapfile"
readonly SWAP_SIZE_MB=2048
readonly SWAP_MIN_FREE_KB=$((6 * 1024 * 1024))   # 6 Go libres minimum avant de créer le swap

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

# --- Journalisation -------------------------------------------------------------
log()  { printf '\n\033[1;32m==>\033[0m %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33m[attention]\033[0m %s\n' "$*" >&2; WARNINGS+=("$*"); }
die()  { printf '\033[1;31m[ERREUR]\033[0m %s\n' "$*" >&2; exit 1; }
WARNINGS=()

TMP_DIR=""
cleanup_tmp() { if [[ -n "${TMP_DIR}" && -d "${TMP_DIR}" ]]; then rm -rf -- "${TMP_DIR}"; fi; }

selinux_enabled() { command -v selinuxenabled >/dev/null 2>&1 && selinuxenabled; }
relabel() { if selinux_enabled; then restorecon -R "$@" 2>/dev/null || true; fi; }

# Compare deux versions « x.y.z » : vrai si $1 >= $2.
version_ge() { [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" == "$2" ]]; }

# Installe $1 vers $2 (mode $3) seulement si le contenu diffère. Vrai si modifié.
install_if_changed() {
  local src="$1" dest="$2" mode="$3"
  if [[ -f "${dest}" ]] && cmp -s "${src}" "${dest}"; then
    chmod "${mode}" "${dest}"
    return 1
  fi
  install -m "${mode}" -o root -g root "${src}" "${dest}"
  relabel "${dest}"
  return 0
}

# =============================================================================
# Rendu du vhost nginx (fonction pure : stdout uniquement, testable hors serveur)
#   $1 modèle   $2 tls (1|0)   $3 http2 (directive|listen|none)
#   $4 fichier d'options TLS à inclure ('' = réglages de repli)   $5 dhparam ('' = aucun)
# =============================================================================
render_nginx_conf() {
  local template="$1" tls="$2" http2="$3" ssl_options="$4" dhparam="$5" mode_label
  [[ -f "${template}" ]] || { echo "modèle nginx introuvable : ${template}" >&2; return 2; }
  if [[ "${tls}" == "1" ]]; then mode_label="HTTPS (certificat Let's Encrypt présent)"; else mode_label="HTTP seul (pas encore de certificat)"; fi
  awk -v tls="${tls}" -v http2="${http2}" -v sslopt="${ssl_options}" -v dh="${dhparam}" -v mode="${mode_label}" '
    function indent_of(s) { match(s, /^[ \t]*/); return substr(s, 1, RLENGTH) }
    function fail(msg) { err = msg " (ligne " NR ")"; exit 2 }
    BEGIN {
      in_header = 1; depth = 0; active = 1; err = ""
      print "# ============================================================================="
      print "# Kourses — vhost nginx GÉNÉRÉ par deploy/provision.sh à partir du modèle"
      print "# deploy/nginx/courses.argeneo.fr.conf. Mode : " mode "."
      print "# Ne pas modifier à la main : ce fichier est réécrit à chaque déploiement."
      print "# ============================================================================="
    }
    {
      line = $0
      # En-tête du modèle (documentation de sa syntaxe) : non recopié.
      if (in_header) { if (line ~ /^#/ && line !~ /^#@/) next; in_header = 0 }
      t = line; sub(/^[ \t]+/, "", t); sub(/[ \t]+$/, "", t)
      if (t == "#@if tls") { if (depth) fail("#@if imbriqué"); depth = 1; cond = (tls == "1"); active = cond; next }
      if (t == "#@else")   { if (!depth) fail("#@else sans #@if"); active = !cond; next }
      if (t == "#@endif")  { if (!depth) fail("#@endif sans #@if"); depth = 0; active = 1; next }
      if (!active) next
      if (t ~ /^#@/) {
        ind = indent_of(line)
        if (t == "#@http2") { if (http2 == "directive") print ind "http2 on;"; next }
        if (t == "#@ssl_dhparam") { if (dh != "") print ind "ssl_dhparam " dh ";"; next }
        if (t == "#@ssl_options") {
          if (sslopt != "") { print ind "include " sslopt ";" }
          else {
            print ind "ssl_protocols TLSv1.2 TLSv1.3;"
            print ind "ssl_prefer_server_ciphers off;"
            print ind "ssl_session_timeout 1d;"
            print ind "ssl_session_cache shared:kourses_ssl:10m;"
            print ind "ssl_session_tickets off;"
          }
          next
        }
        fail("directive de modèle inconnue : " t)
      }
      gsub(/@@LISTEN_HTTP2@@/, (http2 == "listen" ? " http2" : ""), line)
      if (line ~ /@@[A-Z0-9_]+@@/) fail("jeton inconnu")
      print line
    }
    END {
      if (err == "" && depth) err = "#@if non fermé"
      if (err != "") { print "rendu nginx : " err > "/dev/stderr"; exit 2 }
    }
  ' "${template}"
}

# Mode HTTP/2 selon la version de nginx installée.
nginx_http2_mode() {
  local v build
  # Sorties capturées avant grep : pas de SIGPIPE possible avec pipefail.
  build="$(nginx -V 2>&1 || true)"
  if [[ "${build}" != *--with-http_v2_module* ]]; then echo none; return; fi
  v="$(sed -n 's|.*nginx/\([0-9][0-9.]*\).*|\1|p' <<< "${build}" | head -n1)"
  if [[ -n "${v}" ]] && version_ge "${v}" "1.25.1"; then echo directive; else echo listen; fi
}

cert_present() { [[ -f "${CERT_DIR}/fullchain.pem" && -f "${CERT_DIR}/privkey.pem" ]]; }

# =============================================================================
# Étapes
# =============================================================================

step_preflight() {
  [[ ${EUID} -eq 0 ]] || die "provision.sh doit être lancé en root (sudo)."
  [[ -r /etc/os-release ]] || die "/etc/os-release introuvable : système non pris en charge."
  local id_like
  # shellcheck disable=SC1091
  id_like="$(. /etc/os-release && printf '%s %s' "${ID:-}" "${ID_LIKE:-}")"
  # shellcheck disable=SC1091
  EL_MAJOR="$(. /etc/os-release && printf '%s' "${VERSION_ID%%.*}")"
  [[ "${id_like}" == *rhel* || "${id_like}" == *fedora* || "${id_like}" == *centos* ]] \
    || die "Système non pris en charge (${id_like}) : Rocky/RHEL 9 ou 10 attendu."
  [[ "${EL_MAJOR}" =~ ^[0-9]+$ ]] || die "Version du système illisible."
  info "Système : $(. /etc/os-release && printf '%s' "${PRETTY_NAME:-EL ${EL_MAJOR}}")"
  command -v systemctl >/dev/null || die "systemd requis."
  command -v nginx >/dev/null || die "nginx est introuvable : il devrait déjà servir Argeneo."
  [[ -f "${SCRIPT_DIR}/nginx/${DOMAIN}.conf" ]] || die "Modèle nginx absent à côté du script (${SCRIPT_DIR}/nginx)."
  [[ -f "${SCRIPT_DIR}/postgres/setup.sql" ]] || die "postgres/setup.sql absent à côté du script."
}

# Fichier d'échange : protège aussi Argeneo contre l'OOM-killer (3,5 Go, pas de swap).
step_swap() {
  log "Mémoire d'échange (swap)"
  if [[ "${KOURSES_NO_SWAP:-0}" == "1" ]]; then info "KOURSES_NO_SWAP=1 : étape ignorée."; return; fi
  if [[ -n "$(swapon --noheadings --show 2>/dev/null || true)" ]]; then
    info "Un swap est déjà actif : rien à faire."; return
  fi
  if grep -Eq '^[[:space:]]*[^#[:space:]]+[[:space:]]+[^[:space:]]+[[:space:]]+swap[[:space:]]' /etc/fstab; then
    warn "Un swap est déclaré dans /etc/fstab mais inactif : non modifié (à vérifier : swapon -a)."; return
  fi
  if [[ -e "${SWAP_FILE}" ]]; then
    warn "${SWAP_FILE} existe déjà sans être actif : non modifié."; return
  fi
  local fstype avail_kb
  fstype="$(stat -f -c %T / 2>/dev/null || echo inconnu)"
  if [[ "${fstype}" == "btrfs" ]]; then warn "Système de fichiers btrfs : swap non créé automatiquement."; return; fi
  avail_kb="$(df -Pk / | awk 'NR == 2 { print $4 }')"
  if [[ ! "${avail_kb}" =~ ^[0-9]+$ ]] || (( avail_kb < SWAP_MIN_FREE_KB )); then
    warn "Moins de 6 Go libres sur / : swap non créé."; return
  fi
  info "Création de ${SWAP_FILE} (${SWAP_SIZE_MB} Mo)…"
  if ! ( umask 077 && dd if=/dev/zero of="${SWAP_FILE}" bs=1M count="${SWAP_SIZE_MB}" status=none ); then
    rm -f -- "${SWAP_FILE}"; warn "Écriture de ${SWAP_FILE} impossible : swap non créé."; return
  fi
  chmod 0600 "${SWAP_FILE}"
  mkswap -L kourses-swap "${SWAP_FILE}" >/dev/null
  if selinux_enabled; then
    if [[ "$(matchpathcon -n "${SWAP_FILE}" 2>/dev/null || true)" != *swapfile_t* ]] && command -v semanage >/dev/null; then
      semanage fcontext -a -t swapfile_t "${SWAP_FILE}" 2>/dev/null || true
    fi
    restorecon "${SWAP_FILE}" 2>/dev/null || chcon -t swapfile_t "${SWAP_FILE}" 2>/dev/null || true
  fi
  if ! swapon "${SWAP_FILE}"; then
    rm -f -- "${SWAP_FILE}"; warn "swapon a échoué : swap non créé."; return
  fi
  if ! grep -Eq "^[[:space:]]*${SWAP_FILE}[[:space:]]" /etc/fstab; then
    [[ -f /etc/fstab.avant-kourses ]] || cp -p /etc/fstab /etc/fstab.avant-kourses
    printf '%s none swap defaults 0 0\n' "${SWAP_FILE}" >> /etc/fstab
    systemctl daemon-reload
  fi
  info "Swap de ${SWAP_SIZE_MB} Mo actif."
}

# Version majeure d'un binaire Node (0 si absent ou inutilisable).
node_major_of() {
  local bin="$1" out=""
  if [[ -z "${bin}" || ! -x "${bin}" ]]; then echo 0; return 0; fi
  # « --version » n'exécute pas de JavaScript : le plus robuste pour lire la version.
  out="$("${bin}" --version 2>&1 < /dev/null)" || true
  if [[ "${out}" =~ ^v([0-9]+)\. ]]; then
    echo "${BASH_REMATCH[1]}"
  else
    printf '    %s --version a échoué : %s\n' "${bin}" "${out:0:300}" >&2
    echo 0
  fi
}
node_major() { node_major_of "${NODE_BIN}"; }

# Trouve le binaire Node le plus récent installé (>= NODE_MIN_MAJOR) ; vide sinon.
find_node_binary() {
  local c best="" best_major=0 major
  local -a candidates=(/usr/bin/node /usr/bin/node-[0-9]* /usr/local/bin/node "${NODE_RUNTIME_DIR}"/node-v*/bin/node)
  if command -v node >/dev/null 2>&1; then candidates+=("$(command -v node)"); fi
  while IFS= read -r c; do candidates+=("${c}"); done < <(rpm -qa 'nodejs*' 2>/dev/null | xargs -r rpm -ql 2>/dev/null | grep -E '/bin/node(-[0-9]+)?$' || true)
  for c in "${candidates[@]}"; do
    [[ -x "${c}" && "${c}" != "${NODE_BIN}" ]] || continue
    major="$(node_major_of "${c}")"
    if (( major > best_major )); then best="${c}"; best_major="${major}"; fi
  done
  (( best_major >= NODE_MIN_MAJOR )) && printf '%s\n' "${best}"
  return 0
}

# Node officiel autonome (nodejs.org), utilisé si aucun Node système ne fonctionne —
# ex. Rocky 10.1 : le paquet nodejs d'AppStream exige un c-ares plus récent que celui
# de BaseOS (« undefined symbol: ares_query_dnsrec »). On n'installe ni ne met à jour
# AUCUNE bibliothèque système (rien qui puisse toucher Argeneo) : Node est décompressé
# dans /opt/kourses-runtime, après vérification de sa somme SHA-256 officielle.
readonly NODE_DIST_VERSION="${KOURSES_NODE_VERSION:-22.24.0}"
readonly NODE_RUNTIME_DIR="/opt/kourses-runtime"

install_node_tarball() {
  local arch file base dir tmp
  case "$(uname -m)" in
    x86_64) arch="x64" ;;
    aarch64) arch="arm64" ;;
    *) die "Architecture $(uname -m) non prise en charge pour Node officiel." ;;
  esac
  [[ "${NODE_DIST_VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "KOURSES_NODE_VERSION invalide : ${NODE_DIST_VERSION}"
  file="node-v${NODE_DIST_VERSION}-linux-${arch}.tar.xz"
  base="https://nodejs.org/dist/v${NODE_DIST_VERSION}"
  dir="${NODE_RUNTIME_DIR}/node-v${NODE_DIST_VERSION}-linux-${arch}"
  if [[ ! -x "${dir}/bin/node" ]]; then
    info "Installation de Node ${NODE_DIST_VERSION} officiel dans ${NODE_RUNTIME_DIR}…"
    tmp="$(mktemp -d)"
    if ! curl -fsSL --retry 3 --connect-timeout 20 -o "${tmp}/${file}" "${base}/${file}" \
      || ! curl -fsSL --retry 3 --connect-timeout 20 -o "${tmp}/SHASUMS256.txt" "${base}/SHASUMS256.txt"; then
      rm -rf -- "${tmp}"
      die "Téléchargement de Node depuis nodejs.org impossible."
    fi
    if ! ( cd "${tmp}" && grep -E "  ${file//./\\.}\$" SHASUMS256.txt | sha256sum -c --status - ); then
      rm -rf -- "${tmp}"
      die "Somme SHA-256 de ${file} invalide : installation annulée."
    fi
    install -d -m 0755 "${NODE_RUNTIME_DIR}"
    tar -xJf "${tmp}/${file}" -C "${NODE_RUNTIME_DIR}" --no-same-owner
    rm -rf -- "${tmp}"
  fi
  # SELinux : exécutables de Node étiquetés bin_t (comme /usr/bin) pour systemd.
  if selinux_enabled && command -v semanage >/dev/null 2>&1; then
    semanage fcontext -a -t bin_t "${NODE_RUNTIME_DIR}/[^/]+/bin(/.*)?" 2>/dev/null \
      || semanage fcontext -m -t bin_t "${NODE_RUNTIME_DIR}/[^/]+/bin(/.*)?" 2>/dev/null || true
  fi
  relabel "${NODE_RUNTIME_DIR}"
  (( $(node_major_of "${dir}/bin/node") >= NODE_MIN_MAJOR )) || die "Node officiel installé mais inutilisable (${dir}/bin/node)."
  ln -sfn "${dir}/bin/node" "${NODE_BIN}"
  info "Lien ${NODE_BIN} -> ${dir}/bin/node."
}

# (Re)pointe NODE_BIN vers le binaire Node trouvé.
link_node_binary() {
  local real
  real="$(find_node_binary)"
  [[ -n "${real}" ]] || return 1
  real="$(readlink -f "${real}")"
  if [[ "$(readlink -f "${NODE_BIN}" 2>/dev/null)" != "${real}" ]]; then
    ln -sfn "${real}" "${NODE_BIN}"
    info "Lien ${NODE_BIN} -> ${real}."
  fi
}

step_packages() {
  log "Paquets système"
  local missing=() cmd pkg pair
  local -a wanted=("rsync:rsync" "tar:tar" "gzip:gzip" "xz:xz" "curl:curl" "openssl:openssl" "flock:util-linux" "setpriv:util-linux")
  if selinux_enabled; then wanted+=("semanage:policycoreutils-python-utils" "restorecon:policycoreutils"); fi
  for pair in "${wanted[@]}"; do
    cmd="${pair%%:*}"; pkg="${pair#*:}"
    if ! command -v "${cmd}" >/dev/null 2>&1 && [[ " ${missing[*]-} " != *" ${pkg} "* ]]; then missing+=("${pkg}"); fi
  done
  if ((${#missing[@]})); then
    info "Installation : ${missing[*]}"
    dnf install -y --setopt=install_weak_deps=False "${missing[@]}"
  else
    info "Outils présents (rsync, tar, gzip, openssl, util-linux)."
  fi

  link_node_binary || true
  if (( $(node_major) < NODE_MIN_MAJOR )); then
    if (( EL_MAJOR <= 9 )); then
      info "EL${EL_MAJOR} : activation du module nodejs:22…"
      dnf -y module reset nodejs
      dnf -y module enable nodejs:22
    fi
    if rpm -q nodejs >/dev/null 2>&1; then
      dnf -y --setopt=install_weak_deps=False distro-sync nodejs
    else
      dnf -y --setopt=install_weak_deps=False install nodejs
    fi
  fi
  link_node_binary || true
  local major
  major="$(node_major)"
  if (( major < NODE_MIN_MAJOR )); then
    warn "Aucun Node système utilisable : repli sur le Node officiel autonome."
    install_node_tarball
    major="$(node_major)"
  fi
  (( major >= NODE_MIN_MAJOR )) \
    || die "Node.js >= ${NODE_MIN_MAJOR} requis dans ${NODE_BIN} (trouvé : $("${NODE_BIN}" --version 2>/dev/null || echo 'aucun'))."
  info "Node.js $("${NODE_BIN}" --version) (${NODE_BIN})."
}

step_user_and_dirs() {
  log "Utilisateur système et répertoires"
  if ! getent group "${APP_USER}" >/dev/null; then groupadd --system "${APP_USER}"; fi
  if ! id -u "${APP_USER}" >/dev/null 2>&1; then
    useradd --system --gid "${APP_USER}" --home-dir "${DATA_DIR}" --no-create-home \
            --shell /usr/sbin/nologin --comment "Kourses" "${APP_USER}"
    info "Utilisateur ${APP_USER} créé."
  else
    info "Utilisateur ${APP_USER} déjà présent."
  fi
  # Code : root, lecture seule pour l'application. Données : kourses uniquement.
  install -d -m 0755 -o root -g root "${APP_HOME}" "${BACKEND_DIR}" "${FRONTEND_DIR}"
  install -d -m 0700 -o root -g root "${INCOMING_DIR}"
  install -d -m 0750 -o "${APP_USER}" -g "${APP_USER}" "${DATA_DIR}" "${MEDIA_DIR}"
  install -d -m 0700 -o "${APP_USER}" -g "${APP_USER}" "${BACKUP_DIR}"
  install -d -m 0750 -o root -g "${APP_USER}" "${ETC_DIR}"
  install -d -m 0755 -o root -g root "${SHARE_DIR}"
}

# --- Fichier d'environnement ----------------------------------------------------
env_get() {
  # Dernière valeur de la clé (comme systemd), guillemets englobants retirés.
  awk -v k="$1" '
    index($0, k "=") == 1 { v = substr($0, length(k) + 2) }
    END {
      if (v ~ /^".*"$/ || v ~ /^\047.*\047$/) v = substr(v, 2, length(v) - 2)
      print v
    }' "${ENV_FILE}"
}
env_has() { grep -q "^$1=" "${ENV_FILE}"; }
env_ensure_newline() {
  if [[ -s "${ENV_FILE}" && "$(tail -c1 "${ENV_FILE}" | wc -l)" -eq 0 ]]; then printf '\n' >> "${ENV_FILE}"; fi
}
# Ajoute la clé seulement si elle est absente (jamais d'écrasement).
env_add_missing() {
  local key="$1" value="$2"
  if ! env_has "${key}"; then
    env_ensure_newline
    printf '%s=%s\n' "${key}" "${value}" >> "${ENV_FILE}"
    info "Clé ajoutée : ${key}"
  fi
}
# Remplace (ou ajoute) une clé, de façon atomique. La valeur passe par
# l'environnement d'awk, jamais par sa ligne de commande.
env_set() {
  local key="$1" tmp
  tmp="$(mktemp "${ETC_DIR}/.kourses.env.XXXXXX")"
  KOURSES_ENV_KEY="${key}" KOURSES_ENV_VALUE="$2" awk '
    BEGIN { k = ENVIRON["KOURSES_ENV_KEY"]; v = ENVIRON["KOURSES_ENV_VALUE"]; done = 0 }
    index($0, k "=") == 1 { if (!done) { print k "=" v; done = 1 } next }
    { print }
    END { if (!done) print k "=" v }' "${ENV_FILE}" > "${tmp}"
  chown root:"${APP_USER}" "${tmp}"
  chmod 0600 "${tmp}"
  mv -f -- "${tmp}" "${ENV_FILE}"
}

# --- Gemini via Vertex AI : réutilisation du compte de service d'Argeneo ------------
# Sans clé GEMINI_API_KEY, Kourses appelle Gemini par Vertex AI (Google Cloud) avec le
# compte de service déjà utilisé par Argeneo (accord du propriétaire des deux apps).
# Le fichier est COPIÉ dans /etc/kourses (root:kourses 0640) : Kourses ne lit jamais
# les fichiers d'Argeneo à l'exécution. Rien n'est modifié côté Argeneo.
ARGENEO_ENV_FILE="/etc/argeneo/argeneo.env"
VERTEX_SA_DEST="${ETC_DIR}/gemini-sa.json"

# Valeur d'une clé dans un fichier KEY=VALUE (guillemets simples/doubles retirés).
kv_get() {
  local key="$1" file="$2"
  [[ -r "${file}" ]] || return 0
  awk -v k="${key}" 'index($0, k "=") == 1 { v = substr($0, length(k) + 2) } END { print v }' "${file}" \
    | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# Valeur d'une variable Environment= de l'unité systemd d'Argeneo (repli).
argeneo_unit_env() {
  systemctl show -p Environment argeneo-backend.service 2>/dev/null \
    | sed 's/^Environment=//' | tr ' ' '\n' | sed -n "s/^$1=//p" | tail -n 1
}

step_gemini_vertex() {
  if [[ -n "$(env_get GEMINI_API_KEY)" ]]; then
    info "GEMINI_API_KEY présente : l'API Gemini est utilisée directement (pas Vertex AI)."
    return 0
  fi
  if [[ "${KOURSES_NO_VERTEX:-0}" == "1" ]]; then
    info "KOURSES_NO_VERTEX=1 : réutilisation du compte de service d'Argeneo désactivée."
    return 0
  fi
  local sa="" project="" f
  sa="$(kv_get ARGENEO_GEMINI_SA_PATH "${ARGENEO_ENV_FILE}")"
  [[ -n "${sa}" ]] || sa="$(argeneo_unit_env ARGENEO_GEMINI_SA_PATH)"
  if [[ -z "${sa}" ]]; then
    # Dernier recours : un fichier de compte de service rangé avec la config d'Argeneo.
    for f in /etc/argeneo/*.json; do
      if [[ -r "${f}" ]] && grep -q '"type"[[:space:]]*:[[:space:]]*"service_account"' "${f}"; then sa="${f}"; break; fi
    done
  fi
  if [[ -z "${sa}" || ! -r "${sa}" ]]; then
    warn "Compte de service Gemini d'Argeneo introuvable (ARGENEO_GEMINI_SA_PATH) : IA désactivée pour Kourses."
    return 0
  fi
  if ! grep -q '"private_key"' "${sa}"; then
    warn "${sa} ne ressemble pas à un compte de service Google : ignoré."
    return 0
  fi

  project="$(kv_get ARGENEO_GEMINI_PROJECT "${ARGENEO_ENV_FILE}")"
  [[ -n "${project}" ]] || project="$(argeneo_unit_env ARGENEO_GEMINI_PROJECT)"
  # Même valeur par défaut qu'Argeneo (backend/src/main/resources/application.yml).
  [[ -n "${project}" ]] || project="lec-sin-test-ai"
  if [[ ! "${project}" =~ ^[a-z][a-z0-9-]{4,61}[a-z0-9]$ ]]; then
    warn "Projet Google Cloud invalide (« ${project} ») : IA désactivée."
    return 0
  fi

  if ! cmp -s "${sa}" "${VERTEX_SA_DEST}"; then
    install -o root -g "${APP_USER}" -m 0640 "${sa}" "${VERTEX_SA_DEST}"
    info "Compte de service Gemini d'Argeneo copié dans ${VERTEX_SA_DEST}."
  fi
  chown root:"${APP_USER}" "${VERTEX_SA_DEST}"
  chmod 0640 "${VERTEX_SA_DEST}"
  relabel "${VERTEX_SA_DEST}"

  [[ -n "$(env_get GEMINI_VERTEX_SA_PATH)" ]] || env_set GEMINI_VERTEX_SA_PATH "${VERTEX_SA_DEST}"
  [[ -n "$(env_get GEMINI_VERTEX_PROJECT)" ]] || env_set GEMINI_VERTEX_PROJECT "${project}"
  # Les modèles Gemini récents sont servis par le point d'accès « global » ; le backend
  # essaie aussi la région us-central1, puis le modèle de repli (GEMINI_FALLBACK_MODEL).
  [[ -n "$(env_get GEMINI_VERTEX_LOCATION)" ]] || env_set GEMINI_VERTEX_LOCATION "global"
  env_add_missing GEMINI_FALLBACK_MODEL "gemini-2.5-flash"
  info "Gemini : Vertex AI (projet ${project}) avec le compte de service d'Argeneo."
}

step_env_file() {
  log "Fichier d'environnement ${ENV_FILE}"
  if [[ ! -f "${ENV_FILE}" ]]; then
    ( umask 077 && cat > "${ENV_FILE}" <<'EOF'
# =============================================================================
# Kourses — variables d'environnement de production (lues par systemd)
# =============================================================================
# Créé par deploy/provision.sh avec des secrets générés. Ce fichier n'est JAMAIS
# écrasé : provision.sh n'ajoute que les clés manquantes, et met à jour
# GEMINI_API_KEY seulement si une clé lui est fournie (secret GitHub).
# Après modification : sudo systemctl restart kourses-backend
# Pour changer le mot de passe de la base : modifier KOURSES_DB_PASSWORD ET
# DATABASE_URL, puis relancer provision.sh (il resynchronise le rôle PostgreSQL).
# =============================================================================
EOF
    )
    info "Fichier créé (secrets générés)."
  else
    info "Fichier existant conservé (seules les clés manquantes sont ajoutées)."
  fi
  chown root:"${APP_USER}" "${ENV_FILE}"
  chmod 0600 "${ENV_FILE}"

  # Mot de passe de la base : source de vérité = KOURSES_DB_PASSWORD.
  local db_pw url
  db_pw="$(env_get KOURSES_DB_PASSWORD)"
  if [[ -z "${db_pw}" ]]; then
    url="$(env_get DATABASE_URL)"
    if [[ "${url}" =~ ^postgres(ql)?://${APP_USER}:([A-Za-z0-9._~-]+)@ ]]; then
      db_pw="${BASH_REMATCH[2]}"
      info "KOURSES_DB_PASSWORD repris de DATABASE_URL."
    else
      db_pw="$(openssl rand -hex 24)"
    fi
    if env_has KOURSES_DB_PASSWORD; then env_set KOURSES_DB_PASSWORD "${db_pw}"; else env_add_missing KOURSES_DB_PASSWORD "${db_pw}"; fi
  fi
  [[ "${db_pw}" =~ ^[A-Za-z0-9._~-]{16,}$ ]] \
    || die "KOURSES_DB_PASSWORD doit faire au moins 16 caractères parmi [A-Za-z0-9._~-] (il est inséré dans une URL)."
  KOURSES_DB_PASSWORD_VALUE="${db_pw}"

  env_add_missing NODE_ENV "production"
  env_add_missing KOURSES_HOST "127.0.0.1"
  env_add_missing KOURSES_PORT "${BACKEND_PORT}"
  env_add_missing DATABASE_URL "postgres://${APP_USER}:${db_pw}@127.0.0.1:5432/kourses"
  env_add_missing KOURSES_JWT_SECRET "$(openssl rand -hex 32)"
  env_add_missing KOURSES_COOKIE_SECURE "true"
  env_add_missing KOURSES_MEDIA_DIR "${MEDIA_DIR}"
  env_add_missing KOURSES_PUBLIC_URL "${PUBLIC_URL}"
  env_add_missing GEMINI_MODEL "gemini-3.5-flash"
  env_add_missing GEMINI_IMAGE_MODEL "gemini-2.5-flash-image"
  env_add_missing LOG_LEVEL "info"
  env_add_missing TZ "Europe/Paris"

  if [[ -n "${GEMINI_API_KEY:-}" ]]; then
    [[ "${GEMINI_API_KEY}" =~ ^[A-Za-z0-9._~+/=-]+$ ]] \
      || die "GEMINI_API_KEY contient des caractères inattendus (espaces, guillemets…) : vérifiez le secret."
    if [[ "$(env_get GEMINI_API_KEY)" == "${GEMINI_API_KEY}" ]]; then
      info "GEMINI_API_KEY inchangée."
    else
      env_set GEMINI_API_KEY "${GEMINI_API_KEY}"
      info "GEMINI_API_KEY mise à jour (valeur non affichée)."
    fi
  else
    env_add_missing GEMINI_API_KEY ""
  fi

  step_gemini_vertex

  # Contrôles de cohérence (sans jamais afficher de secret).
  local jwt
  jwt="$(env_get KOURSES_JWT_SECRET)"
  (( ${#jwt} >= 32 )) || die "KOURSES_JWT_SECRET doit faire au moins 32 caractères dans ${ENV_FILE}."
  if [[ "$(env_get DATABASE_URL)" != *":${db_pw}@"* ]]; then
    warn "DATABASE_URL n'utilise pas KOURSES_DB_PASSWORD : le backend risque de ne pas se connecter."
  fi
  if [[ -z "$(env_get GEMINI_API_KEY)" && -z "$(env_get GEMINI_VERTEX_SA_PATH)" ]]; then
    warn "Ni GEMINI_API_KEY ni compte de service Vertex : l'IA est désactivée (l'application fonctionne en mode heuristique)."
  fi
  chown root:"${APP_USER}" "${ENV_FILE}"
  chmod 0600 "${ENV_FILE}"
  relabel "${ENV_FILE}"
}

# --- PostgreSQL ------------------------------------------------------------------
as_postgres() { ( cd / && runuser -u postgres -- "$@" ); }

pick_db_locale() {
  local loc all
  all="$(locale -a 2>/dev/null || true)"
  for loc in fr_FR.utf8 fr_FR.UTF-8 en_US.utf8 en_US.UTF-8; do
    if grep -qxF "${loc}" <<< "${all}"; then printf '%s' "${loc}"; return; fi
  done
  printf ''
}

step_postgres() {
  log "PostgreSQL : rôle et base kourses"
  command -v psql >/dev/null || die "psql introuvable : le PostgreSQL d'Argeneo devrait être installé."
  # Jamais de démarrage/redémarrage/rechargement : on vérifie seulement qu'il tourne.
  as_postgres psql -X -q -tAc 'SELECT 1' >/dev/null 2>&1 \
    || die "PostgreSQL ne répond pas (systemctl status postgresql). Il n'est volontairement pas (re)démarré par ce script."

  # Extensions pg_trgm et unaccent : paquet contrib requis.
  local available
  available="$(as_postgres psql -X -q -tAc "SELECT count(*) FROM pg_available_extensions WHERE name IN ('pg_trgm','unaccent')")"
  if [[ "${available}" != "2" ]]; then
    info "Extensions pg_trgm/unaccent indisponibles : installation de postgresql-contrib…"
    dnf install -y postgresql-contrib \
      || die "Installation de postgresql-contrib impossible (installez le paquet contrib correspondant à votre PostgreSQL)."
  fi

  local db_exists db_locale=""
  db_exists="$(as_postgres psql -X -q -tAc "SELECT 1 FROM pg_database WHERE datname = 'kourses'")"
  if [[ "${db_exists}" != "1" ]]; then
    db_locale="$(pick_db_locale)"
    info "Création de la base kourses (locale : ${db_locale:-celle du cluster})."
  fi
  # Variables psql envoyées par l'entrée standard : rien de sensible dans « ps ».
  {
    printf '\\set kourses_pw %s\n' "'${KOURSES_DB_PASSWORD_VALUE}'"
    printf '\\set db_locale %s\n' "'${db_locale}'"
    cat "${SCRIPT_DIR}/postgres/setup.sql"
  } | as_postgres psql -X -q -v ON_ERROR_STOP=1 -d postgres -f - \
    || die "Échec de postgres/setup.sql."

  # Connexion réelle de l'application : TCP 127.0.0.1 + mot de passe (scram-sha-256).
  if ! PGPASSWORD="${KOURSES_DB_PASSWORD_VALUE}" PGCONNECT_TIMEOUT=10 \
       psql -X -q -h 127.0.0.1 -p 5432 -U "${APP_USER}" -d kourses -tAc 'SELECT 1' >/dev/null; then
    die "Le rôle kourses ne peut pas se connecter sur 127.0.0.1:5432. Vérifiez pg_hba.conf (host … 127.0.0.1/32 scram-sha-256) ; ce script ne le modifie pas."
  fi
  info "Base kourses prête, connexion TCP de l'application vérifiée."
}

# --- SELinux ---------------------------------------------------------------------
step_selinux() {
  log "SELinux"
  if ! selinux_enabled; then info "SELinux désactivé : rien à faire."; return; fi
  local spec="${FRONTEND_DIR}(/.*)?" custom
  custom="$(semanage fcontext -l -C 2>/dev/null || true)"
  if ! grep -qF "${spec}" <<< "${custom}"; then
    semanage fcontext -a -t httpd_sys_content_t "${spec}"
    info "Contexte httpd_sys_content_t déclaré pour ${FRONTEND_DIR}."
  fi
  restorecon -R "${FRONTEND_DIR}"
  # nginx doit pouvoir joindre 127.0.0.1:8081 (déjà activé pour Argeneo en général).
  if [[ "$(getsebool httpd_can_network_connect 2>/dev/null || true)" != *"--> on"* ]]; then
    info "Activation du booléen httpd_can_network_connect…"
    setsebool -P httpd_can_network_connect 1
  else
    info "httpd_can_network_connect déjà actif."
  fi
  relabel "${DATA_DIR}" "${BACKUP_DIR}" "${ETC_DIR}" "${BACKEND_DIR}"
}

# --- systemd, sauvegardes, outils --------------------------------------------------
step_units_and_tools() {
  log "Services systemd, sauvegardes et outils"
  local changed=0 unit
  for unit in systemd/kourses-backend.service backup/kourses-backup.service backup/kourses-backup.timer; do
    if install_if_changed "${SCRIPT_DIR}/${unit}" "/etc/systemd/system/$(basename "${unit}")" 0644; then
      changed=1; info "Unité installée : $(basename "${unit}")"
    fi
  done
  install_if_changed "${SCRIPT_DIR}/backup/kourses-backup.sh"  /usr/local/bin/kourses-backup  0755 && info "Outil installé : kourses-backup"
  install_if_changed "${SCRIPT_DIR}/backup/kourses-restore.sh" /usr/local/bin/kourses-restore 0755 && info "Outil installé : kourses-restore"
  install_if_changed "${SCRIPT_DIR}/bin/kourses-cli"           /usr/local/bin/kourses-cli     0755 && info "Outil installé : kourses-cli"
  install_if_changed "${SCRIPT_DIR}/postgres/setup.sql"        "${SHARE_DIR}/setup.sql"       0644 || true
  if (( changed )); then
    systemctl daemon-reload
    if systemctl is-active --quiet kourses-backend; then
      info "Unité modifiée : elle sera prise en compte au prochain redémarrage du backend."
    fi
  fi
  systemctl enable --quiet kourses-backend.service
  systemctl enable --quiet --now kourses-backup.timer
  info "kourses-backend activé au démarrage, kourses-backup.timer actif."
}

# --- Pare-feu (vérification seulement) ------------------------------------------------
step_firewall_check() {
  log "Pare-feu (vérification seulement)"
  if ! command -v firewall-cmd >/dev/null || ! firewall-cmd --state >/dev/null 2>&1; then
    info "firewalld inactif ou absent : rien à vérifier."; return
  fi
  local services ports svc port
  services=" $(firewall-cmd --list-services 2>/dev/null || true) "
  ports=" $(firewall-cmd --list-ports 2>/dev/null || true) "
  for svc in http:80 https:443; do
    port="${svc#*:}"; svc="${svc%%:*}"
    if [[ "${services}" != *" ${svc} "* && "${ports}" != *" ${port}/tcp "* ]]; then
      warn "Le pare-feu ne semble pas ouvrir ${svc} (${port}/tcp) : non modifié volontairement."
    fi
  done
  info "Vérification terminée (aucune modification)."
}

# --- nginx -------------------------------------------------------------------------
reload_nginx() {
  if systemctl is-active --quiet nginx; then
    systemctl reload nginx
  else
    warn "nginx n'était pas actif : démarrage."
    systemctl start nginx
  fi
}

# Rend le vhost, l'installe s'il a changé, teste, recharge — ou restaure.
apply_nginx_conf() {
  local tls="$1" rendered backup="" ssl_opts="" dh="" out
  [[ -f "${LE_SSL_OPTIONS}" ]] && ssl_opts="${LE_SSL_OPTIONS}"
  [[ -f "${LE_DHPARAM}" ]] && dh="${LE_DHPARAM}"
  rendered="${TMP_DIR}/nginx.rendered"
  render_nginx_conf "${SCRIPT_DIR}/nginx/${DOMAIN}.conf" "${tls}" "$(nginx_http2_mode)" "${ssl_opts}" "${dh}" > "${rendered}" \
    || die "Rendu du modèle nginx impossible."

  if [[ -f "${NGINX_CONF}" ]] && cmp -s "${rendered}" "${NGINX_CONF}"; then
    info "Vhost ${NGINX_CONF} inchangé."
    return 0
  fi
  # La configuration actuelle doit être valide AVANT d'y toucher.
  if ! out="$(nginx -t 2>&1)"; then
    printf '%s\n' "${out}" >&2
    die "La configuration nginx actuelle est déjà invalide : rien n'a été modifié. Corrigez-la avant de déployer Kourses."
  fi
  if [[ -f "${NGINX_CONF}" ]]; then
    backup="${TMP_DIR}/nginx.previous"
    cp -p "${NGINX_CONF}" "${backup}"
  fi
  install -m 0644 -o root -g root "${rendered}" "${NGINX_CONF}"
  relabel "${NGINX_CONF}"
  if ! out="$(nginx -t 2>&1)"; then
    printf '%s\n' "${out}" >&2
    if [[ -n "${backup}" ]]; then install -m 0644 -o root -g root "${backup}" "${NGINX_CONF}"; else rm -f -- "${NGINX_CONF}"; fi
    relabel "${NGINX_CONF}"
    if nginx -t >/dev/null 2>&1; then
      die "nginx -t refuse le vhost Kourses : version précédente restaurée, nginx n'a pas été rechargé (Argeneo intact)."
    fi
    die "nginx -t refuse le vhost Kourses et échoue encore après restauration : nginx n'a PAS été rechargé, vérifiez « nginx -t »."
  fi
  if ! nginx -T 2>/dev/null | grep -c "server_name ${DOMAIN};" >/dev/null; then
    warn "Le vhost ne semble pas inclus par nginx.conf (include /etc/nginx/conf.d/*.conf ?)."
  fi
  reload_nginx
  info "Vhost installé et nginx rechargé (mode : $([[ "${tls}" == 1 ]] && echo HTTPS || echo HTTP))."
}

dns_points_here() {
  local target ref local_ips ip
  target="$(getent ahostsv4 "${DOMAIN}" 2>/dev/null | awk '{ print $1 }' | sort -u)"
  [[ -n "${target}" ]] || { warn "${DOMAIN} ne résout pas (DNS) : certificat non demandé."; return 1; }
  ref="$(getent ahostsv4 "${REFERENCE_DOMAIN}" 2>/dev/null | awk '{ print $1 }' | sort -u)"
  local_ips="$(ip -4 -o addr show 2>/dev/null | awk '{ split($4, a, "/"); print a[1] }' | sort -u)"
  for ip in ${target}; do
    if ! grep -qxF "${ip}" <<< "${ref}"$'\n'"${local_ips}"; then
      warn "${DOMAIN} résout vers ${ip}, qui n'est ni l'IP de ${REFERENCE_DOMAIN} ni une IP locale : certificat non demandé."
      return 1
    fi
  done
  return 0
}

# Vérifie que nginx sert bien le défi ACME pour ce nom avant de solliciter Let's Encrypt.
acme_probe() {
  command -v curl >/dev/null || return 0
  local token dir="${ACME_WEBROOT}/.well-known/acme-challenge" ok=1
  token="kourses-sonde-$(openssl rand -hex 8)"
  install -d -m 0755 "${dir}"
  printf '%s' "${token}" > "${dir}/${token}"
  chmod 0644 "${dir}/${token}"
  relabel "${ACME_WEBROOT}/.well-known"
  # « systemctl reload nginx » est asynchrone : les anciens workers peuvent encore répondre
  # quelques instants avec l'ancienne configuration. On réessaie pendant ~15 s.
  local _try
  for _try in $(seq 1 15); do
    if [[ "$(curl -fsS --max-time 10 --resolve "${DOMAIN}:80:127.0.0.1" "http://${DOMAIN}/.well-known/acme-challenge/${token}" 2>/dev/null || true)" == "${token}" ]]; then
      ok=0
      break
    fi
    sleep 1
  done
  if (( ok != 0 )); then
    warn "Sonde ACME : réponse de nginx pour ${DOMAIN} : $(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 10 --resolve "${DOMAIN}:80:127.0.0.1" "http://${DOMAIN}/.well-known/acme-challenge/${token}" 2>&1 || true)"
  fi
  rm -f -- "${dir:?}/${token}"
  return "${ok}"
}

obtain_certificate() {
  if [[ "${KOURSES_NO_CERTBOT:-0}" == "1" ]]; then info "KOURSES_NO_CERTBOT=1 : pas de demande de certificat."; return 1; fi
  if ! command -v certbot >/dev/null; then
    warn "certbot introuvable : HTTPS non configuré (dnf install certbot, dépôt EPEL)."; return 1
  fi
  if [[ -f "${CERTBOT_FAILURE_MARK}" ]] && [[ -n "$(find "${CERTBOT_FAILURE_MARK}" -mmin -60 2>/dev/null)" ]]; then
    warn "Dernière demande de certificat échouée il y a moins d'une heure : nouvel essai au prochain déploiement (limites Let's Encrypt)."
    return 1
  fi
  dns_points_here || return 1
  if ! acme_probe; then
    warn "nginx ne sert pas ${ACME_WEBROOT}/.well-known/acme-challenge/ pour ${DOMAIN} : certificat non demandé."
    return 1
  fi
  local -a args=(certonly --webroot -w "${ACME_WEBROOT}" -d "${DOMAIN}" --cert-name "${DOMAIN}"
                 --non-interactive --agree-tos --keep-until-expiring
                 --deploy-hook "systemctl reload nginx")
  if [[ -n "${CERTBOT_EMAIL:-}" ]]; then
    args+=(-m "${CERTBOT_EMAIL}")
  elif ! compgen -G "${LE_DIR}/accounts/*/directory/*" >/dev/null; then
    args+=(--register-unsafely-without-email)
  fi
  info "Demande du certificat Let's Encrypt pour ${DOMAIN}…"
  if certbot "${args[@]}"; then
    rm -f -- "${CERTBOT_FAILURE_MARK}"
    cert_present || { warn "certbot a réussi mais ${CERT_DIR} est introuvable."; return 1; }
    info "Certificat obtenu (renouvellement automatique par le timer certbot)."
    return 0
  fi
  touch "${CERTBOT_FAILURE_MARK}"
  warn "certbot a échoué : l'application reste servie en HTTP (journal : /var/log/letsencrypt/letsencrypt.log)."
  return 1
}

step_nginx() {
  log "nginx : vhost ${DOMAIN}"
  install -d -m 0755 "${ACME_WEBROOT}"
  if cert_present; then
    apply_nginx_conf 1
  else
    apply_nginx_conf 0
    if obtain_certificate; then apply_nginx_conf 1; fi
  fi
  if cert_present; then
    if ! systemctl is-enabled --quiet certbot-renew.timer 2>/dev/null; then
      warn "certbot-renew.timer n'est pas activé : le renouvellement automatique des certificats n'est pas planifié."
    fi
  else
    warn "HTTPS inactif : la connexion est impossible tant que le certificat manque (cookies « Secure »)."
  fi
}

summary() {
  log "Provisioning terminé."
  info "Application : ${PUBLIC_URL}   (backend : 127.0.0.1:${BACKEND_PORT}, service kourses-backend)"
  if ((${#WARNINGS[@]})); then
    printf '\n\033[1;33mPoints d'\''attention :\033[0m\n' >&2
    local w
    for w in "${WARNINGS[@]}"; do printf '  - %s\n' "${w}" >&2; done
  fi
}

main() {
  umask 022
  step_preflight
  TMP_DIR="$(mktemp -d /tmp/kourses-provision.XXXXXX)"
  trap cleanup_tmp EXIT
  # Un seul provisioning à la fois.
  exec 8>/run/lock/kourses-provision.lock
  flock -w 600 8 || die "Un autre provisioning de Kourses est en cours."
  step_swap
  step_packages
  step_user_and_dirs
  step_env_file
  step_postgres
  step_selinux
  step_units_and_tools
  step_firewall_check
  step_nginx
  summary
}

if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  main "$@"
fi
