#!/usr/bin/env bash
# « cond && pass || fail » : pass() ne peut pas échouer, la forme est sûre ici.
# shellcheck disable=SC2015
# =============================================================================
# Test du rendu du vhost nginx de Kourses (sans serveur, sans root).
# =============================================================================
#   bash deploy/tests/nginx-render-test.sh          rendu + assertions + nginx -t
#   bash deploy/tests/nginx-render-test.sh --live   en plus : nginx lancé sur des ports
#                                                   locaux, requêtes curl réelles
# Variables : NGINX_BIN (défaut : nginx du PATH ; sans nginx, seul le rendu est testé),
#   KOURSES_TEST_HTTP_PORT (18780), KOURSES_TEST_HTTPS_PORT (18743),
#   KOURSES_TEST_API_PORT (port d'un vrai backend ; sinon une API factice est lancée sur 18781),
#   KOURSES_TEST_FRONTEND (dossier du front construit ; défaut : frontend/dist).
#
# nginx -t est exécuté avec une reproduction de l'environnement du VPS : conf
# d'Argeneo (gzip au niveau http, blocs certbot avec ipv6only=on) + vhost Kourses.
# =============================================================================
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "${TESTS_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${DEPLOY_DIR}/.." && pwd)"
TEMPLATE="${DEPLOY_DIR}/nginx/courses.argeneo.fr.conf"
LIVE=0
[[ "${1:-}" == "--live" ]] && LIVE=1

# shellcheck source-path=SCRIPTDIR source=../provision.sh
source "${DEPLOY_DIR}/provision.sh"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/kourses-nginx-test.XXXXXX")"
MOCK_PID=""
cleanup_test() {
  if [[ -n "${MOCK_PID}" ]]; then kill "${MOCK_PID}" 2>/dev/null || true; fi
  if [[ -f "${WORK}/srv/run/nginx.pid" ]]; then kill "$(cat "${WORK}/srv/run/nginx.pid")" 2>/dev/null || true; fi
  rm -rf -- "${WORK}"
}
trap cleanup_test EXIT

