#!/usr/bin/env bash
# =============================================================================
# Kourses — sauvegarde : base PostgreSQL (pg_dump -Fc) + photos des recettes.
# =============================================================================
# Installé en /usr/local/bin/kourses-backup, lancé chaque jour par
# kourses-backup.service (utilisateur kourses, variables de /etc/kourses/kourses.env).
#   sudo systemctl start kourses-backup.service      # sauvegarde immédiate
#
# Produit dans /var/backups/kourses :
#   kourses-db-AAAAMMJJ-HHMMSS.dump        format custom (pg_restore), compressé
#   kourses-media-AAAAMMJJ-HHMMSS.tar.gz   photos ; si rien n'a changé depuis la
#                                          veille, simple lien physique (0 octet en plus)
# Rétention : KOURSES_BACKUP_RETENTION_DAYS jours (14), d'après la date du nom.
# Restauration : sudo kourses-restore --help
# =============================================================================
set -euo pipefail
umask 077

BACKUP_DIR="${KOURSES_BACKUP_DIR:-/var/backups/kourses}"
RETENTION_DAYS="${KOURSES_BACKUP_RETENTION_DAYS:-14}"
MEDIA_DIR="${KOURSES_MEDIA_DIR:-/var/lib/kourses/media}"
MIN_FREE_MB="${KOURSES_BACKUP_MIN_FREE_MB:-1024}"
ENV_FILE="/etc/kourses/kourses.env"

log()  { printf '%s\n' "$*"; }
fail() { printf 'ERREUR : %s\n' "$*" >&2; exit 1; }

[[ "${RETENTION_DAYS}" =~ ^[0-9]+$ ]] || fail "KOURSES_BACKUP_RETENTION_DAYS invalide : ${RETENTION_DAYS}"
[[ "${MIN_FREE_MB}" =~ ^[0-9]+$ ]] || fail "KOURSES_BACKUP_MIN_FREE_MB invalide : ${MIN_FREE_MB}"

# Lancé à la main (hors systemd) par root : on relit le fichier d'environnement.
# Les fichiers créés appartiennent alors à root : la sauvegarde suivante du service
# (utilisateur kourses) doit pouvoir les remplacer et les supprimer, d'où le dossier
# appartenant à kourses et l'état écrit par renommage (étape 2). Préférer :
#   sudo systemctl start kourses-backup.service
if [[ -z "${KOURSES_DB_PASSWORD:-}" && -r "${ENV_FILE}" ]]; then
  KOURSES_DB_PASSWORD="$(awk 'index($0, "KOURSES_DB_PASSWORD=") == 1 { v = substr($0, 21) } END { print v }' "${ENV_FILE}")"
fi
[[ -n "${KOURSES_DB_PASSWORD:-}" ]] || fail "KOURSES_DB_PASSWORD absent (lancer via : systemctl start kourses-backup.service)."

export PGHOST="127.0.0.1" PGPORT="5432" PGUSER="kourses" PGDATABASE="kourses" PGCONNECT_TIMEOUT="15"
export PGPASSWORD="${KOURSES_DB_PASSWORD}"

[[ -d "${BACKUP_DIR}" && -w "${BACKUP_DIR}" ]] || fail "Dossier de sauvegarde inaccessible en écriture : ${BACKUP_DIR}"
cd "${BACKUP_DIR}"

STAMP="$(date +%Y%m%d-%H%M%S)"
DB_FILE="kourses-db-${STAMP}.dump"
MEDIA_FILE="kourses-media-${STAMP}.tar.gz"
STATE_FILE=".media-fingerprint"

cleanup() { rm -f -- "${DB_FILE}.partial" "${MEDIA_FILE}.partial" "${STATE_FILE}.tmp"; }
trap cleanup EXIT

# --- 0. Espace disque : ne jamais remplir le disque partagé avec Argeneo ---------
db_bytes="$(psql -X -q -tAc 'SELECT pg_database_size(current_database())')" \
  || fail "Connexion à la base kourses impossible."
media_kb=0
if [[ -d "${MEDIA_DIR}" ]]; then media_kb="$(du -sk "${MEDIA_DIR}" | cut -f1)"; fi
need_kb=$(( db_bytes / 1024 + media_kb + MIN_FREE_MB * 1024 ))
avail_kb="$(df -Pk "${BACKUP_DIR}" | awk 'NR == 2 { print $4 }')"
if (( avail_kb < need_kb )); then
  fail "Espace disque insuffisant : $(( avail_kb / 1024 )) Mo libres, $(( need_kb / 1024 )) Mo nécessaires (marge ${MIN_FREE_MB} Mo incluse)."
fi

