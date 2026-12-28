# Kourses — architecture et conventions

Application familiale : menus de la semaine (Gemini), liste de courses chiffrée avec
les prix Leclerc, budget, placard/DLC, mémoire du foyer. Cahier des charges :
`CDC_Kourses.md`. Contrat d'API : `API.md` + `shared/api-types.ts`.

## Arborescence

```
shared/api-types.ts        Contrat de types (import type uniquement) — source de vérité
backend/                   Node 22 + Fastify 5 + TypeScript + PostgreSQL (pg)
  migrations/NNN_*.sql     Migrations (001 = schéma complet). Ne jamais modifier une migration livrée.
  src/server.ts            Démarrage (migrations + Gemini + écoute 127.0.0.1:8081)
  src/app.ts               buildApp() : plugins, erreurs, /api/health, /api/media/*
  src/modules/index.ts     Montage de tous les modules sous /api (scope authentifié)
  src/modules/<m>/routes.ts  export async function <m>Routes(app) — chemins relatifs à /api
  src/modules/<m>/service.ts Logique métier réutilisable par d'autres modules
  src/domain/              Logique pure partagée (units.ts, reference.ts…)
  src/services/gemini/     Client Gemini (contrat dans index.ts)
  src/lib/                 errors, validate (zod), dates, events, media, multipart, password
  src/test/helpers.ts      createTestContext() (base PostgreSQL neuve par fichier de test), seedProducts()
frontend/                  React 19 + Vite 7 + Tailwind 4 + TanStack Query 5 + React Router 7
  src/App.tsx              Routes (pages chargées en lazy)
  src/api/client.ts        api.get/post/put/patch/del/upload — TOUJOURS l'utiliser
  src/api/queryKeys.ts     Clés de requêtes partagées (qk.*) — invalidations croisées
  src/api/queries/<m>.ts   Hooks TanStack Query d'un module
  src/components/ui/       Design system (agent design-system)
  src/components/layout/   AppShell (navigation), PageLoader…
  src/components/<m>/      Composants partagés d'un module (voir « Composants transverses »)
  src/features/<m>/        Composants internes d'un module
  src/pages/*.tsx          Une page par route (export default)
deploy/                    Provisioning VPS, systemd, nginx, sauvegardes, deploy.sh
```

## Conventions backend

- **Toujours** filtrer par `req.auth.householdId` (isolation entre foyers). Une ressource
  d'un autre foyer = 404.
- Valider les entrées avec zod : `const body = parse(Schema, req.body)` (`lib/validate.ts`).
  Les query strings arrivent en chaînes : utiliser `z.coerce`, `zQueryBool`, `zCsvList`.
- Erreurs : lever `HttpError` via `badRequest/notFound/forbidden/conflict/geminiUnavailable`
  (`lib/errors.ts`), messages **en français**.
- SQL paramétré uniquement (`$1…`), via `app.db.many/one/maybeOne/exec/tx`. Les colonnes
  `date` reviennent en `'YYYY-MM-DD'`, `timestamptz` en ISO, `numeric` en number.
- Mapping snake_case (SQL) -> camelCase (DTO) dans des fonctions `mapXxx(row)` du service.
- Montants en centimes (`int`). Dates de jour en `IsoDate`, « aujourd'hui » = `todayParis()`.
- Journaliser les actions métier : `logEvent(db, { householdId, userId, type, payload })`.
- Prix d'un produit : offre de la source préférée du foyer (`households.price_source`),
  repli sur l'autre source ; seulement les offres `available`.
- Quantités/unités : **uniquement** via `domain/units.ts` (toBase, costOfQuantity, packagesFor…).
- Gemini : `getGemini()` ; si `!configured` ou erreur, **repli heuristique** quand c'est
  possible (planning, correspondances) sinon 503 `gemini_unavailable` avec message clair.
  Jamais de nom de famille, e-mail ou id de compte dans un prompt.
