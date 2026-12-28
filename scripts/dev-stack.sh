#!/usr/bin/env bash
# Démarre une pile de dev isolée : base kourses_dev_<nom>, backend sur <apiPort>, Vite sur <webPort>.
#   scripts/dev-stack.sh recipes 8150 5250        # démarre (idempotent)
#   scripts/dev-stack.sh recipes 8150 5250 stop   # arrête
# Journaux : /tmp/kourses-<nom>-api.log et /tmp/kourses-<nom>-web.log
set -euo pipefail
NAME="${1:?nom}"; API_PORT="${2:?port api}"; WEB_PORT="${3:?port web}"; ACTION="${4:-start}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PIDS="/tmp/kourses-${NAME}.pids"
DB="kourses_dev_${NAME//-/_}"

stop() {
  if [[ -f "$PIDS" ]]; then
    while read -r pid; do kill "$pid" 2>/dev/null || true; done < "$PIDS"
    rm -f "$PIDS"
  fi
  # filets de sécurité (processus enfants)
  pkill -f "KOURSES_STACK=${NAME} " 2>/dev/null || true
  fuser -k "${API_PORT}/tcp" 2>/dev/null || true
  fuser -k "${WEB_PORT}/tcp" 2>/dev/null || true
}

if [[ "$ACTION" == "stop" ]]; then stop; echo "pile ${NAME} arrêtée"; exit 0; fi
stop
psql -h localhost -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${DB}'" | grep -q 1 || psql -h localhost -U postgres -qc "CREATE DATABASE ${DB}"

export NO_PROXY="localhost,127.0.0.1" no_proxy="localhost,127.0.0.1"
(
  cd "$ROOT/backend"
  env KOURSES_STACK="${NAME}" NODE_ENV=development KOURSES_PORT="$API_PORT" KOURSES_HOST=127.0.0.1 \
    DATABASE_URL="postgres://postgres@localhost:5432/${DB}" KOURSES_MEDIA_DIR="/tmp/kourses-media-${NAME}" \
    KOURSES_COOKIE_SECURE=false LOG_LEVEL=warn GEMINI_API_KEY="${GEMINI_API_KEY:-}" \
    nohup npx tsx src/server.ts > "/tmp/kourses-${NAME}-api.log" 2>&1 &
  echo $! >> "$PIDS"
)
(
  cd "$ROOT/frontend"
  env KOURSES_STACK="${NAME}" KOURSES_API_PROXY="http://127.0.0.1:${API_PORT}" KOURSES_WEB_PORT="$WEB_PORT" \
    nohup npx vite --host 127.0.0.1 > "/tmp/kourses-${NAME}-web.log" 2>&1 &
  echo $! >> "$PIDS"
)
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:${API_PORT}/api/health" >/dev/null && curl -sf "http://127.0.0.1:${WEB_PORT}/" >/dev/null; then
    echo "pile ${NAME} prête : web http://127.0.0.1:${WEB_PORT}  api http://127.0.0.1:${API_PORT}  base ${DB}"
    exit 0
  fi
  sleep 1
done
echo "La pile ${NAME} ne répond pas. Journaux :" >&2
tail -n 30 "/tmp/kourses-${NAME}-api.log" "/tmp/kourses-${NAME}-web.log" >&2
exit 1
