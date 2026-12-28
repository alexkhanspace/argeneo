#!/usr/bin/env bash
# =============================================================================
# Kourses — restauration d'une sauvegarde (base et/ou photos des recettes).
# =============================================================================
# Installé en /usr/local/bin/kourses-restore par provision.sh.
#
#   sudo kourses-restore --list
#   sudo kourses-restore --db /var/backups/kourses/kourses-db-AAAAMMJJ-HHMMSS.dump \
#                        [--media /var/backups/kourses/kourses-media-AAAAMMJJ-HHMMSS.tar.gz] --yes
#
# Déroulé (rien n'est détruit) :
#   1. arrêt du backend, puis sauvegarde de sécurité de l'état actuel ;
#   2. base : l'actuelle est RENOMMÉE kourses_avant_restauration_<date>, une base
#      neuve est créée (deploy/postgres/setup.sql) puis le dump y est restauré en
#      une transaction ; en cas d'échec, l'ancienne base reprend sa place ;
#   3. photos : le dossier actuel est renommé media.avant-restauration-<date> ;
#   4. redémarrage du backend et vérification de /api/health.
# =============================================================================
set -euo pipefail
umask 027

readonly ENV_FILE="/etc/kourses/kourses.env"
readonly BACKUP_DIR="/var/backups/kourses"
readonly SETUP_SQL="/usr/local/share/kourses/setup.sql"
readonly SERVICE="kourses-backend"
readonly HEALTH_URL="http://127.0.0.1:8081/api/health"