FAILS=0
pass() { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
fail() { printf '  \033[31mÉCHEC\033[0m %s\n' "$*"; FAILS=$((FAILS + 1)); }
has()     { if grep -qF -- "$2" "$1"; then pass "$3"; else fail "$3 (absent : $2)"; fi; }
has_not() { if grep -qF -- "$2" "$1"; then fail "$3 (présent : $2)"; else pass "$3"; fi; }

LE_OPTS="/etc/letsencrypt/options-ssl-nginx.conf"
LE_DH="/etc/letsencrypt/ssl-dhparams.pem"

render() { render_nginx_conf "${TEMPLATE}" "$@"; }

echo "== Rendu du modèle"
render 0 directive "" ""                 > "${WORK}/http.conf"
render 1 directive "${LE_OPTS}" "${LE_DH}" > "${WORK}/tls.conf"
render 1 listen "" ""                    > "${WORK}/tls-listen.conf"
render 1 none "${LE_OPTS}" ""            > "${WORK}/tls-noh2.conf"

for f in http tls tls-listen tls-noh2; do
  has_not "${WORK}/${f}.conf" "#@" "${f} : aucune directive de modèle restante"
  has_not "${WORK}/${f}.conf" "@@" "${f} : aucun jeton restant"
  if grep -Eq '^[[:space:]]*gzip' "${WORK}/${f}.conf"; then fail "${f} : directive gzip (doublon avec Argeneo)"; else pass "${f} : aucune directive gzip"; fi
  has "${WORK}/${f}.conf" "location ^~ /api/" "${f} : proxy /api"
  has "${WORK}/${f}.conf" "proxy_pass         http://127.0.0.1:8081;" "${f} : backend 127.0.0.1:8081"
  has "${WORK}/${f}.conf" "proxy_read_timeout    300s;" "${f} : délai de lecture 300 s pour l'IA"
  has "${WORK}/${f}.conf" "proxy_send_timeout    300s;" "${f} : délai d'envoi 300 s"
  has "${WORK}/${f}.conf" "client_max_body_size 80m;" "${f} : envoi jusqu'à 80 Mo"
  has "${WORK}/${f}.conf" "try_files \$uri \$uri/ /index.html;" "${f} : repli SPA"
  has "${WORK}/${f}.conf" "root  /opt/kourses/frontend;" "${f} : racine /opt/kourses/frontend"
  has "${WORK}/${f}.conf" "access_log /var/log/nginx/kourses.access.log;" "${f} : logs dédiés"
  has "${WORK}/${f}.conf" "add_header X-Content-Type-Options" "${f} : en-têtes de sécurité"
  if awk '/^[[:space:]]*location[[:space:]]/ { inloc = 1 } inloc && /add_header/ { bad = 1 } /^    }/ { inloc = 0 } END { exit !bad }' "${WORK}/${f}.conf"; then
    fail "${f} : add_header dans une location (masquerait les en-têtes du server)"
  else
    pass "${f} : pas de add_header dans les locations"
  fi
done

has     "${WORK}/http.conf" "location ^~ /.well-known/acme-challenge/" "http : défi ACME servi"
has_not "${WORK}/http.conf" "443" "http : pas de bloc 443"
has_not "${WORK}/http.conf" "ssl_certificate" "http : pas de certificat"
has_not "${WORK}/http.conf" "return 301" "http : pas de redirection"
has_not "${WORK}/http.conf" "Strict-Transport-Security" "http : pas de HSTS"

# shellcheck disable=SC2016  # $request_uri est littéral (texte nginx)
has     "${WORK}/tls.conf" 'return 301 https://courses.argeneo.fr$request_uri;' "tls : redirection 80 -> 443"
has     "${WORK}/tls.conf" "location ^~ /.well-known/acme-challenge/" "tls : défi ACME joignable en HTTP"
has     "${WORK}/tls.conf" "listen      443 ssl;" "tls : listen 443 ssl"
has     "${WORK}/tls.conf" "http2 on;" "tls : http2 on (nginx >= 1.25.1)"
has     "${WORK}/tls.conf" "include ${LE_OPTS};" "tls : options certbot incluses"
has     "${WORK}/tls.conf" "ssl_dhparam ${LE_DH};" "tls : ssl_dhparam"
has     "${WORK}/tls.conf" "Strict-Transport-Security" "tls : HSTS"
has_not "${WORK}/tls.conf" "ipv6only" "tls : aucune option de socket"
has     "${WORK}/tls-listen.conf" "listen      443 ssl http2;" "tls-listen : http2 sur listen (nginx < 1.25.1)"
has_not "${WORK}/tls-listen.conf" "http2 on;" "tls-listen : pas de directive http2"
has     "${WORK}/tls-listen.conf" "ssl_protocols TLSv1.2 TLSv1.3;" "tls-listen : réglages TLS de repli"
has_not "${WORK}/tls-listen.conf" "ssl_dhparam" "tls-listen : pas de dhparam absent"
has_not "${WORK}/tls-noh2.conf" "http2" "tls-noh2 : sans module http2"

# Le délai du proxy doit dépasser le budget Gemini de la génération de semaine
# (2 essais de generateJson + attentes et jeton Vertex) : sinon nginx coupe avant
# le repli heuristique et l'utilisateur voit « Le serveur Kourses ne répond pas ».
PLANNER="${REPO_ROOT}/backend/src/modules/weeks/planner.ts"
read_timeout="$(sed -n 's/^[[:space:]]*proxy_read_timeout[[:space:]]*\([0-9][0-9]*\)s;.*/\1/p' "${WORK}/tls.conf" | head -n1)"
planner_ms="$(grep -o 'timeoutMs: *[0-9_]*' "${PLANNER}" 2>/dev/null | tr -dc '0-9\n' | sort -n | tail -n1 || true)"
if [[ -z "${read_timeout}" ]]; then
  fail "proxy_read_timeout illisible dans le rendu"
elif [[ -z "${planner_ms}" ]]; then
  echo "  (délai Gemini du planificateur introuvable dans ${PLANNER} : comparaison ignorée)"
elif (( read_timeout >= 2 * planner_ms / 1000 + 30 )); then
  pass "proxy_read_timeout ${read_timeout} s > 2 × ${planner_ms} ms (Gemini du planificateur) + marge"
else
  fail "proxy_read_timeout ${read_timeout} s trop court pour 2 × ${planner_ms} ms (Gemini du planificateur) + 30 s"
fi

render 1 directive "${LE_OPTS}" "${LE_DH}" > "${WORK}/tls-bis.conf"
if cmp -s "${WORK}/tls.conf" "${WORK}/tls-bis.conf"; then pass "rendu déterministe"; else fail "rendu non déterministe"; fi

printf 'server {\n#@inconnu\n}\n' > "${WORK}/bad.tpl"
printf '#@if tls\nlisten 443;\n#@endif\n' > "${WORK}/first.tpl"
printf 'server {\n#@if tls\n}\n' > "${WORK}/bad2.tpl"
if render_nginx_conf "${WORK}/bad.tpl" 1 directive "" "" >/dev/null 2>&1; then fail "directive inconnue acceptée"; else pass "directive inconnue refusée"; fi
if render_nginx_conf "${WORK}/bad2.tpl" 1 directive "" "" >/dev/null 2>&1; then fail "#@if non fermé accepté"; else pass "#@if non fermé refusé"; fi
if [[ "$(render_nginx_conf "${WORK}/first.tpl" 0 directive "" "" | grep -c 'listen 443')" == 0 ]]; then pass "#@if en première ligne interprété"; else fail "#@if en première ligne ignoré"; fi

# --- nginx -t dans un préfixe temporaire ------------------------------------------
NGINX="${NGINX_BIN:-$(command -v nginx || true)}"
if [[ -z "${NGINX}" ]]; then
  echo "== nginx absent : validation nginx -t ignorée (définir NGINX_BIN)."
else
  echo "== nginx -t ($("${NGINX}" -v 2>&1))"
  P="${WORK}/srv"
  mkdir -p "${P}"/{conf.d,logs,run,tmp,www,opt/kourses/frontend/assets,opt/argeneo/frontend} \
           "${P}/letsencrypt/live/argeneo.fr" "${P}/letsencrypt/live/courses.argeneo.fr"
  for d in argeneo.fr courses.argeneo.fr; do
    openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=${d}" -addext "subjectAltName=DNS:${d}" \
      -keyout "${P}/letsencrypt/live/${d}/privkey.pem" -out "${P}/letsencrypt/live/${d}/fullchain.pem" 2>/dev/null
  done
  cp "${TESTS_DIR}/fixtures/options-ssl-nginx.conf" "${P}/letsencrypt/options-ssl-nginx.conf"
  openssl dhparam -dsaparam -out "${P}/letsencrypt/ssl-dhparams.pem" 2048 2>/dev/null

  # Sans IPv6 dans le noyau (certains conteneurs), nginx ne peut pas tester les
  # listen [::] : on les retire pour le test (le VPS, lui, a IPv6).
  NO_IPV6_SED=(-e 's#^$##')
  if [[ ! -e /proc/net/if_inet6 ]]; then
    echo "  (pas d'IPv6 dans cet environnement : listen [::] retirés pour nginx -t)"
    NO_IPV6_SED=(-e '/listen *\[::\]/d')
  fi
  # nginx -t ouvre réellement les sockets d'écoute : sans root, ports 80/443 remplacés
  # (identiquement dans les deux confs, donc les conflits éventuels restent visibles).
  HTTP_PORT="${KOURSES_TEST_HTTP_PORT:-18780}"
  HTTPS_PORT="${KOURSES_TEST_HTTPS_PORT:-18743}"
  PORT_SED=(-e 's#^$##')
  if (( EUID != 0 || LIVE )); then
    PORT_SED=(-e "s/^\([[:space:]]*listen[[:space:]][[:space:]]*\(\[::\]:\)\{0,1\}\)80\([;[:space:]]\)/\1${HTTP_PORT}\3/"
              -e "s/^\([[:space:]]*listen[[:space:]][[:space:]]*\(\[::\]:\)\{0,1\}\)443\([;[:space:]]\)/\1${HTTPS_PORT}\3/")
    echo "  (ports d'écoute 80/443 remplacés par ${HTTP_PORT}/${HTTPS_PORT} pour le test)"
  fi
  rewrite() {
    sed -e "s#/etc/letsencrypt#${P}/letsencrypt#g" -e "s#/var/log/nginx#${P}/logs#g" \
        -e "s#/opt/kourses#${P}/opt/kourses#g" -e "s#/opt/argeneo#${P}/opt/argeneo#g" \
        -e "s#/var/www/html#${P}/www#g" "${NO_IPV6_SED[@]}" "${PORT_SED[@]}" "$@"
  }
  cat > "${P}/nginx.conf" <<EOF
worker_processes 1;
pid ${P}/run/nginx.pid;
error_log ${P}/logs/error.log;
events { worker_connections 64; }
http {
    types {
        text/html html; text/css css; application/javascript js; application/json json;
        image/svg+xml svg; image/png png; font/woff2 woff2; application/manifest+json webmanifest;
    }
    default_type application/octet-stream;
    client_body_temp_path ${P}/tmp/body;
    proxy_temp_path       ${P}/tmp/proxy;
    fastcgi_temp_path     ${P}/tmp/fastcgi;
    uwsgi_temp_path       ${P}/tmp/uwsgi;
    scgi_temp_path        ${P}/tmp/scgi;
    access_log ${P}/logs/access.log;
    include ${P}/conf.d/*.conf;
}
EOF
  rewrite "${TESTS_DIR}/fixtures/argeneo-like.conf" > "${P}/conf.d/argeneo.fr.conf"
  nginx_t() { "${NGINX}" -p "${P}" -e "${P}/logs/error.log" -c "${P}/nginx.conf" -t 2>&1; }

  out="$(nginx_t)" && pass "conf Argeneo seule valide" || { fail "conf Argeneo seule invalide"; printf '%s\n' "${out}"; }
  for f in http tls tls-listen tls-noh2; do
    rewrite "${WORK}/${f}.conf" > "${P}/conf.d/courses.argeneo.fr.conf"
    if out="$(nginx_t)"; then pass "nginx -t : Argeneo + Kourses (${f})"; else fail "nginx -t : Argeneo + Kourses (${f})"; printf '%s\n' "${out}"; fi
  done
  # Témoin : un gzip redéclaré doit bien être refusé (le harnais détecte le piège).
  { printf 'gzip on;\n'; rewrite "${WORK}/tls.conf"; } > "${P}/conf.d/courses.argeneo.fr.conf"
  if nginx_t >/dev/null; then fail "témoin : gzip en double non détecté"; else pass "témoin : gzip en double refusé par nginx -t"; fi
  rewrite "${WORK}/tls.conf" > "${P}/conf.d/courses.argeneo.fr.conf"

  # --- Test réel (facultatif) --------------------------------------------------------
  if (( LIVE )); then
    echo "== Test réel (nginx démarré sur des ports locaux)"
    API_PORT="${KOURSES_TEST_API_PORT:-}"
    FRONT="${KOURSES_TEST_FRONTEND:-${REPO_ROOT}/frontend/dist}"
    [[ -f "${FRONT}/index.html" ]] || { echo "Front construit introuvable : ${FRONT}" >&2; exit 1; }
    rm -rf "${P}/opt/kourses/frontend" && cp -R "${FRONT}" "${P}/opt/kourses/frontend"
    printf 'secret\n' > "${P}/opt/kourses/frontend/.kourses-own-assets"
    if [[ -z "${API_PORT}" ]]; then
      API_PORT=18781
      node -e '
        require("http").createServer((q, r) => {
          if (q.url === "/api/health") { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ ok: true, version: "test", xff: q.headers["x-forwarded-for"] || null, proto: q.headers["x-forwarded-proto"] || null })); return; }
          if (q.url === "/api/lent") { setTimeout(() => r.end("{}"), 200); return; }
          r.statusCode = 404; r.end("{}");
        }).listen(Number(process.argv[1]), "127.0.0.1");' "${API_PORT}" &
      MOCK_PID="$!"
      sleep 0.5
    fi
    # Confs déjà sur les ports de test (rewrite) ; redirection et upstream de test, pas d'IPv6.
    for f in "${P}/conf.d/argeneo.fr.conf" "${P}/conf.d/courses.argeneo.fr.conf"; do
      sed -i -e '/listen *\[::\]/d' \
             -e "s#https://courses.argeneo.fr\$request_uri#https://courses.argeneo.fr:${HTTPS_PORT}\$request_uri#" \
             -e "s#127.0.0.1:8081#127.0.0.1:${API_PORT}#" "${f}"
    done
    # Droits comme en production (dossiers 0755, fichiers lisibles) : lancé en root,
    # nginx fait tourner ses workers sous un utilisateur non privilégié.
    chmod 0755 "${WORK}"
    chmod -R a+rX "${P}"
    chmod -R a+rwX "${P}/tmp"
    "${NGINX}" -p "${P}" -e "${P}/logs/error.log" -c "${P}/nginx.conf"
    sleep 0.5
    H="courses.argeneo.fr"
    C=(curl -sk --noproxy '*' --resolve "${H}:${HTTP_PORT}:127.0.0.1" --resolve "${H}:${HTTPS_PORT}:127.0.0.1")
    B="https://${H}:${HTTPS_PORT}"
    hdr() { "${C[@]}" -o /dev/null -D - "$@" | tr -d '\r'; }
    code() { "${C[@]}" -o /dev/null -w '%{http_code}' "$@"; }

    [[ "$(code "http://${H}:${HTTP_PORT}/recettes")" == 301 ]] && pass "HTTP -> 301" || fail "HTTP -> 301"
    hdr "http://${H}:${HTTP_PORT}/recettes" | grep -qi "^location: https://${H}:${HTTPS_PORT}/recettes" && pass "redirection vers https" || fail "redirection vers https"
    mkdir -p "${P}/www/.well-known/acme-challenge" && printf 'jeton' > "${P}/www/.well-known/acme-challenge/t1"
    [[ "$("${C[@]}" "http://${H}:${HTTP_PORT}/.well-known/acme-challenge/t1")" == jeton ]] && pass "défi ACME servi en HTTP" || fail "défi ACME servi en HTTP"
    [[ "$(code --http2 "${B}/")" == 200 ]] && pass "HTTPS / -> 200" || fail "HTTPS / -> 200"
    "${C[@]}" --http2 -o /dev/null -w '%{http_version}' "${B}/" | grep -q '^2' && pass "HTTP/2 négocié" || fail "HTTP/2 négocié"
    h="$(hdr "${B}/recettes/12")"
    grep -qi '^content-type: text/html' <<< "${h}" && pass "repli SPA (route profonde -> index.html)" || fail "repli SPA"
    grep -qi '^cache-control: no-cache' <<< "${h}" && pass "index.html non mis en cache" || fail "index.html non mis en cache"
    grep -qi '^strict-transport-security: max-age=31536000' <<< "${h}" && pass "HSTS" || fail "HSTS"
    grep -qi '^x-content-type-options: nosniff' <<< "${h}" && pass "nosniff" || fail "nosniff"
    grep -qi '^permissions-policy: .*microphone=(self)' <<< "${h}" && pass "micro autorisé (self)" || fail "Permissions-Policy"
    asset="$(cd "${P}/opt/kourses/frontend" && find assets -name '*.js' | head -n1)"
    if [[ -n "${asset}" ]]; then
      h="$(hdr "${B}/${asset}")"
      grep -qi '^cache-control: max-age=315360000' <<< "${h}" && pass "assets : cache long" || fail "assets : cache long"
      grep -qi '^x-content-type-options: nosniff' <<< "${h}" && pass "assets : en-têtes de sécurité hérités" || fail "assets : en-têtes hérités"
      grep -qi '^content-encoding: gzip' <<< "$(hdr -H 'Accept-Encoding: gzip' "${B}/${asset}")" && pass "assets : gzip (réglages Argeneo hérités)" || fail "assets : gzip"
    fi
    [[ "$(code "${B}/assets/absent-123.js")" == 404 ]] && pass "asset absent -> 404 (pas index.html)" || fail "asset absent -> 404"
    for f in sw.js registerSW.js manifest.webmanifest; do
      [[ -f "${P}/opt/kourses/frontend/${f}" ]] || continue
      grep -qi '^cache-control: no-cache' <<< "$(hdr "${B}/${f}")" && pass "${f} : pas de cache" || fail "${f} : pas de cache"
    done
    [[ -f "${P}/opt/kourses/frontend/manifest.webmanifest" ]] && { grep -qi '^content-type: application/manifest+json' <<< "$(hdr "${B}/manifest.webmanifest")" && pass "manifest : type MIME" || fail "manifest : type MIME"; }
    [[ "$(code "${B}/.kourses-own-assets")" == 403 ]] && pass "fichier caché refusé" || fail "fichier caché refusé"
    body="$("${C[@]}" -H 'X-Forwarded-For: 6.6.6.6' "${B}/api/health")"
    grep -q '"ok":true' <<< "${body}" && pass "proxy /api/health" || fail "proxy /api/health (${body})"
    if [[ -z "${KOURSES_TEST_API_PORT:-}" ]]; then
      grep -q '"xff":"127.0.0.1"' <<< "${body}" && pass "X-Forwarded-For écrasé (non falsifiable)" || fail "X-Forwarded-For (${body})"
      grep -q '"proto":"https"' <<< "${body}" && pass "X-Forwarded-Proto https" || fail "X-Forwarded-Proto (${body})"
    fi
    if [[ -n "${MOCK_PID}" ]]; then
      kill "${MOCK_PID}" 2>/dev/null || true
      MOCK_PID=""
      sleep 0.3
      body="$("${C[@]}" -w ' %{http_code}' "${B}/api/health")"
      [[ "${body}" == *'"code":"unavailable"'*' 503' ]] && pass "backend arrêté -> 503 JSON en français" || fail "backend arrêté -> 503 JSON (${body})"
    fi
    head -c 85000000 /dev/zero > "${WORK}/big.bin"
    body="$("${C[@]}" -w ' %{http_code}' -X POST --data-binary "@${WORK}/big.bin" -H 'Content-Type: application/octet-stream' "${B}/api/catalog/import")"
    [[ "${body}" == *'"code":"too_large"'*' 413' ]] && pass "envoi > 80 Mo -> 413 JSON" || fail "envoi > 80 Mo -> 413 JSON (${body})"
  fi
fi

echo
if (( FAILS )); then echo "${FAILS} échec(s)."; exit 1; fi
echo "Tous les tests du vhost nginx sont passés."