# --- 1. Base ----------------------------------------------------------------------
pg_dump -Fc -f "${DB_FILE}.partial"
pg_restore --list "${DB_FILE}.partial" >/dev/null || fail "Le dump produit est illisible."
mv -f -- "${DB_FILE}.partial" "${DB_FILE}"
log "Base : ${BACKUP_DIR}/${DB_FILE} ($(du -h "${DB_FILE}" | cut -f1))"

# --- 2. Photos ----------------------------------------------------------------------
if [[ -d "${MEDIA_DIR}" ]]; then
  fingerprint="$(cd "${MEDIA_DIR}" && find . -type f -printf '%P\t%s\t%T@\n' | LC_ALL=C sort | sha256sum | cut -d' ' -f1)"
  previous=""
  if [[ -f "${STATE_FILE}" ]]; then
    read -r previous_fp previous_file < "${STATE_FILE}" || true
    if [[ "${previous_fp:-}" == "${fingerprint}" && -n "${previous_file:-}" && -f "${previous_file}" ]]; then
      previous="${previous_file}"
    fi
  fi
  if [[ -n "${previous}" ]] && ln -- "${previous}" "${MEDIA_FILE}" 2>/dev/null; then
    log "Photos inchangées : ${MEDIA_FILE} est un lien vers ${previous}."
  else
    # tar renvoie 1 si une photo change pendant la lecture : archive valide quand même.
    set +e
    tar -C "$(dirname "${MEDIA_DIR}")" --warning=no-file-changed -cf - "$(basename "${MEDIA_DIR}")" \
      | gzip -1 > "${MEDIA_FILE}.partial"
    rcs=("${PIPESTATUS[@]}")
    set -e
    if (( rcs[1] != 0 || (rcs[0] != 0 && rcs[0] != 1) )); then
      fail "Archivage des photos impossible (tar=${rcs[0]}, gzip=${rcs[1]})."
    fi
    gzip -t "${MEDIA_FILE}.partial" || fail "L'archive des photos est corrompue."
    mv -f -- "${MEDIA_FILE}.partial" "${MEDIA_FILE}"
    log "Photos : ${BACKUP_DIR}/${MEDIA_FILE} ($(du -h "${MEDIA_FILE}" | cut -f1))"
  fi
  # Écriture par renommage : un état laissé par un lancement manuel en root (0600)
  # ne peut pas être réécrit par l'utilisateur kourses, mais il peut être remplacé
  # (dossier appartenant à kourses). Sans cela, set -e arrêterait chaque nuit la
  # sauvegarde avant la rétention.
  rm -f -- "${STATE_FILE}.tmp"
  printf '%s %s\n' "${fingerprint}" "${MEDIA_FILE}" > "${STATE_FILE}.tmp"
  mv -f -- "${STATE_FILE}.tmp" "${STATE_FILE}"
else
  log "Pas de dossier photos (${MEDIA_DIR}) : rien à archiver."
fi

# --- 3. Rétention (d'après la date inscrite dans le nom) ----------------------------
cutoff="$(date -d "-${RETENTION_DAYS} days" +%Y%m%d-%H%M%S)"
pruned=0
for f in kourses-db-*.dump kourses-media-*.tar.gz; do
  [[ -f "${f}" ]] || continue
  stamp="${f#kourses-db-}"; stamp="${stamp#kourses-media-}"; stamp="${stamp%%.*}"
  [[ "${stamp}" =~ ^[0-9]{8}-[0-9]{6}$ ]] || continue
  if [[ "${stamp}" < "${cutoff}" ]]; then rm -f -- "${f}"; pruned=$((pruned + 1)); fi
done
(( pruned == 0 )) || log "Rétention ${RETENTION_DAYS} jours : ${pruned} fichier(s) supprimé(s)."

# --- 4. Copie HORS SITE (à configurer : ne pas dépendre uniquement du VPS) ----------
# Décommenter UNE option (la commande s'exécute en tant qu'utilisateur kourses ; ajouter
# le dossier de configuration à ReadWritePaths/ReadOnlyPaths de kourses-backup.service si besoin).
#
# Option A — rclone vers un stockage objet (OVH Object Storage, S3, Backblaze…) :
#   rclone copy "${BACKUP_DIR}/${DB_FILE}" kourses-distant:kourses-sauvegardes/ \
#     --config /etc/kourses/rclone.conf
#   rclone copy "${BACKUP_DIR}/${MEDIA_FILE}" kourses-distant:kourses-sauvegardes/ \
#     --config /etc/kourses/rclone.conf
#
# Option B — rsync par SSH vers une autre machine (clé sans phrase de passe dédiée) :
#   rsync -a -e "ssh -i /etc/kourses/sauvegarde_ed25519" \
#     "${BACKUP_DIR}/${DB_FILE}" "${BACKUP_DIR}/${MEDIA_FILE}" \
#     sauvegarde@hors-site.example.org:/srv/kourses/
#
log "Sauvegarde terminée. (Copie hors site non configurée : voir la fin de /usr/local/bin/kourses-backup.)"
