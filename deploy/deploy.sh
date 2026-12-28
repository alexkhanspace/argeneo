#!/usr/bin/env bash
# =============================================================================
# Kourses — déploiement vers le VPS (depuis un poste de dev ou la CI GitHub).
# =============================================================================
#   ./deploy/deploy.sh                  build complet + envoi + activation
#   SKIP_BUILD=1 ./deploy/deploy.sh     réutilise backend/dist et frontend/dist déjà construits
#   DRY_RUN=1 ./deploy/deploy.sh        build + paquet, puis AFFICHE les commandes distantes
#                                       au lieu de les exécuter (aucune connexion SSH)
#
# Étapes : build (backend esbuild + frontend Vite) -> paquet de staging (dist,
# migrations, node_modules de production, version) -> rsync vers
# /opt/kourses/.incoming (sudo rsync) -> activate.sh sur le serveur
# (provision.sh, bascule, restart, santé, nginx -t && reload).
#
# Variables :
#   KOURSES_HOST       cible SSH (défaut : rocky@argeneo.fr ; sudo sans mot de passe requis)
#   SKIP_BUILD=1       ne pas reconstruire
#   DRY_RUN=1          ne rien exécuter à distance
#   KOURSES_SSH_OPTS   options ssh (défaut : délais de connexion et keepalive)
#   GEMINI_API_KEY     transmise au serveur si définie (jamais affichée)
#   CERTBOT_EMAIL      transmise au serveur si définie (jamais affichée)
#   KOURSES_ROLLBACK=0, KOURSES_NO_SWAP=1, KOURSES_NO_CERTBOT=1, KOURSES_HEALTH_TRIES
#                      transmises à activate.sh / provision.sh
#   KOURSES_KEEP_STAGE=1  conserve le dossier de staging local (débogage)
#
# Compatible bash 3.2 (macOS) : pas de tableaux associatifs ni de mapfile.
# =============================================================================
set -euo pipefail

KOURSES_HOST="${KOURSES_HOST:-rocky@argeneo.fr}"
SKIP_BUILD="${SKIP_BUILD:-0}"
DRY_RUN="${DRY_RUN:-0}"
KOURSES_SSH_OPTS="${KOURSES_SSH_OPTS:--o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=8}"
KEEP_STAGE="${KOURSES_KEEP_STAGE:-0}"
readonly REMOTE_BASE="/opt/kourses"
readonly REMOTE_INCOMING="${REMOTE_BASE}/.incoming"
readonly PUBLIC_URL="https://courses.argeneo.fr"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKEND_DIR="${REPO_ROOT}/backend"
FRONTEND_DIR="${REPO_ROOT}/frontend"

log()  { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33m[attention]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[ERREUR]\033[0m %s\n' "$*" >&2; exit 1; }

# Aide : le bloc de commentaires d'en-tête, sans les lignes de séparation.
usage() { awk 'NR > 1 && /^#/ { if ($0 ~ /^# =+$/) next; sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  "") ;;
  *) die "Argument inconnu : $1 (voir --help)." ;;
esac

STAGE=""
cleanup() {
  if [[ -n "${STAGE}" && -d "${STAGE}" ]]; then
    if [[ "${KEEP_STAGE}" == "1" ]]; then info "Staging conservé : ${STAGE}"; else rm -rf -- "${STAGE}"; fi
  fi
}
trap cleanup EXIT

need() { command -v "$1" >/dev/null 2>&1 || die "Commande introuvable : $1"; }

read -r -a SSH_ARGS <<< "${KOURSES_SSH_OPTS}"
[[ "${KOURSES_HOST}" =~ ^[A-Za-z0-9._@-]+$ ]] || die "KOURSES_HOST invalide : ${KOURSES_HOST}"
for var in KOURSES_ROLLBACK KOURSES_NO_SWAP KOURSES_NO_CERTBOT KOURSES_HEALTH_TRIES; do
  value="$(eval "printf '%s' \"\${${var}:-}\"")"
  [[ -z "${value}" || "${value}" =~ ^[0-9]+$ ]] || die "${var} doit être un entier (reçu : ${value})."
done

# --- 0. Pré-requis locaux ---------------------------------------------------------
need node
need npm
if [[ "${DRY_RUN}" != "1" ]]; then need ssh; need rsync; fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "${NODE_MAJOR}" -ge 20 ]] || die "Node.js >= 20 requis en local (trouvé : $(node --version))."

# --- 1. Build ---------------------------------------------------------------------
if [[ "${SKIP_BUILD}" != "1" ]]; then
  log "Build du backend (npm ci && node build.mjs)"
  ( cd "${BACKEND_DIR}" && npm ci --no-audit --no-fund && node build.mjs )
  log "Build du frontend (npm ci && npm run build)"
  ( cd "${FRONTEND_DIR}" && npm ci --no-audit --no-fund && npm run build )
else
  log "SKIP_BUILD=1 : artefacts existants réutilisés"