log()  { printf '\n\033[1;32m==>\033[0m %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
die()  { printf '\033[1;31m[ERREUR]\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Restauration d'une sauvegarde Kourses.

  sudo kourses-restore --list
  sudo kourses-restore --db FICHIER.dump [--media FICHIER.tar.gz] --yes
  sudo kourses-restore --media FICHIER.tar.gz --yes

Options :
  --db FICHIER          dump PostgreSQL (kourses-db-*.dump)
  --media FICHIER       archive des photos (kourses-media-*.tar.gz)
  --yes                 confirme la restauration (sinon, affiche seulement le plan)
  --no-safety-backup    ne pas faire de sauvegarde de sécurité avant de restaurer
  --list                liste les sauvegardes disponibles
EOF
}

as_postgres() { ( cd / && runuser -u postgres -- "$@" ); }
pg_admin() { as_postgres psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
env_value() { awk -v k="$1" 'index($0, k "=") == 1 { v = substr($0, length(k) + 2) } END { print v }' "${ENV_FILE}"; }

http_get() {
  if command -v curl >/dev/null; then
    curl -fsS --max-time 5 "$1"
  else
    /usr/local/bin/kourses-node -e 'fetch(process.argv[1]).then(async (r) => { if (!r.ok) process.exit(1); process.stdout.write(await r.text()); }, () => process.exit(1))' "$1"
  fi
}

wait_healthy() {
  local i body
  for ((i = 1; i <= 45; i++)); do
    if body="$(http_get "${HEALTH_URL}" 2>/dev/null)" && [[ "${body}" == *'"ok":true'* ]]; then return 0; fi
    sleep 2
  done
  return 1
}

DB_FILE=""
MEDIA_FILE=""
CONFIRM=0
SAFETY=1
while (($#)); do
  case "$1" in
    --db)               [[ $# -ge 2 ]] || die "--db attend un fichier."; DB_FILE="$2"; shift 2 ;;
    --media)            [[ $# -ge 2 ]] || die "--media attend un fichier."; MEDIA_FILE="$2"; shift 2 ;;
    --yes)              CONFIRM=1; shift ;;
    --no-safety-backup) SAFETY=0; shift ;;
    --list)
      ls -lh -- "${BACKUP_DIR}"/kourses-db-*.dump "${BACKUP_DIR}"/kourses-media-*.tar.gz 2>/dev/null \
        || echo "Aucune sauvegarde dans ${BACKUP_DIR}."
      exit 0 ;;
    -h|--help)          usage; exit 0 ;;
    *)                  usage >&2; die "Option inconnue : $1" ;;
  esac
done

[[ ${EUID} -eq 0 ]] || die "À lancer en root : sudo kourses-restore …"
[[ -n "${DB_FILE}" || -n "${MEDIA_FILE}" ]] || { usage >&2; exit 2; }
[[ -r "${ENV_FILE}" ]] || die "${ENV_FILE} introuvable : Kourses est-il provisionné ?"

MEDIA_DIR="$(env_value KOURSES_MEDIA_DIR)"
MEDIA_DIR="${MEDIA_DIR:-/var/lib/kourses/media}"
STAMP="$(date +%Y%m%d_%H%M%S)"
OLD_DB="kourses_avant_restauration_${STAMP}"
OLD_MEDIA="${MEDIA_DIR}.avant-restauration-${STAMP}"

# --- Contrôles préalables (aucune modification) -----------------------------------
if [[ -n "${DB_FILE}" ]]; then
  [[ -f "${DB_FILE}" ]] || die "Dump introuvable : ${DB_FILE}"
  pg_restore --list "${DB_FILE}" >/dev/null 2>&1 || die "${DB_FILE} n'est pas un dump pg_dump -Fc lisible."
  [[ -f "${SETUP_SQL}" ]] || die "${SETUP_SQL} introuvable (relancer provision.sh)."
  as_postgres psql -X -q -tAc 'SELECT 1' >/dev/null 2>&1 || die "PostgreSQL ne répond pas."
fi
if [[ -n "${MEDIA_FILE}" ]]; then
  [[ -f "${MEDIA_FILE}" ]] || die "Archive introuvable : ${MEDIA_FILE}"
  media_name="$(basename "${MEDIA_DIR}")"
  tar -tzf "${MEDIA_FILE}" | awk -v top="${media_name}" '
    { if (index($0, top "/") != 1 && $0 != top) bad = 1 }
    END { exit bad }' || die "${MEDIA_FILE} ne contient pas uniquement le dossier « ${media_name}/»."
fi

log "Plan de restauration"
[[ -n "${DB_FILE}" ]]    && info "Base   : ${DB_FILE}  (base actuelle conservée sous ${OLD_DB})"
[[ -n "${MEDIA_FILE}" ]] && info "Photos : ${MEDIA_FILE}  (dossier actuel conservé sous ${OLD_MEDIA})"
(( SAFETY )) && info "Sauvegarde de sécurité de l'état actuel avant restauration."
info "Le backend ${SERVICE} sera arrêté pendant l'opération."
if (( ! CONFIRM )); then
  printf '\nAjoutez --yes pour lancer la restauration.\n'
  exit 1
fi

WAS_ACTIVE=0
systemctl is-active --quiet "${SERVICE}" && WAS_ACTIVE=1
restart_backend() { systemctl start "${SERVICE}" || true; }

log "Arrêt de ${SERVICE}"
systemctl stop "${SERVICE}"

if (( SAFETY )); then
  log "Sauvegarde de sécurité"
  if ! systemctl start kourses-backup.service; then
    (( WAS_ACTIVE )) && restart_backend
    die "La sauvegarde de sécurité a échoué (journalctl -u kourses-backup) : restauration annulée."
  fi
fi

if [[ -n "${DB_FILE}" ]]; then
  log "Restauration de la base"
  db_pw="$(env_value KOURSES_DB_PASSWORD)"
  [[ -n "${db_pw}" ]] || die "KOURSES_DB_PASSWORD absent de ${ENV_FILE}."
  db_locale="$(as_postgres psql -X -q -tAc "SELECT datcollate FROM pg_database WHERE datname = 'kourses'")"
  if [[ -n "$(as_postgres psql -X -q -tAc "SELECT 1 FROM pg_database WHERE datname = 'kourses'")" ]]; then
    pg_admin -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'kourses' AND pid <> pg_backend_pid()" >/dev/null
    pg_admin -c "ALTER DATABASE kourses RENAME TO ${OLD_DB}"
    info "Base actuelle renommée en ${OLD_DB}."
  fi
  rollback_db() {
    pg_admin -c "DROP DATABASE IF EXISTS kourses WITH (FORCE)" || true
    if [[ -n "$(as_postgres psql -X -q -tAc "SELECT 1 FROM pg_database WHERE datname = '${OLD_DB}'")" ]]; then
      pg_admin -c "ALTER DATABASE ${OLD_DB} RENAME TO kourses" || true
    fi
  }
  if ! { printf '\\set kourses_pw %s\n' "'${db_pw}'"
         printf '\\set db_locale %s\n' "'${db_locale}'"
         cat "${SETUP_SQL}"; } | as_postgres psql -X -q -v ON_ERROR_STOP=1 -d postgres -f - >/dev/null; then
    rollback_db; (( WAS_ACTIVE )) && restart_backend
    die "Création de la base neuve impossible : base d'origine remise en place."
  fi
  # Le dump est ouvert par root et transmis sur l'entrée standard (postgres n'a
  # pas accès à /var/backups/kourses). Objets recréés au nom du rôle kourses.
  if ! as_postgres pg_restore --no-owner --role=kourses --no-comments --single-transaction \
         --exit-on-error -d kourses < "${DB_FILE}"; then
    rollback_db; (( WAS_ACTIVE )) && restart_backend
    die "pg_restore a échoué : base d'origine remise en place, rien n'a changé."
  fi
  info "Base restaurée depuis ${DB_FILE}."
fi

if [[ -n "${MEDIA_FILE}" ]]; then
  log "Restauration des photos"
  parent="$(dirname "${MEDIA_DIR}")"
  work="$(mktemp -d "${parent}/.restauration-XXXXXX")"
  if ! tar -C "${work}" --no-same-owner -xzf "${MEDIA_FILE}"; then
    rm -rf -- "${work}"
    die "Extraction de ${MEDIA_FILE} impossible (photos actuelles intactes)."
  fi
  if [[ -d "${MEDIA_DIR}" ]]; then mv -- "${MEDIA_DIR}" "${OLD_MEDIA}"; fi
  mv -- "${work}/$(basename "${MEDIA_DIR}")" "${MEDIA_DIR}"
  rm -rf -- "${work}"
  chown -R kourses:kourses "${MEDIA_DIR}"
  chmod 0750 "${MEDIA_DIR}"
  if command -v restorecon >/dev/null; then restorecon -R "${MEDIA_DIR}" 2>/dev/null || true; fi
  info "Photos restaurées (anciennes : ${OLD_MEDIA})."
fi

log "Redémarrage de ${SERVICE}"
systemctl start "${SERVICE}"
if wait_healthy; then
  info "Kourses répond de nouveau."
else
  journalctl -u "${SERVICE}" -n 60 --no-pager || true
  die "Kourses ne répond pas après la restauration (voir ci-dessus)."
fi

log "Restauration terminée."
[[ -n "${DB_FILE}" ]] && info "Quand tout est vérifié : sudo -u postgres dropdb ${OLD_DB}"
[[ -n "${MEDIA_FILE}" && -d "${OLD_MEDIA}" ]] && info "Anciennes photos : sudo rm -rf ${OLD_MEDIA}"
exit 0