- Tests : vitest, un fichier `*.test.ts` à côté du code. Tests d'intégration via
  `createTestContext()` (`FakeGemini` pour simuler l'IA). Lancer : `cd backend && npx vitest run src/modules/<m>`.
- Typecheck : `cd backend && npx tsc --noEmit`. Build : `node build.mjs`.

## Conventions frontend

- Langue de l'interface : **français**. Montants : `formatEuros(cents)` (`lib/format.ts`).
- Données serveur : TanStack Query avec les clés `qk.*`. Après une mutation, invalider les
  clés concernées (y compris d'autres modules : ex. cocher un repas cuisiné -> `qk.week`, `qk.stats`).
- Erreurs : `toast.error(errorMessage(err))` (sonner). Succès discrets : `toast.success`.
- Mobile d'abord (375 px), puis tablette/desktop. Cibles tactiles ≥ 44 px. Pas de scroll horizontal.
- Utiliser les composants de `components/ui` (pas de styles ad hoc dupliqués). Icônes : lucide-react.
- Animations : `motion/react`, sobres (≤ 250 ms), respecter `prefers-reduced-motion`.
- Images : toujours un repli visuel (emoji + dégradé) quand il n'y a pas de photo.
- Accessibilité : libellés sur les boutons-icônes (`aria-label`), contrastes AA, focus visible.

## Composants transverses (contrats de props dans les fichiers stub)

| Composant | Fichier | Propriétaire |
|---|---|---|
| `AppShell`, `PageLoader` | components/layout/ | design-system |
| `ProductPicker`, `ProductThumb`, `CatalogImportCard` | components/catalog/ | catalog |
| `RecipeCard`, `RecipeImage`, `RecipePickerDialog` | components/recipes/ | recipes |
| `PersonAvatar`, `PersonAvatarStack` | components/persons/ | foyer |
| `MicRecorder`, `DictationDialog` (+ `lib/audio/*`) | components/voice/ | gemini |
| `AiStatusCard` | components/ai/ | gemini |
| `VoiceAssistant` (micro global) | components/voice/ | voice (vague 2) |
| `RecipePdfButton`, `WeekPdfButton`, `ShoppingListPdfButton`, `RecipeBookPdfButton` | components/pdf/PdfButtons.tsx | pdf (vague 2) |

Ne pas changer la signature d'un composant transverse sans mettre à jour ses appelants.

## Propriété des fichiers (travail en parallèle)

Chaque agent ne modifie **que** ses fichiers. Fichiers communs (`shared/api-types.ts`,
`API.md`, `ARCHITECTURE.md`, `App.tsx`, `modules/index.ts`, `api/client.ts`, `api/queryKeys.ts`,
`domain/units.ts`, `domain/reference.ts`, `lib/*`, `test/helpers.ts`, `001_init.sql`) : ne pas
modifier ; si un ajout est indispensable, le signaler dans le rapport final (l'intégrateur s'en charge).
Exception : **ajouter** un champ optionnel à un type de `shared/api-types.ts` pour son propre module
est permis s'il est rétrocompatible.

| Agent | Backend | Frontend |
|---|---|---|
| design-system | — | components/ui/*, components/layout/*, styles/*, lib/format.ts, lib/visual.ts, pages/DesignPage, pages/NotFoundPage, public/icons/*, vite.config.ts (PWA) |
| deploy | — | deploy/*, .github/workflows/*, README.md (section déploiement) |
| gemini | services/gemini/* (sauf contrat index.ts : ajouts seulement), modules/ai/* | components/voice/MicRecorder, DictationDialog, lib/audio/*, components/ai/*, api/queries/ai.ts |
| catalog | modules/catalog/*, domain/packsize.ts, domain/rayons.ts, migrations/010_* , cli.ts (commande import-catalog) | components/catalog/*, features/catalog/*, pages/CatalogPage, ProductPage, api/queries/catalog.ts |
| foyer | modules/household/* (routes + service), modules/persons/*, domain/needs.ts, domain/budget.ts | pages/LoginPage, OnboardingPage, HouseholdPage, SettingsPage, components/persons/*, features/foyer/*, api/queries/household.ts |
| recipes | modules/recipes/*, migrations/020_* | pages/Recipe*, components/recipes/*, features/recipes/*, api/queries/recipes.ts |
| weeks (v2) | modules/weeks/*, migrations/030_* | pages/WeekPage, features/weeks/*, api/queries/weeks.ts |
| shopping (v2) | modules/shopping/*, migrations/040_* | pages/ShoppingPage, features/shopping/*, api/queries/shopping.ts |
| pantry (v2) | modules/pantry/*, migrations/050_* | pages/PantryPage, features/pantry/*, api/queries/pantry.ts |
| memory (v2) | modules/memory/*, migrations/060_* | pages/MemoryPage, HistoryPage, features/memory/*, api/queries/memory.ts |
| voice (v2) | modules/voice/* | components/voice/VoiceAssistant + features/voice/*, api/queries/voice.ts |
| pdf + accueil (v2) | — | components/pdf/*, pdf/*, pages/DashboardPage, features/dashboard/* |
