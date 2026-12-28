#!/usr/bin/env bash
# =============================================================================
# Test « sauvegarde restaurable » : reproduit sur un PostgreSQL jetable ce que
# font provision.sh, kourses-backup et kourses-restore en production.
# =============================================================================
#   1. deploy/postgres/setup.sql (rôle + base, extensions en superutilisateur) ;
#   2. migrations appliquées par le backend construit, en tant que rôle applicatif
#      (non superutilisateur, comme sur le VPS) ;
#   3. pg_dump -Fc en tant que rôle applicatif (comme kourses-backup) ;
#   4. restauration avec les options de kourses-restore dans une base neuve ;
#   5. comparaison (tables, propriétaires, migrations).
#
# Usage : PGHOST=localhost PGUSER=postgres [PGPASSWORD=…] bash deploy/tests/backup-restore-test.sh
# Prérequis : backend construit (backend/dist/cli.js), psql/pg_dump/pg_restore, Node >= 20.
# Les objets de test s'appellent kourses_rt* (jamais la base « kourses »).
# =============================================================================
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${TESTS_DIR}/../.." && pwd)"
NAME="${KOURSES_RT_NAME:-kourses_rt}"
[[ "${NAME}" =~ ^kourses_rt[a-z0-9_]*$ ]] || { echo "KOURSES_RT_NAME doit commencer par kourses_rt" >&2; exit 2; }
export PGHOST="${PGHOST:-localhost}" PGPORT="${PGPORT:-5432}"
ADMIN_USER="${PGUSER:-postgres}"
CLI="${REPO_ROOT}/backend/dist/cli.js"
[[ -f "${CLI}" ]] || { echo "Backend non construit : ${CLI} absent (cd backend && node build.mjs)." >&2; exit 2; }

WORK="$(mktemp -d "${TMPDIR:-/tmp}/kourses-rt.XXXXXX")"
PW="$(openssl rand -hex 24)"
admin() { psql -X -q -v ON_ERROR_STOP=1 -U "${ADMIN_USER}" -d postgres "$@"; }
drop_test_objects() {
  admin -c "DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)" >/dev/null 2>&1 || true
  admin -c "DROP DATABASE IF EXISTS ${NAME}_avant WITH (FORCE)" >/dev/null 2>&1 || true
  admin -c "DROP ROLE IF EXISTS ${NAME}" >/dev/null 2>&1 || true
}
cleanup() { drop_test_objects; rm -rf -- "${WORK}"; }
trap cleanup EXIT

sed "s/kourses/${NAME}/g" "${REPO_ROOT}/deploy/postgres/setup.sql" > "${WORK}/setup.sql"
setup_db() {   # $1 = locale ('' = celle du cluster)
  { printf '\\set %s_pw %s\n' "${NAME}" "'${PW}'"
    printf '\\set db_locale %s\n' "'$1'"
    cat "${WORK}/setup.sql"; } | psql -X -q -v ON_ERROR_STOP=1 -U "${ADMIN_USER}" -d postgres -f - >/dev/null
}
summary() {
  psql -X -q -tA -U "${ADMIN_USER}" -d "$1" -c \
    "SELECT (SELECT count(*) FROM pg_tables WHERE schemaname = 'public') || ' tables ; propriétaires : '
            || (SELECT string_agg(DISTINCT tableowner, ',') FROM pg_tables WHERE schemaname = 'public')
            || ' ; migrations : ' || (SELECT string_agg(id, ',' ORDER BY id) FROM schema_migrations)"
}

echo "== 1. Rôle et base (setup.sql, deux fois : idempotent)"
drop_test_objects
setup_db ""
setup_db ""

echo "== 2. Migrations en tant que rôle applicatif"
DATABASE_URL="postgres://${NAME}:${PW}@${PGHOST}:${PGPORT}/${NAME}" NODE_ENV=production \
  KOURSES_JWT_SECRET="$(openssl rand -hex 32)" node "${CLI}" migrate
before="$(summary "${NAME}")"
echo "    ${before}"

echo "== 3. pg_dump -Fc (comme kourses-backup)"
PGPASSWORD="${PW}" pg_dump -U "${NAME}" -d "${NAME}" -Fc -f "${WORK}/db.dump"
pg_restore --list "${WORK}/db.dump" >/dev/null

echo "== 4. Restauration (comme kourses-restore)"
locale="$(psql -X -q -tA -U "${ADMIN_USER}" -d postgres -c "SELECT datcollate FROM pg_database WHERE datname = '${NAME}'")"
admin -c "ALTER DATABASE ${NAME} RENAME TO ${NAME}_avant"
setup_db "${locale}"
if ! pg_restore -U "${ADMIN_USER}" --no-owner --role="${NAME}" --no-comments --single-transaction \
       --exit-on-error -d "${NAME}" < "${WORK}/db.dump"; then
  echo "ÉCHEC : la sauvegarde n'est pas restaurable." >&2
  echo "Cause fréquente : une fonction SQL appelle une autre fonction sans la préfixer par « public. »" >&2
  echo "(pg_restore travaille avec search_path vide) : corriger dans une NOUVELLE migration." >&2
  exit 1
fi
after="$(summary "${NAME}")"
echo "    ${after}"
[[ "${before}" == "${after}" ]] || { echo "ÉCHEC : la base restaurée diffère de l'originale." >&2; exit 1; }
[[ "${after}" == *"propriétaires : ${NAME} ;"* ]] || { echo "ÉCHEC : objets restaurés sans le bon propriétaire." >&2; exit 1; }

echo "== 5. Le backend démarre sur la base restaurée (migrations à jour)"
DATABASE_URL="postgres://${NAME}:${PW}@${PGHOST}:${PGPORT}/${NAME}" NODE_ENV=production \
  KOURSES_JWT_SECRET="$(openssl rand -hex 32)" node "${CLI}" migrate

echo
echo "Sauvegarde restaurable : OK."
