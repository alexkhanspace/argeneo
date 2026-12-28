# Kourses

**Kourses** est l'application familiale qui répond chaque semaine à la question
« on mange quoi ? » : elle propose les menus de la semaine avec Gemini à partir de
nos recettes et de nos profils, calcule la liste de courses **chiffrée avec les prix
Leclerc**, tient le budget, suit le placard et les dates limites, et apprend de nos
habitudes. Application privée, en français, pensée d'abord pour le téléphone.

Cahier des charges : [`CDC_Kourses.md`](CDC_Kourses.md) · contrat d'API : [`API.md`](API.md)
et [`shared/api-types.ts`](shared/api-types.ts) · conventions : [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Fonctionnalités

- **Foyer paramétrable** : autant de personnes que nécessaire (ajout, retrait,
  désactivation, invités ponctuels), profils avec besoins caloriques, allergies
  (14 allergènes UE), régimes et préférences. Plusieurs comptes par foyer.
- **Catalogue Leclerc** : import des exports CSV (drive et magasin), prix au kilo /
  litre / pièce, rayon, photos, historique des prix, nutrition via Open Food Facts.
- **Recettes** : saisie, **dictée au micro** structurée par Gemini, photos (générées
  ou prises au téléphone), coût par portion, filtres.
- **Menus de la semaine** générés par Gemini (profils, allergies, budget, absences,
  temps disponible, historique) ; changement d'un plat en un clic ; **repas prévu
  mais pas cuisiné** : reporter ou annuler (les produits frais passent au placard).
- **Liste de courses** additionnée et arrondie au conditionnement réel, rangée par
  rayon, articles hors alimentaire et récurrents, export PDF / texte / CSV,
  consultable **hors ligne** (PWA).
- **Budget** : budget de la semaine, budget conseillé, jauge et graphiques.
- **Placard et DLC**, avec **saisie rapide à la voix** (« les yaourts périment le 5,
  le poulet avant mardi »).
- **Assistant vocal** partout, **mémoire du foyer** et historique, **PDF** (recette,
  semaine, livre de recettes) générés dans le navigateur.

## Stack

| Partie | Technologies |
|---|---|
| Front-end | React 19, Vite 7, TypeScript, Tailwind CSS 4, TanStack Query 5, React Router 7, motion, Recharts, @react-pdf/renderer, PWA (vite-plugin-pwa) |
| Back-end | Node.js 22, Fastify 5, TypeScript (bundle esbuild), PostgreSQL (`pg`), zod |
| IA | Gemini (texte, audio, image) — modèle réglable (`GEMINI_MODEL`) ; sans clé, repli heuristique |
| Production | VPS Rocky Linux (partagé avec Argeneo), nginx + Let's Encrypt, systemd, PostgreSQL local, sans Docker |

```
shared/      contrat de types partagé front/back
backend/     API Fastify (src/), migrations SQL (migrations/), CLI d'exploitation (src/cli.ts)
frontend/    application React (src/)
deploy/      provisioning du VPS, nginx, systemd, sauvegardes, deploy.sh
scripts/     outils de développement (piles isolées, captures d'écran)
```

---

## Démarrage local

### Prérequis

- **Node.js 22** (20 minimum) et npm ;
- **PostgreSQL 16** avec les extensions `pg_trgm` et `unaccent` (paquet *contrib*),
  joignable sur `localhost:5432`.

### Installation

```bash
# Base de développement
createdb -h localhost -U postgres kourses

# Back-end
cd backend
cp .env.example .env          # ajuster DATABASE_URL, GEMINI_API_KEY (facultative)…
npm ci
npm run dev                   # API sur http://127.0.0.1:8081 (migrations appliquées au démarrage)

# Front-end (autre terminal)
cd frontend
npm ci
npm run dev                   # http://localhost:5173 (le proxy Vite renvoie /api vers 8081)
```

Au premier lancement, l'écran d'accueil propose de **créer le foyer** (premier compte
= propriétaire). Les comptes suivants rejoignent le foyer avec son code d'invitation.

### Pile isolée et captures d'écran

Pour travailler à plusieurs sans conflit de ports ni de base :

```bash
scripts/dev-stack.sh demo 8150 5250        # base kourses_dev_demo, API :8150, web :5250
node scripts/shot.mjs --base http://127.0.0.1:5250 --path /recettes --out /tmp/recettes.png --mobile
scripts/dev-stack.sh demo 8150 5250 stop
```

`shot.mjs` crée ou connecte automatiquement un compte de démonstration.

---

## Tests

```bash
cd backend
npx tsc --noEmit                  # typecheck
npx vitest run                    # tests (une base PostgreSQL neuve par fichier)
npx vitest run src/modules/catalog

cd ../frontend
npm run build                     # typecheck + build de production
```

Les tests d'intégration utilisent `TEST_DATABASE_ADMIN_URL`
(défaut : `postgres://postgres@localhost:5432/postgres`) ; Gemini et Open Food Facts
y sont simulés.

Scripts de déploiement (aussi exécutés par la CI) :

```bash
bash deploy/tests/nginx-render-test.sh          # rendu du vhost + nginx -t avec la conf d'Argeneo
bash deploy/tests/nginx-render-test.sh --live   # + nginx réellement lancé, requêtes curl
PGHOST=localhost PGUSER=postgres bash deploy/tests/backup-restore-test.sh   # sauvegarde restaurable
```

La CI GitHub (`.github/workflows/ci.yml`) exécute à chaque push et pull request :
typecheck, tests (service PostgreSQL 16) et build du back-end, test « sauvegarde
restaurable », build du front-end, `shellcheck` et validation nginx des scripts de
déploiement.

---

## Déploiement en production

Kourses est servi sur **https://courses.argeneo.fr**, sur le même VPS qu'Argeneo,
**sans jamais toucher à Argeneo** : fichiers séparés, base séparée, aucun
redémarrage de PostgreSQL, pare-feu seulement vérifié, nginx rechargé uniquement
après un `nginx -t` réussi (la configuration précédente est restaurée sinon).

```
Internet ──HTTPS──> nginx ─┬─ argeneo.fr          → Argeneo (inchangé)
                           └─ courses.argeneo.fr  → /opt/kourses/frontend (fichiers statiques)
                                 └─ /api          → 127.0.0.1:8081  kourses-backend (systemd, Node.js)
                                                        └─ PostgreSQL local : base et rôle « kourses »
```

| Élément | Emplacement |
|---|---|
| Code (lecture seule, root) | `/opt/kourses/backend`, `/opt/kourses/frontend` (+ `*.prev` = release précédente) |
| Secrets et réglages | `/etc/kourses/kourses.env` (0600, généré au premier déploiement) |
| Photos des recettes | `/var/lib/kourses/media` |
| Sauvegardes | `/var/backups/kourses` |
| Service | `kourses-backend.service` (utilisateur système `kourses`, 450 Mo max) |
| Sauvegarde quotidienne | `kourses-backup.timer` (04:15, décalée de celle d'Argeneo) |
| vhost nginx | `/etc/nginx/conf.d/courses.argeneo.fr.conf` (généré depuis `deploy/nginx/`) |
| Outils | `kourses-cli`, `kourses-backup`, `kourses-restore` (dans `/usr/local/bin`) |

### Hébergement du code et déclenchement

Le code de production est hébergé dans la **branche orpheline `kourses` du dépôt
`alexkhanspace/argeneo`** (dont `main` est **Argeneo**, qui fournit le secret
`VPS_SSH_KEY_B64`). Conséquences :

- **mettre en production = pousser sur la branche `kourses`** de ce dépôt (depuis un
  clone local dont le remote s'appelle `argeneo` : `git push argeneo main:kourses`).
  **Jamais sur `main`** : c'est la branche d'Argeneo (historique différent ; un push
  forcé écraserait Argeneo) ;
- dans l'onglet *Actions*, les exécutions de Kourses apparaissent sous le workflow
  **« Build & Deploy »** (nom du `deploy.yml` d'Argeneo, même chemin de fichier) : il
  n'y a pas de workflow « Déploiement » dans la liste ;
- **déploiement manuel** : *Actions › Build & Deploy › Run workflow* en choisissant
  **explicitement la branche `kourses`**. **Attention** : avec la branche proposée par
  défaut (`main`), c'est **Argeneo** qui est redéployé en production.

La mention « push sur `main` » de `deploy.yml` ne vaut que pour un futur dépôt dédié
à Kourses.

### Fonctionnement

1. **GitHub Actions** (`.github/workflows/deploy.yml`, à chaque push sur la branche
   `kourses` ou à la demande, voir ci-dessus) lance la CI, construit le back-end et le
   front-end, puis appelle `deploy/deploy.sh`.
2. **`deploy/deploy.sh`** prépare un paquet (bundle, migrations, `node_modules` de
   production, version `1.0.0+<commit>`), l'envoie par `rsync` dans
   `/opt/kourses/.incoming` et lance `activate.sh` sur le serveur. Les secrets sont
   transmis par l'entrée standard de SSH, jamais affichés.
3. **`deploy/activate.sh`** exécute `provision.sh`, bascule la release
   (l'ancienne devient `*.prev`), redémarre le service et vérifie
   `/api/health` (version attendue). **En cas d'échec : journal affiché, retour
   automatique à la release précédente**, déploiement en erreur. Les journaux
   GitHub Actions étant publics, seul un extrait expurgé est affiché (messages depuis
   le redémarrage, sans les lignes de requêtes, IP, URL de médias ni codes
   d'invitation) ; le journal complet est copié sur le serveur dans
   `/var/log/kourses-deploy-<date>.log` (root, 0600).
4. **`deploy/provision.sh`** (idempotent, rejoué à chaque fois) : Node.js ≥ 20,
   utilisateur `kourses`, dossiers, fichier d'environnement (secrets générés une seule
   fois, clés manquantes ajoutées, clé Gemini mise à jour si fournie), **accès à Gemini
   par Vertex AI** (ci-dessous), rôle et base PostgreSQL + extensions, SELinux, unités
   systemd, outils, swap de 2 Go si aucun, vhost nginx et certificat Let's Encrypt.

### Gemini en production : Vertex AI

Sans clé `GEMINI_API_KEY`, `provision.sh` fait appeler Gemini **par Vertex AI**
(Google Cloud) avec le **compte de service d'Argeneo** : le fichier désigné par
`ARGENEO_GEMINI_SA_PATH` (dans `/etc/argeneo/argeneo.env` ou l'unité
`argeneo-backend`) est **copié** dans `/etc/kourses/gemini-sa.json` (root:kourses,
0640) ; rien n'est modifié côté Argeneo. Il renseigne `GEMINI_VERTEX_SA_PATH`,
`GEMINI_VERTEX_PROJECT` (projet d'Argeneo), `GEMINI_VERTEX_LOCATION` (`global`) et
`GEMINI_FALLBACK_MODEL` dans `/etc/kourses/kourses.env`. C'est le mode actuel de
production. `KOURSES_NO_VERTEX=1` désactive cette réutilisation.

> **Une clé `GEMINI_API_KEY` est prioritaire sur Vertex AI.** Créer le secret GitHub
> `GEMINI_API_KEY` fait donc quitter Vertex AI au déploiement suivant (la clé est
> écrite dans `kourses.env` à chaque déploiement). Pour revenir à Vertex AI :
> supprimer le secret **et** la ligne `GEMINI_API_KEY=` de `/etc/kourses/kourses.env`,
> puis `sudo systemctl restart kourses-backend`.

### Secrets GitHub à créer

*Settings › Secrets and variables › Actions › New repository secret* :

| Secret | Obligatoire | Contenu |
|---|---|---|
| `VPS_SSH_KEY_B64` | oui | Clé privée SSH de `rocky@argeneo.fr` (la même que pour Argeneo), en base64 sur une ligne : `base64 -w0 < ~/.ssh/id_ed25519` (Linux) ou `base64 -i ~/.ssh/id_ed25519 \| tr -d '\n'` (macOS) |
| `GEMINI_API_KEY` | non | **À ne pas créer en production actuelle** : Gemini y passe par Vertex AI (compte de service d'Argeneo, voir plus haut). Si elle est fournie, cette clé API Gemini (Google AI Studio) **remplace** Vertex AI. Sans clé ni compte de service, l'IA est désactivée et l'application fonctionne en mode heuristique |
| `CERTBOT_EMAIL` | non | E-mail du compte Let's Encrypt (sinon le compte existant d'Argeneo est réutilisé) |
| `VPS_KNOWN_HOSTS` | non | Empreinte du serveur (`ssh-keyscan -t ed25519 argeneo.fr`) ; sinon acceptée au premier contact |

### Premier déploiement

1. Vérifier le DNS : `dig +short courses.argeneo.fr` doit renvoyer la même IP que
   `dig +short argeneo.fr` (sinon le certificat n'est pas demandé et le site reste en HTTP).
2. Créer les secrets ci-dessus.
3. Pousser sur la branche **`kourses`** du dépôt `alexkhanspace/argeneo`
   (`git push argeneo main:kourses`, **jamais sur `main`**), ou *Actions › Build &
   Deploy › Run workflow* avec la branche **`kourses`** sélectionnée (la branche
   `main` proposée par défaut redéploie Argeneo).
   Depuis un poste (Linux ou macOS, accès SSH à `rocky@argeneo.fr`) :
   ```bash
   ./deploy/deploy.sh                       # build + envoi + activation
   DRY_RUN=1 ./deploy/deploy.sh             # simulation : affiche les commandes distantes
   SKIP_BUILD=1 ./deploy/deploy.sh          # réutilise les builds existants
   KOURSES_HOST=rocky@1.2.3.4 ./deploy/deploy.sh
   ```
4. **Créer tout de suite le compte du foyer** sur https://courses.argeneo.fr : tant
   qu'aucun compte n'existe, la création du foyer est ouverte à qui atteint le site.

Le premier déploiement crée aussi un **swap de 2 Go** si le VPS n'en a pas (et s'il
reste au moins 6 Go libres) : cela protège Argeneo comme Kourses contre l'OOM-killer.
Pour l'éviter : `KOURSES_NO_SWAP=1` (variable transmise par `deploy.sh`).

### Vérifications

```bash
ssh rocky@argeneo.fr
systemctl status kourses-backend                 # actif, mémoire utilisée
curl -fsS http://127.0.0.1:8081/api/health       # {"ok":true,"version":"1.0.0+…"}
curl -fsS https://courses.argeneo.fr/api/health
journalctl -u kourses-backend -f                 # journal en direct
sudo nginx -t
sudo certbot certificates                        # certificat courses.argeneo.fr et échéance
systemctl list-timers kourses-backup.timer certbot-renew.timer
```

### Mettre à jour, revenir en arrière

Une mise à jour = un push sur la branche **`kourses`** du dépôt `alexkhanspace/argeneo`
(`git push argeneo main:kourses`, jamais sur `main`, qui est Argeneo) ; les migrations
SQL s'appliquent au démarrage.
Retour manuel à la release précédente (et retour en avant en relançant la commande) :

```bash
ssh rocky@argeneo.fr 'sudo bash /opt/kourses/.incoming/deploy/activate.sh --rollback'
```

> Un retour en arrière du code ne défait pas une migration déjà appliquée : pour
> revenir sur des données, restaurer une sauvegarde (ci-dessous).

### Réglages de production

`/etc/kourses/kourses.env` (modèle commenté : [`deploy/etc/kourses.env.example`](deploy/etc/kourses.env.example)) :
`DATABASE_URL`, `KOURSES_DB_PASSWORD`, `KOURSES_JWT_SECRET`, `KOURSES_COOKIE_SECURE=true`,
`KOURSES_MEDIA_DIR`, `KOURSES_PUBLIC_URL`, `GEMINI_VERTEX_SA_PATH`,
`GEMINI_VERTEX_PROJECT`, `GEMINI_VERTEX_LOCATION` (Vertex AI, mode actuel),
`GEMINI_API_KEY` (prioritaire sur Vertex AI si renseignée), `GEMINI_MODEL`
(`gemini-3.5-flash`), `GEMINI_FALLBACK_MODEL`, `GEMINI_IMAGE_MODEL`
(`gemini-2.5-flash-image`), `LOG_LEVEL`, `TZ`.
Après une modification : `sudo systemctl restart kourses-backend`.

---

## Import du catalogue Leclerc

> Les fichiers CSV Leclerc ne sont **jamais commités** (données internes et
> volumineuses : `*.csv` est ignoré par git, hors fixtures de test).

- **Depuis l'application** : *Réglages › Catalogue Leclerc*, choisir la source
  (drive ou magasin) et envoyer le fichier (80 Mo maximum). L'import se poursuit en
  tâche de fond.
- **Sur le serveur**, pour les gros fichiers (export magasin) :
  ```bash
  scp belfort_drive_d01.csv rocky@argeneo.fr:
  ssh rocky@argeneo.fr
  sudo kourses-cli import-catalog drive ~/belfort_drive_d01.csv
  sudo kourses-cli import-catalog magasin ~/belfort_magasin.csv
  rm ~/belfort_*.csv
  ```
  `kourses-cli` charge `/etc/kourses/kourses.env` et exécute la CLI en tant
  qu'utilisateur `kourses` ; le fichier est copié dans un dossier temporaire privé.
  `sudo kourses-cli` seul liste les commandes (`migrate`, `import-catalog`…).

---

## Sauvegardes et restauration

Chaque nuit (04:15), `kourses-backup` écrit dans `/var/backups/kourses` :

- `kourses-db-AAAAMMJJ-HHMMSS.dump` : base complète (`pg_dump -Fc`, vérifiée) ;
- `kourses-media-AAAAMMJJ-HHMMSS.tar.gz` : photos des recettes (simple lien physique
  si rien n'a changé depuis la veille).

Rétention : 14 jours. La sauvegarde refuse de démarrer si l'espace disque manque
(le disque est partagé avec Argeneo). **Copie hors site** : à configurer à la fin de
`deploy/backup/kourses-backup.sh` (rclone vers un stockage objet ou rsync vers une
autre machine) — ne pas dépendre uniquement du VPS.

```bash
sudo systemctl start kourses-backup.service      # sauvegarde immédiate
journalctl -u kourses-backup -n 20
sudo kourses-restore --list
sudo kourses-restore --db /var/backups/kourses/kourses-db-20270105-041512.dump \
                     --media /var/backups/kourses/kourses-media-20270105-041512.tar.gz --yes
```

`kourses-restore` arrête le backend, fait une sauvegarde de sécurité, **conserve** la
base actuelle sous `kourses_avant_restauration_<date>` et les photos sous
`media.avant-restauration-<date>`, restaure en une transaction (retour à l'état
initial en cas d'erreur), puis redémarre et vérifie l'application. Une fois le
résultat vérifié : `sudo -u postgres dropdb kourses_avant_restauration_<date>`.

---

## Dépannage

| Symptôme | Où regarder |
|---|---|
| Déploiement en échec | Sortie de l'étape « Envoi et activation » (exécution « Build & Deploy » de la branche `kourses`) : extrait expurgé du journal et retour automatique à la release précédente ; journal complet sur le serveur : `sudo ls -t /var/log/kourses-deploy-*.log` |
| Le backend ne démarre pas | `journalctl -u kourses-backend -n 100`, `systemctl status kourses-backend` |
| Erreur de base de données | `pg_hba.conf` doit autoriser `host … 127.0.0.1/32 scram-sha-256` ; `provision.sh` ne le modifie jamais |
| Page blanche, 403, 502 | `sudo nginx -t`, `sudo tail -f /var/log/nginx/kourses.error.log`, `sudo ausearch -m avc -ts recent` (SELinux), `sudo restorecon -Rv /opt/kourses/frontend` |
| « Le serveur Kourses ne répond pas » | backend arrêté ou en redémarrage : `systemctl restart kourses-backend` |
| Pas de HTTPS / connexion impossible | `sudo certbot certificates`, `/var/log/letsencrypt/letsencrypt.log`, DNS de `courses.argeneo.fr` ; relancer `provision.sh` (ci-dessous). Les cookies de session sont « Secure » : HTTPS est indispensable |
| Renouvellement du certificat | `sudo certbot renew --dry-run` (timer `certbot-renew.timer`) |
| IA indisponible | *Réglages › Assistant IA › Tester la connexion* (`POST /api/ai/check`) ; `journalctl -u kourses-backend \| grep -i vertex` (« mode Vertex AI » attendu au démarrage) ; `/etc/kourses/gemini-sa.json` présent et `GEMINI_VERTEX_*` renseignées dans `/etc/kourses/kourses.env` (sinon relancer `provision.sh`), puis `sudo systemctl restart kourses-backend`. Ne pas créer `GEMINI_API_KEY` pour « réparer » : elle remplacerait Vertex AI |

Relancer le provisioning à la main (idempotent) :

```bash
ssh rocky@argeneo.fr 'sudo bash /opt/kourses/.incoming/deploy/provision.sh'
```

## Ressources mémoire

Le VPS (2 vCPU, 3,5 Go) héberge Argeneo (JVM), PostgreSQL et Kourses. Kourses est
volontairement sobre : `MemoryMax=450M` pour le service et tas V8 limité à 320 Mo.
Le **swap de 2 Go** créé au premier déploiement (s'il n'en existait aucun) absorbe
les pics, par exemple pendant un import du fichier magasin.

```bash
free -h
swapon --show
systemctl status kourses-backend | grep -i memory
```