fi

[[ -f "${BACKEND_DIR}/dist/server.js" && -f "${BACKEND_DIR}/dist/cli.js" ]] \
  || die "backend/dist/server.js ou cli.js absent : lancez un build (sans SKIP_BUILD)."
[[ -f "${FRONTEND_DIR}/dist/index.html" ]] || die "frontend/dist/index.html absent : lancez un build."
ls "${BACKEND_DIR}"/migrations/*.sql >/dev/null 2>&1 || die "Aucune migration dans backend/migrations."
if [[ "${SKIP_BUILD}" == "1" && -n "$(find "${BACKEND_DIR}/src" -newer "${BACKEND_DIR}/dist/server.js" -type f -print 2>/dev/null | head -n 1)" ]]; then
  warn "Des sources du backend sont plus récentes que backend/dist : le build est peut-être périmé."
fi

# --- 2. Version de la release -----------------------------------------------------
PKG_VERSION="$(node -p 'require(process.argv[1]).version' "${BACKEND_DIR}/package.json")"
GIT_REV=""
if [[ -n "${GITHUB_SHA:-}" ]]; then
  GIT_REV="$(printf '%s' "${GITHUB_SHA}" | cut -c1-12)"
elif command -v git >/dev/null 2>&1 && git -C "${REPO_ROOT}" rev-parse --git-dir >/dev/null 2>&1; then
  GIT_REV="$(git -C "${REPO_ROOT}" rev-parse --short=12 HEAD 2>/dev/null || true)"
  if [[ -n "${GIT_REV}" && -n "$(git -C "${REPO_ROOT}" status --porcelain 2>/dev/null | head -n 1)" ]]; then
    GIT_REV="${GIT_REV}-dirty-$(date -u +%Y%m%d%H%M%S)"
  fi
fi
[[ -n "${GIT_REV}" ]] || GIT_REV="$(date -u +%Y%m%d%H%M%S)"
RELEASE="${PKG_VERSION}+${GIT_REV}"
[[ "${RELEASE}" =~ ^[A-Za-z0-9.+_-]+$ ]] || die "Version de release invalide : ${RELEASE}"

# --- 3. Paquet de staging -----------------------------------------------------------
log "Préparation du paquet ${RELEASE}"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/kourses-deploy.XXXXXX")"
mkdir -p "${STAGE}/backend" "${STAGE}/frontend" "${STAGE}/deploy"
cp -R "${BACKEND_DIR}/dist" "${BACKEND_DIR}/migrations" "${STAGE}/backend/"
cp "${BACKEND_DIR}/package.json" "${BACKEND_DIR}/package-lock.json" "${STAGE}/backend/"
if [[ -f "${BACKEND_DIR}/.npmrc" ]]; then cp "${BACKEND_DIR}/.npmrc" "${STAGE}/backend/"; fi
info "Dépendances de production (npm ci --omit=dev)…"
( cd "${STAGE}/backend" && npm ci --omit=dev --no-audit --no-fund --loglevel=error )
# Le VPS est sous Linux x86_64 : un module natif compilé ailleurs (macOS) n'y tournerait pas.
if [[ "$(uname -s)" != "Linux" && -n "$(find "${STAGE}/backend/node_modules" -name '*.node' -type f -print 2>/dev/null | head -n 1)" ]]; then
  die "Dépendances natives compilées pour $(uname -s) : déployez depuis Linux ou via GitHub Actions."
fi

# Chaque import externe du bundle doit être résolu par les dépendances de production
# (évite un paquet resté en devDependencies, découvert seulement sur le serveur).
cat > "${STAGE}/backend/.kourses-deps-check.mjs" <<'EOF'
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
if (typeof import.meta.resolve !== 'function') {
  console.log('    (Node sans import.meta.resolve : vérification des dépendances ignorée)');
  process.exit(0);
}
const builtins = new Set(builtinModules);
const specs = new Set();
const patterns = [
  /^(?:import|export)\b[^\n]*?\bfrom\s*["']([^"']+)["']/gm,
  /^\}\s*from\s*["']([^"']+)["']/gm,
  /^import\s*["']([^"']+)["']/gm,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
];
for (const file of fs.readdirSync(dist)) {
  if (!file.endsWith('.js')) continue;
  const src = fs.readFileSync(path.join(dist, file), 'utf8');
  for (const re of patterns) for (const m of src.matchAll(re)) specs.add(m[1]);
}
const missing = [];
for (const spec of specs) {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:') || builtins.has(spec)) continue;
  try { import.meta.resolve(spec); } catch { missing.push(spec); }
}
if (missing.length) {
  console.error(`Modules introuvables dans les dépendances de production : ${missing.join(', ')}`);
  console.error('Déplacez-les de devDependencies vers dependencies (backend/package.json).');
  process.exit(1);
}
console.log(`    ${specs.size} import(s) externe(s) vérifié(s).`);
EOF
node "${STAGE}/backend/.kourses-deps-check.mjs" || die "Dépendances de production incomplètes."
rm -f "${STAGE}/backend/.kourses-deps-check.mjs"

printf 'KOURSES_VERSION=%s\n' "${RELEASE}" > "${STAGE}/backend/release.env"
cp -R "${FRONTEND_DIR}/dist/." "${STAGE}/frontend/"
for item in activate.sh provision.sh nginx systemd backup postgres bin; do
  [[ -e "${SCRIPT_DIR}/${item}" ]] || die "deploy/${item} manquant."
  cp -R "${SCRIPT_DIR}/${item}" "${STAGE}/deploy/"
done
chmod 0755 "${STAGE}/deploy/activate.sh" "${STAGE}/deploy/provision.sh" "${STAGE}/deploy/bin/kourses-cli" \
           "${STAGE}/deploy/backup/kourses-backup.sh" "${STAGE}/deploy/backup/kourses-restore.sh"
printf '%s\n' "${RELEASE}" > "${STAGE}/RELEASE"
info "Paquet prêt : $(du -sh "${STAGE}" | cut -f1) (backend $(du -sh "${STAGE}/backend" | cut -f1), frontend $(du -sh "${STAGE}/frontend" | cut -f1))."

# --- 4. Envoi et activation -----------------------------------------------------------
# Script distant de préparation (sudo sans mot de passe, rsync, dossier d'arrivée).
remote_prepare_script() {
  cat <<EOF
set -eu
sudo -n true 2>/dev/null || { echo "sudo sans mot de passe indisponible pour \$(id -un) sur \$(hostname)." >&2; exit 1; }
command -v rsync >/dev/null 2>&1 || sudo -n dnf install -y rsync
sudo -n install -d -m 0755 -o root -g root ${REMOTE_BASE}
sudo -n install -d -m 0700 -o root -g root ${REMOTE_INCOMING}
EOF
}

# Script distant d'activation. Les secrets sont transmis par l'entrée standard de
# ssh (jamais sur une ligne de commande) ; masqués si $1 = mask.
remote_activate_script() {
  local mask="${1:-}" var value
  printf 'set -eu\n'
  for var in GEMINI_API_KEY CERTBOT_EMAIL; do
    value="$(eval "printf '%s' \"\${${var}:-}\"")"
    [[ -n "${value}" ]] || continue
    if [[ "${mask}" == "mask" ]]; then printf 'export %s=%s\n' "${var}" "'<masqué>'"; else printf 'export %s=%q\n' "${var}" "${value}"; fi
  done
  for var in KOURSES_ROLLBACK KOURSES_NO_SWAP KOURSES_NO_CERTBOT KOURSES_HEALTH_TRIES; do
    value="$(eval "printf '%s' \"\${${var}:-}\"")"
    [[ -n "${value}" ]] || continue
    printf 'export %s=%s\n' "${var}" "${value}"
  done
  printf 'exec bash %s/deploy/activate.sh </dev/null\n' "${REMOTE_INCOMING}"
}

RSYNC_RSH="ssh ${KOURSES_SSH_OPTS}"
RSYNC_ARGS=(-rlptDz --delete --rsync-path="sudo -n rsync" -e "${RSYNC_RSH}" "${STAGE}/" "${KOURSES_HOST}:${REMOTE_INCOMING}/")

if [[ "${DRY_RUN}" == "1" ]]; then
  log "DRY_RUN=1 : commandes distantes NON exécutées"
  printf '\n[1] ssh %s %s bash -s  <<SCRIPT\n' "${KOURSES_SSH_OPTS}" "${KOURSES_HOST}"
  remote_prepare_script | sed 's/^/      /'
  printf '    SCRIPT\n\n[2] rsync'
  printf ' %q' "${RSYNC_ARGS[@]}"
  printf '\n\n[3] ssh %s %s sudo -n bash -s  <<SCRIPT\n' "${KOURSES_SSH_OPTS}" "${KOURSES_HOST}"
  remote_activate_script mask | sed 's/^/      /'
  printf '    SCRIPT\n'
  log "Simulation terminée : paquet ${RELEASE} valide."
  exit 0
fi

log "Connexion à ${KOURSES_HOST}"
remote_prepare_script | ssh ${SSH_ARGS[@]+"${SSH_ARGS[@]}"} "${KOURSES_HOST}" bash -s \
  || die "Préparation distante impossible (accès SSH, sudo sans mot de passe ?)."

log "Envoi vers ${KOURSES_HOST}:${REMOTE_INCOMING}"
rsync "${RSYNC_ARGS[@]}"

log "Activation sur le serveur"
remote_activate_script | ssh ${SSH_ARGS[@]+"${SSH_ARGS[@]}"} "${KOURSES_HOST}" sudo -n bash -s \
  || die "Activation échouée sur ${KOURSES_HOST} (voir le journal ci-dessus)."

log "Kourses ${RELEASE} déployé : ${PUBLIC_URL}"
