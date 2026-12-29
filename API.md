# Kourses — contrat REST

Types : `shared/api-types.ts`. Préfixe `/api`. JSON camelCase. Montants en centimes.
Authentification par cookie httpOnly `kourses_session` (JWT). Toutes les routes
exigent une session sauf mention **public**. Les données sont **toujours** filtrées
sur le foyer de l'utilisateur connecté.

Erreurs : `{ error: { code, message } }` — `400 validation`, `401 unauthorized`,
`403 forbidden`, `404 not_found`, `409 conflict`, `413 too_large`,
`503 gemini_unavailable` (IA non configurée ou en échec : le front affiche le message
et propose le mode manuel).

## Auth & foyer — module `auth`, `household`, `persons`, `reference`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/health` **public** | → `{ ok: true, version }` |
| GET | `/api/auth/status` **public** | → `AuthStatus` |
| POST | `/api/auth/register` **public** | `RegisterRequest` → `MeResponse` (+ cookie) — voir « Inscription » |
| GET | `/api/auth/invitation/:code` **public** | → `InvitationCheckResponse` (30 appels/min/IP) |
| POST | `/api/auth/login` **public** | `LoginRequest` → `MeResponse` (+ cookie) |
| POST | `/api/auth/logout` | → `204` |
| GET | `/api/auth/me` | → `MeResponse` |
| GET | `/api/reference` | → `ReferenceData` |
| GET | `/api/household` | → `HouseholdDto` |
| PATCH | `/api/household` | `UpdateHouseholdRequest` → `HouseholdDto` |
| POST | `/api/household/invite/regenerate` (owner) | → `{ inviteCode }` |
| GET | `/api/invites` (admin) | → `HouseholdInviteDto[]` (toutes les invitations, plus récentes d'abord, 200 max) |
| POST | `/api/invites` (admin) | `CreateHouseholdInviteRequest` → `HouseholdInviteDto` (`201`) |
| DELETE | `/api/invites/:id` (admin) | → `HouseholdInviteDto` (révoquée ; `409` si déjà utilisée, idempotent si déjà révoquée) |
| GET | `/api/household/budget-advice` | → `BudgetAdvice` |
| GET | `/api/persons` | → `PersonDto[]` (actives et inactives, tri `sortOrder`) |
| POST | `/api/persons` | `PersonInput` → `PersonDto` |
| PATCH | `/api/persons/:id` | `Partial<PersonInput>` → `PersonDto` |
| DELETE | `/api/persons/:id` | → `204` |

### Inscription, administrateur et invitations (`auth`, `invites`)

- **Administrateur de la plateforme** (`users.is_admin`, `UserDto.isAdmin`, renvoyé par `/auth/me`, `/auth/login`,
  `/auth/register`) : le tout premier compte créé (base vide) ; sur une base existante, la migration 070 promeut le
  propriétaire du foyer le plus ancien. Indépendant du rôle `owner`/`member` dans son foyer. Lui seul émet les
  invitations à créer un foyer et importe le catalogue Leclerc (global). Backend : `app.requireAdmin`,
  `req.auth.isAdmin` ; refus → `403 forbidden` « Action réservée à l'administrateur de Kourses. ».
- **`POST /api/auth/register`** (10 appels/min/IP) — trois cas :
  1. aucun compte : `householdName` obligatoire → nouveau foyer, compte `owner` **admin** ;
  2. `inviteCode` (code du foyer, 8 caractères) → rejoint ce foyer en `member` (comportement inchangé ;
     sans code → `403`, code faux → `403`) ;
  3. `householdInviteCode` (invitation de l'admin, 10 caractères, casse et séparateurs ignorés) +
     `householdName` obligatoire (`400` sinon) → **nouveau foyer séparé**, compte `owner` non admin. L'invitation
     est verrouillée (`FOR UPDATE`) et marquée utilisée (`used_at`, `used_by`, `household_id`) dans la même
     transaction : une seule inscription aboutit. Refus `403` avec un code stable : `invite_unknown`,
     `invite_expired`, `invite_used`, `invite_revoked` (message français affichable).
  `inviteCode` et `householdInviteCode` ensemble → `400`. Le mot de passe (≥ 8), l'e-mail (unique, `409`) et
  `displayName` (1–60) sont validés dans tous les cas. `GET /api/auth/status` est inchangé.
- **`GET /api/auth/invitation/:code`** (public) : `{ valid, inviterName, inviteeName, reason? }` — `inviterName` =
  prénom de l'admin qui invite, `inviteeName` = prénom saisi pour le proche ; code inconnu → `valid: false`,
  noms `null`, `reason: 'unknown'` ; sinon `reason` = `expired` | `used` | `revoked`. Rien d'autre n'est révélé.
- **`POST /api/invites`** (admin) : `inviteeName` (≤ 60), `inviteeEmail` (adresse valide, ≤ 200), `note` (≤ 300) —
  facultatifs, chaîne vide = `null` ; `expiresInDays` entier 1–90 (défaut 30) ; clé inconnue → `400`.
  `HouseholdInviteDto` : `code` (10 caractères sans 0/O/1/I), `url` = `KOURSES_PUBLIC_URL` +
  `/bienvenue?invitation=CODE`, `status` calculé (`used` si utilisée, sinon `revoked`, sinon `expired` si
  `expiresAt` est passé, sinon `pending`), `householdName` = nom du foyer créé (si utilisée).
- Journal : `invite_created` (foyer de l'admin, `userId` = admin) et `invite_used` (foyer de l'admin, `userId` `null`,
  le nouveau compte appartenant à un autre foyer).

### Foyer (`household`)

- `GET /api/household` : `inviteCode` n'est renseigné que pour le rôle `owner` (sinon `null`) ;
  `mealSlots` est toujours trié (petit-déjeuner, midi, soir).
- `PATCH /api/household` (owner **et** membres) : tous les champs sont facultatifs, un corps vide ne
  change rien ; les clés inconnues de premier niveau sont ignorées.
  - `name` : 1 à 80 caractères (espaces de bord retirés).
  - `weeklyBudgetCents` : entier de 0 à 1 000 000 (10 000 €), `null` = pas de budget.
  - `priceSource` : `drive` | `magasin`.
  - `mealSlots` : au moins un créneau ; doublons retirés, ordre normalisé.
  - `settings` : **fusionné** avec les réglages existants ; une clé à `null` (ou des consignes vides)
    supprime le réglage (retour au défaut) ; une clé inconnue → `400`. Bornes :
    `weekdayMaxMinutes` et `weekendMaxMinutes` entiers 5–600, `newRecipesPerWeek` 0–7,
    `shoppingDay` 1–7 (1 = lundi), `plannedLeftovers`, `autoRecipeImages` et `economyMode` (mode économies par défaut du menu) booléens,
    `budgetLevel` `economique` | `equilibre` | `confort`, `plannerInstructions` ≤ 1000 caractères.
  - `settings.quality` (`QualityPreferences`, qualité des produits choisis) : objet **strict** (clé inconnue →
    `400` « réglage de qualité inconnu (…) »), **fusionné** avec les préférences existantes (une clé à `null` la
    supprime, `quality: null` revient aux valeurs par défaut) ; la priorité est toujours renseignée après fusion.
    `priority` `prix` | `equilibre` (défaut) | `qualite` ; `bio` `jamais` | `fruits_legumes` | `quand_possible` |
    `toujours` (absent : pas de préférence) ; `avoidPremierPrix`, `preferLabelRouge` (viandes et volailles),
    `preferMdd` booléens. Un changement effectif **oublie les liens ingrédient → produit automatiques** (`auto`,
    `gemini`, non confirmés) du foyer : ils sont recherchés à nouveau selon les nouvelles préférences ; les liens
    confirmés restent. Effet : voir « Qualité des produits » (catalogue) et « Produit acheté » (courses).
- `POST /api/household/invite/regenerate` : owner uniquement (`403` sinon) ; l'ancien code
  d'invitation cesse aussitôt de fonctionner.
- `GET /api/household/budget-advice` (`BudgetAdvice`) — **repère indicatif** :
  - pour chaque personne **active** : coût d'une portion adulte de repas fait maison selon le niveau
    (déjeuner/dîner : économique 1,80 €, équilibré 2,60 €, confort 3,80 € ; petit-déjeuner :
    0,90 € / 1,20 € / 1,80 €) × `portionFactor` × créneaux planifiés × 7, + 10 % (goûters, condiments,
    produits de base), arrondi à l'euro ; le total (`levels.*`, `recommendedCents`) est la somme
    du détail `perPerson` ;
  - `recommendedLevel` = `settings.budgetLevel` (défaut `equilibre`) ;
  - `historyAvgCents` : moyenne hebdomadaire des 8 dernières semaines renseignées (fenêtre : les
    7 semaines précédentes, la semaine en cours et la suivante) — dépenses réelles (`expenses`,
    rattachées à leur semaine de menu si `week_id`, sinon à la semaine du ticket), à défaut somme des
    `meals.estimated_cost_cents` par semaine (hors repas reportés), sinon `null` ;
    `historySource` (`expenses` | `estimated` | `null`) et `historyWeeks` précisent l'origine ;
  - `method` : paramètres du niveau retenu (`mealsPerWeek` par personne, coûts de portion, `extrasPercent`) ;
  - `explanation` : méthode et comparaison à l'historique, en français.
  - Calcul pur réutilisable : `computeBudgetAdvice()` (`domain/budget.ts`) ; avec les données du
    foyer : `getBudgetAdvice(db, householdId)` (`modules/household/service.ts`).

### Personnes (`persons`)

- Nombre de personnes libre. `isActive: false` retire la personne du planning et du budget conseillé
  en gardant son historique ; `DELETE` est définitif (ses absences et faits de mémoire sont supprimés,
  ses avis sont conservés sans personne). Personne d'un autre foyer → `404` ; `:id` non UUID → `400`.
- `POST` → `200` avec le `PersonDto` créé. Seul `name` est obligatoire ; défauts : `activityLevel`
  `moderate`, `goal` `maintain`, listes vides, `isActive` true, `sortOrder` = dernier + 1.
- Validation stricte (clé inconnue → `400`) : `name` 1–60 caractères ; `avatar` ≤ 32 ; `color`
  `#RGB`/`#RRGGBB` ; `birthYear` entier entre (année en cours − 120) et l'année en cours ;
  `sex` `f` | `m` | `x` ; `weightKg` 2–300 (arrondi à 0,1) ; `heightCm` 40–250 (arrondi) ;
  `allergens` ⊂ 14 allergènes UE, `diets` ⊂ régimes du référentiel (doublons retirés) ;
  `likes`/`dislikes` ≤ 30 entrées de ≤ 60 caractères (nettoyées, doublons retirés sans tenir compte
  de la casse) ; `sportNotes` ≤ 500 ; `notes` ≤ 1000 (texte vide → `null`) ; `sortOrder` 0–10 000.
  En `PATCH`, `null` remet à zéro un champ facultatif.
- Besoins calculés (`domain/needs.ts`, `computePersonNeeds()`) :
  - adultes (≥ 18 ans) : Mifflin-St Jeor (H : 10 P + 6,25 T − 5 A + 5 ; F : … − 161 ; `x`/inconnu :
    moyenne) × facteur d'activité, puis objectif (perte −15 %, prise +10 %), borné 1200–5000 kcal ;
    sans poids ou taille : repères F 2000 / H 2500 / x 2200 kcal × (facteur d'activité / 1,55) ;
    année de naissance inconnue : adulte de 35 ans supposé ;
  - moins de 18 ans : repères 0–3 ans 1000, 4–6 ans 1400, 7–10 ans 1800, 11–14 ans F 2100 / H 2400,
    15–17 ans F 2200 / H 2800 kcal × (facteur d'activité / 1,55), objectif non appliqué ;
  - `kcalPerDay` arrondi à 10 kcal ; `portionFactor` = kcal / 2100 borné [0,4 ; 1,6], arrondi à 0,05 ;
    `bmi` (1 décimale) si poids et taille connus ; `age` = année en cours − `birthYear`.
- Services réutilisables : `listPersons(db, householdId, { activeOnly })`, `getPerson()`,
  `activePortionFactors()` (`modules/persons/service.ts`).

## Catalogue — module `catalog`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| POST | `/api/catalog/import` (**admin** : le catalogue Leclerc est partagé par tous les foyers ; `403` sinon) | multipart : `file` (export Leclerc `.xlsx` ou `.csv`, 80 Mo max), `source` **facultatif** = `auto`\|`drive`\|`magasin` (champ ou query ; absent = `auto`) → `CatalogImportDto` (`202`, traitement en tâche de fond ; `source` = `unified` pour un export unifié importé en `auto`). `400` en-tête non reconnu, ancien format sans colonne `site` envoyé sans source, `.xls` ou classeur illisible ; `409` import déjà en cours, `413` fichier trop gros |
| GET | `/api/catalog/imports` | → `CatalogImportDto[]` (20 plus récents d'abord) |
| GET | `/api/catalog/imports/:id` | → `CatalogImportDto` (suivre `status` : `running` → `done`\|`failed`, `error` en français) |
| GET | `/api/catalog/stats` | → `CatalogStats` |
| GET | `/api/catalog/products` | query `ProductSearchQuery` (`q`, `rayon`, `food`, `availableOnly` défaut `true`, `custom`, `promo`, `page`, `pageSize` ≤ 100) → `Paged<ProductSummary>` |
| GET | `/api/catalog/promos` | query `PromoListQuery` (`food`, `rayon`, `page`, `pageSize` ≤ 100) → `Paged<ProductSummary>` (promotions actives : alimentaire d'abord, remise décroissante, mises en avant à la fin) |
| POST | `/api/catalog/products` | `CreateProductRequest` → `ProductDetail` (`201`, produit personnel du foyer) |
| GET | `/api/catalog/products/:id` | → `ProductDetail` (offres drive/magasin, 100 derniers prix) |
| PATCH | `/api/catalog/products/:id` | `UpdateProductRequest` → `ProductDetail` (`label`/`priceCents` : produits personnels uniquement, sinon `403` ; produit Leclerc, partagé par tous les foyers : contenance, rayon et `isFood` corrigés par l'**admin** uniquement, sinon `403`) |
| DELETE | `/api/catalog/products/:id` | → `204` (produits personnels uniquement, sinon `403`) |
| POST | `/api/catalog/products/:id/enrich` | → `ProductDetail` (Open Food Facts par EAN). `400` EAN interne « 2… » ou produit perso, `502` `off_unavailable` |
| POST | `/api/catalog/fresh-pack` | → `FreshPackResponse` (≈ 60 produits frais courants à prix indicatifs ; idempotent) |
| GET | `/api/deals` | query `limit?` (1–100, défaut 30), `forPersonIds?` (séparés par virgules) → `DealsResponse` (bons plans : promotions utiles en cuisine + recettes du foyer qui en profitent) |

Règles :
- **Disponible** = au moins une offre `nivactif` ∈ {1, 2, 3} et prix > 0 (les autres lignes sont importées mais
  masquées). Un produit personnel est toujours disponible.
- **Prix** (`priceCents`, `priceSource`) : offre disponible de la source préférée du foyer (`households.price_source`),
  repli sur l'autre source ; `priceSource` vaut `null` pour un produit personnel (`custom: true`).
  `priceIsEstimate: true` = prix indicatif du pack de produits frais, à ajuster (un `PATCH priceCents` le lève).
- **Prix unitaire** : `unitPriceCents` au kg (`g`), au litre (`ml`) ou à la pièce (`piece`) selon `packUnit`.
- **Import** — formats acceptés (détection automatique : signature « PK » = Excel, sinon CSV « ; » UTF-8/Latin-1,
  première feuille d'un classeur) :
  - **export unifié** (colonne `site` = `Drive` | `Magasin`, les deux sources dans un fichier) :
    `site;noart;ean;codelec;libelle;libelle_long;prix_vente_ttc;prix_caisse_ttc;nivactif;statut;en_promo;type_promo;
    remise_pct;prix_hors_promo_ttc;operation;libelle_operation;promo_du;promo_au;avantage;image;<nutrition…>`.
    Source déduite de chaque ligne (`source: 'unified'`) ; une source forcée (`drive`/`magasin`) ne garde que ses
    lignes (les autres ne sont pas comptées). Prix = `prix_caisse_ttc` s'il est > 0, sinon `prix_vente_ttc`.
    `statut` (0–3) conservé tel quel (`ProductOfferDto.statut`). Un EAN présent dans les deux sources garde les
    données produit (libellé, contenance…) de la ligne drive ;
  - **ancien format** (sans `site`, une source par fichier) : `noart;ean;codelec;libelle;libelle_long;prix_ttc;nivactif;…`,
    `source` obligatoire. Il ne contient pas de promotions : celles déjà connues sont conservées.

  Lignes sans EAN, sans libellé, à prix nul ou au `site` inconnu ignorées (`rowsSkipped`) ; prix changés historisés
  (`priceChanges`) ; pour **chaque source présente** dans le fichier (`CatalogImportDto.sources`), les offres absentes
  passent indisponibles (`retiredOffers`) et leurs promotions sont effacées ; une contenance (`packSource`
  `manual`/`gemini`/`off`) ou un rayon corrigés à la main ne sont jamais écrasés.
  CLI : `node dist/cli.js import-catalog <auto|drive|magasin> <fichier.xlsx|fichier.csv>` (source omise = `auto`).
- **Promotions** (`ProductSummary.promo`, `ProductOfferDto.promo`, type `ProductPromo`) — calculées à l'import
  depuis `type_promo`, `remise_pct`, `prix_hors_promo_ttc` et `avantage` :
  - `price_cut` (BAISSE DE PRIX) : le prix en rayon est déjà baissé ; `regularPriceCents` = prix habituel,
    `discountPct` = baisse ;
  - `instant_discount` (REMISE IMMEDIATE, avantage « BRI: 34 % / 1 UVC » ou « BRI: 6.42 E / 2 UVC ») : déduite en
    caisse ; `promo.effectivePriceCents` = prix unitaire remisé (dès `minQuantity` articles) ; avec BAISSE DE PRIX,
    `discountPct` est la remise totale par rapport au prix habituel ;
  - `loyalty` (TICKET E.LECLERC, « TEL: 20 % » ou « TEL: 1.20 Eur. ») : crédité sur la carte, le prix payé ne change
    pas (`discountPct` = part créditée, `ticketCents` = montant en euros) ; « BAISSE DE PRIX + TICKET » prend la
    mécanique la plus avantageuse ;
  - `highlight` (MISE EN AVANT) : pas de remise ; une offre de lot éventuelle (« 1 ACHETE = 1 OFFERT ») est dans
    `benefit` ; `other` : type inconnu.

  `active` = aujourd'hui (Europe/Paris) ∈ [`startsOn`, `endsOn`] (bornes incluses, nulles = ouvertes). La promotion
  d'un résumé est celle de l'offre retenue pour le prix (même source). **`priceCents` reste le prix en rayon** ;
  `ProductSummary.effectivePriceCents` = prix remisé si une remise immédiate est active dès 1 article, sinon
  `priceCents` (à utiliser pour chiffrer recettes et courses). `promo=true` (recherche) et `/catalog/promos` ne
  gardent que les produits dont l'offre retenue est en promotion active ; `CatalogStats.activePromos` compte les
  produits ayant une offre disponible en promotion active.
- **Recherche** : chaque mot doit apparaître (accents, pluriels et abréviations Leclerc tolérés : « sce », « cr »,
  « pdt »…), classement par pertinence (libellé commençant par le mot, rayon attendu, similarité), produits
  disponibles d'abord ; sans `q`, ordre alphabétique. Les produits personnels du foyer sont inclus et favorisés,
  jamais ceux d'un autre foyer (`404`).
- **Bons plans** (`GET /api/deals`, `modules/catalog/deals.ts`) — en quelques requêtes (promotions actives par
  l'index partiel des promotions, ingrédients, liens), rapprochement en mémoire, sans recherche par produit :
  - `promos` : produits **alimentaires** dont l'offre retenue du foyer est en promotion active **à remise chiffrable**
    (`price_cut`, `instant_discount`, `loyalty` ; pas les simples mises en avant ; remise > 75 % jugée aberrante et
    écartée). Prix habituel / prix payé (`regularPriceCents`, `dealPriceCents`) : baisse de prix = prix en rayon vs
    prix habituel ; remise immédiate = prix remisé en caisse (dès `minQuantity`) ; ticket E.Leclerc = prix en rayon
    moins le montant crédité. Retenus : les produits **équivalents** à un ingrédient d'une recette du foyer
    (`ingredientKeys`), les **ingrédients de base** (`staple` : beurre, œufs, crème, farine, pâtes, riz, viande,
    légumes… hors spécialités : saumon fumé, jambon cru, bio…) et les produits bruts des rayons fruits et légumes,
    boucherie, poissonnerie ; **exclus** (sauf si une recette les utilise) : alcools, boissons, confiseries, épicerie
    sucrée, apéritif, petit-déjeuner, bébé et produits préparés (chips, plats cuisinés, desserts, dés d'apéritif…).
    Produits contenant un allergène ou un marqueur exclu (allergènes du produit + déduits du libellé) exclus.
    Tri par `score` décroissant : remise (/10, ticket compté à 75 %) + 3 si une recette en profite (+0,5 par recette
    de plus, plafonné) ou +1 s'il est seulement équivalent + économie (1 point par euro, 3 au plus) + 1,5 pour un
    ingrédient de base. `reason` : « −30 % jusqu'au 10 janvier · pour Quiche lorraine et Pâtes carbonara (jusqu'à
    0,85 € d'économie) », « … · utilisable pour Crêpes, mais votre produit habituel reste moins cher »,
    « … · ingrédient de base » ; ticket : « 20 % crédités sur la carte E.Leclerc » ; lot : « dès 2 achetés ».
  - **Produit équivalent** à un ingrédient : le produit lié lui-même, ou un libellé contenant tous les mots de la clé
    (ou de son texte de recherche) dont le **premier mot** (nom du produit chez Leclerc) est un mot de la clé
    (abréviations dépliées : « CR » crème, « PLET » poulet, « 1/2 » demi…), sans variante non demandée (allégé,
    sans…, aromatisé, pané, sauce…) ni exclusion propre (œufs de caille, lait de coco, crème dessert, ail des ours…),
    dans la même famille de rayon que le produit habituel, chiffrable pour l'unité de la recette, prix au kilo non
    aberrant (entre 0,3 et 4 fois celui du produit habituel).
  - **Économie** d'une recette cuisinée une fois cette semaine pour `servings` portions (Σ des facteurs de portion
    des personnes retenues) = Σ, par ingrédient (hors produits de base et facultatifs), du meilleur « coût au prix
    normal − coût au prix promo » du produit en promotion équivalent, retenu seulement si le produit remisé reste
    **à prix comparable** (au plus 1,25 fois le prix au kilo normal du produit habituel).
  - `recipes` : recettes non archivées compatibles avec les **allergies et régimes** des personnes retenues
    (`forPersonIds`, défaut : toutes les personnes actives ; `exclusionsForPersonIds`), économie décroissante puis
    coût par portion en promotion croissant ; `normalCostCents − dealCostCents = savingsCents`.
  - Réutilisable : `computeRecipePromoSavings(db, hid, recipes)` (économie par recette, planning et changement de
    plat), `loadPromoOffers`, `promptOffers` / `offerPromptLine` (lignes de prompt Gemini).
- **Qualité des produits** (`ProductSummary.quality`, type `ProductQuality`, `modules/catalog/quality.ts`) — sur
  **tous** les résumés (recherche, fiches, candidats d'ingrédients, courses, bons plans), déduite de l'EAN, des
  libellés et du rayon (fonction pure `classifyQuality`) :
  - `tier` : `premier_prix` (EAN `345097…`, « ECO+ », « ECO + », « EC+ », « E+ », « ECO » final hors Alter Eco) ;
    `mdd` (EAN `35647…` = marques E.Leclerc, « MR », « M.R. », « MARQUE REPERE », gammes Délisse, Notre Jardin /
    « NJ », Douceur du Verger / « DDV », Turini, Jafaden, Tokapi, Saint Azay, P'tit Déli, Tradilège…) ; `premium`
    (Nos Régions ont du Talent : EAN `3564709…` ou « NRT » ; Label Rouge ; fermier ; « PRESTIGE », « GRAND CRU »,
    « PREMIUM ») ; sinon `marque` (marque nationale **ou produit standard sans marque**, ex. légumes en vrac) ;
  - `labels` (ordre fixe) : `bio` (« BIO », « BIOLOGIQUE », Bio Village = EAN `3564707…`, « AB* » ; « AB » seul est
    ambigu : « PEC/AB » = pêche/abricot), `label_rouge` (« LABEL ROUGE », « LR », « L.RGE », « LAB RGE »…, alimentaire
    seulement), `aop_igp` (AOP, AOC, IGP, IGPSO, DOP), `fermier` (volailles, œufs, viandes, fromages, et volailles
    de Loué ; pas une « poêlée fermière »), `plein_air` (« PLEIN AIR », « P.AIR »), `msc` (pêche ou aquaculture
    responsable : MSC, ASC), `local` (« ALLIANCE LOCALE », « PRODUIT LOCAL »…) ;
  - `brand` : marque E.Leclerc reconnue (« Marque Repère », « Eco+ », « Bio Village », « Nos Régions ont du
    Talent », « Délisse »…) ; `storeBrand: true` pour toute marque du distributeur (un produit Marque Repère Label
    Rouge est `premium` et `storeBrand`).
  - Mesure sur l'export de Belfort (34 501 produits alimentaires disponibles, EAN uniques) : marque 83,5 %, mdd
    13,0 %, premier prix 1,8 %, haut de gamme 1,7 % ; labels : AOP/IGP 7,6 %, bio 5,9 %, MSC/ASC 0,5 %, Label Rouge
    0,3 %, fermier 0,2 %, plein air 0,1 %.
  - **Préférences du foyer** (`settings.quality`) : chaque produit alimentaire reçoit un **bonus** = surcoût accepté
    (`qualityBonus`) ; un produit au bonus b est préféré tant qu'il coûte moins de (1 + b) fois l'autre.
    Priorité `prix` : aucun bonus (le moins cher). `equilibre` : premier prix −6 %, haut de gamme +4 %, chaque label
    +3 à 4 % (plafond +10 %). `qualite` : premier prix −30 %, marque +5 %, haut de gamme +25 %, Label Rouge +30 %,
    bio / AOP / fermier / plein air +20 %, MSC / local +12 % (plafond +60 %). Préférences explicites (en plus) :
    bio `toujours` ou `fruits_legumes` (rayon fruits et légumes) +80 %, `quand_possible` +35 %, `jamais` −30 % ;
    `preferLabelRouge` (boucherie, et charcuterie / surgelés de viande ou volaille) Label Rouge +80 %, à défaut
    fermier +35 % ; `preferMdd` marque distributeur hors premier prix +15 % ; `avoidPremierPrix` −50 %. Bonus total
    borné à [−60 %, +100 %]. Appliqué au **lien automatique** ingrédient → produit (moins cher au kilo corrigé :
    prix / (1 + bonus)) et au **produit acheté** (voir Courses). Recherche élargie (14 candidats au lieu de 8) quand
    le foyer demande du bio, du Label Rouge ou la priorité qualité : seuls les candidats supplémentaires nettement
    favorisés (bonus ≥ 15 %) sont ajoutés. Gemini (rapprochement) reçoit la gamme de chaque candidat et les
    préférences explicites du foyer.
  - Limite connue : beaucoup de fruits et légumes bio du magasin sont vendus au poids sans contenance dans l'export
    (non chiffrables) : ils ne peuvent pas être comparés ni retenus.
- Services réutilisables (`modules/catalog/service.ts`) : `getPriceSource`, `getProductSummaries`,
  `searchProducts`, `findProductCandidates` (rapprochement ingrédient → produit, produits bruts privilégiés),
  `mapProductSummary`, `getProductDetail`, `listPromos`. Promotions (fonctions pures) : `modules/catalog/promo.ts`
  (`effectivePrice`, `toProductPromo`, `buildOfferPromo`, `promoPrices` : prix habituel / prix payé d'une
  promotion active).

## Recettes — module `recipes`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/recipes` | query `RecipeListQuery` (`forPersonIds` séparés par virgules) → `RecipeSummary[]` |
| GET | `/api/recipes/:id` | query `servings?` (0,25–200, décimales permises) → `RecipeDetail` |
| POST | `/api/recipes` | `RecipeInput` → `RecipeDetail` (`201`) |
| PUT | `/api/recipes/:id` | `RecipeInput` → `RecipeDetail` |
| PATCH | `/api/recipes/:id` | `UpdateRecipeRequest` (`isFavorite?`, `frequency?`, `archived?`) → `RecipeSummary` |
| DELETE | `/api/recipes/:id` | → `204` (archivage, idempotent) |
| POST | `/api/recipes/parse` | JSON `ParseRecipeRequest` **ou** multipart `audio` (+ champ `text` facultatif) → `RecipeDraft` |
| POST | `/api/recipes/suggest` | `SuggestRecipesRequest` → `RecipeDraft[]` (`503` sans Gemini) |
| POST | `/api/recipes/starter-pack` | → `StarterPackResponse` (16 classiques, idempotent) |
| POST | `/api/recipes/:id/image/generate` | → `RecipeSummary` (photo générée par Gemini, `503` sans Gemini) |
| POST | `/api/recipes/:id/image` | multipart `image` (JPEG, PNG ou WebP, 8 Mo max) → `RecipeSummary` |
| DELETE | `/api/recipes/:id/image` | → `RecipeSummary` |
| GET | `/api/ingredients/match` | query `name` → `IngredientMatchResponse` |
| PUT | `/api/ingredients/links/:ingredientKey` | `SetIngredientLinkRequest` (`{ productId: number \| null }`) → `IngredientMatchResponse` |

Règles :
- **Isolation** : une recette d'un autre foyer répond `404` (lecture, modification, photo) ; `:id` non UUID → `400`.
- **Validation stricte** (clé inconnue → `400`) : `title` 1–120 caractères ; `servings` entier 1–50 ; `prepMinutes`/`cookMinutes`
  0–1440 ; `difficulty` 1–3 ; ≤ 60 ingrédients, ≤ 40 étapes (texte ≤ 2000, ou simple chaîne), ≤ 20 `tags` de ≤ 40 caractères
  (mis en minuscules, doublons retirés) ; `allergens` ⊂ 14 allergènes UE ; `dietFlags` ⊂ marqueurs du référentiel ;
  `mealSlots` non vide (défaut midi + soir) ; `course` défaut `main` ; `origin` défaut `family`.
  Les champs calculés d'un `RecipeDetail`/`IngredientDto` renvoyés tels quels (id, coûts, produit, `quantityBase`…) sont
  ignorés : le détail peut être renvoyé en `PUT` après modification.
- **Ingrédients** : `ingredientKey` = clé normalisée du nom (« Œufs » → `oeuf`, « Pommes de terre » → `pomme de terre`) ;
  `unit` accepte les écritures libres (« c. à soupe », « grammes », « brique » → `boite`, « paquet » → `sachet`…), une unité
  inconnue → `400` ; sans unité, une quantité se compte en pièces ; `quantityBase`/`baseUnit` en g, ml ou pièces ;
  `gramsPerPiece` = valeur fournie, sinon poids moyen estimé (œuf 60 g, oignon 100 g…), sauf pour les conditionnements
  (`boite`, `pot`, `sachet` : 1 = un produit) ; `pantryStaple` défaut = produit de base (sel, poivre, huile, vinaigre, épices,
  herbes sèches, levure…) ; `display` généré s'il manque (« 200 g de penne », « 2 oignons », « 1 c. à soupe d'huile d'olive »).
  Un nom saisi avec sa quantité (« 200 g de penne ») est découpé.
- **Allergènes et régimes** : ceux **déduits des ingrédients** (crème → lait, lardons → porc + viande, penne → gluten,
  bouillon → céleri, vin → alcool + sulfites…) sont **ajoutés** à ceux déclarés (exclusion stricte des allergies même si la
  saisie est incomplète) ; une viande pose `viande`, un produit laitier l'allergène `lait`, œuf/poisson/gluten dans les deux sens.
- **PUT** : remplacement complet (ingrédients remplacés en transaction, une erreur ne modifie rien) ; `origin`, `isFavorite` et
  `frequency` absents du corps sont conservés. Une recette archivée → `404` en `PUT` (la restaurer d'abord par `PATCH { archived: false }`).
- **Archivage** (`DELETE`) : la recette disparaît de `GET /recipes` mais reste lisible par `GET /recipes/:id` (`archived: true`)
  et dans les repas passés ; `PATCH { archived: false }` la restaure.
- **Liste** (`GET /recipes`, recettes non archivées) :
  - `q` : chaque mot (sans accents, pluriel toléré) doit apparaître dans le titre (ou lui ressembler : fautes de frappe
    tolérées), un ingrédient ou un mot-clé ; classement par pertinence sauf `sort` explicite ;
  - `tag` (sans tenir compte de la casse), `course`, `favorite`, `origin` ;
  - `maxMinutes` : préparation + cuisson ≤ valeur (recettes sans aucun temps exclues) ;
  - `forPersonIds` : exclut les recettes contenant un allergène de ces personnes (et le marqueur associé : lait → laitier…)
    ou un marqueur exclu par leurs régimes (`DIETS[].excludes`, + gluten pour sans gluten) ; ids inconnus ignorés, id invalide → `400` ;
  - `sort` : `title` (défaut sans `q`), `recent` (modification), `cooked` (plus cuisinées), `cost` (coût par portion
    croissant, inconnus à la fin), `time` (temps total croissant), `rating` (meilleure note).
- **Statistiques** : `timesCooked` = repas `cooked` de la recette, `lastCookedAt` = date du dernier, `avgRating` = moyenne des
  avis (1 décimale).
- **Coût** : coût de la quantité utilisée de chaque ingrédient (part proportionnelle du prix du produit associé, source de prix
  préférée du foyer avec repli) ; un produit vendu à l'unité (« … PIECE ») sans contenance chiffre une pièce ; l'eau du robinet
  (`notPurchased: true`) coûte 0 ; les ingrédients facultatifs sont chiffrés mais exclus du total ; les produits de base
  comptent pour leur coût quand il est connu. `costCoverage` (0–1) = part des ingrédients principaux (hors facultatifs et
  produits de base) chiffrée. `costCents`/`costPerServingCents` : pour `servings` portions (cache `recipes.cost_cents` mis à
  jour) ; `scaledCostCents` : pour `scaledServings`. Quantités, `display` et coûts des ingrédients sont mis à l'échelle de `?servings=`.
- **Valeurs nutritionnelles** (`nutritionPerServing`, module `nutrition`) : calculées d'après les ingrédients à chaque calcul
  de coût (liste, détail, semaine, pack de démarrage), par portion : `kcal` (entier), `proteins`, `carbs`, `sugars`, `fat`,
  `saturatedFat`, `fiber` (g, 1 décimale), `salt` (g, 2 décimales).
  - Valeurs d'un ingrédient : **table de référence** (`modules/nutrition/data.ts`, ≈ 270 ingrédients courants, valeurs
    moyennes pour 100 g de type Ciqual ; reconnaissance par clé d'ingrédient et synonymes, la plus longue l'emporte :
    « pomme de terre » avant « pomme », précisions lues dans la clé : « lait entier », « crème légère », « bœuf haché 5 % »),
    sinon valeurs du **produit Leclerc associé** (`products.nutrition`, export ou Open Food Facts, pour 100 g ou 100 ml,
    écartées si invraisemblables), sinon inconnues.
  - Poids : g ; ml × densité de l'ingrédient (huile 0,92, farine 0,55, sucre 0,85…) ; pièces × poids d'une pièce (saisi,
    poids d'un conditionnement connu de la table — boîte de thon égoutté 110 g, tranche de pain 35 g —, taille d'un élément
    du produit, estimation). Part comestible des pièces (épluchures, coquille de l'œuf) et des viandes avec os (poulet
    entier 65 %) ; gros sel et sel « pour l'eau de cuisson » comptés à 20 %, huile de friture à 12 %. Facultatifs exclus.
  - Couverture = part du poids des ingrédients (hors eau et facultatifs) dont les valeurs sont connues ; un ingrédient
    principal sans quantité compte pour 50 g non chiffrés ; sel, épices et herbes sans quantité sont ignorés.
  - Cache : `recipes.nutrition_computed` / `nutrition_coverage` / `nutrition_computed_at` (migration 091) reçoivent chaque
    calcul ; `nutrition_per_serving` (valeur renvoyée) reçoit le calcul si la couverture atteint **70 %** (sinon `null`),
    **sauf valeur saisie** : une valeur fournie en `POST`/`PUT` (à la main, ou estimée par Gemini) différente du dernier
    calcul n'est jamais remplacée. Le détail renvoyé tel quel en `PUT` (valeur égale au dernier calcul) reste « calculé ».
  - `nutritionCoverage` / `nutritionSource` (`computed` | `recipe`) : définis dans `RecipeDetail`, remplis quand
    `getRecipeDetail` utilise `computeRecipeCost(...).nutrition` (voir Services).
  - Pack de démarrage (kcal / protéines par portion) : carbonara 608 / 30 g, gratin dauphinois 537 / 12 g, poulet rôti 742 /
    52 g, quiche lorraine 597 / 18 g, chili 744 / 39 g, soupe 178 / 5 g, omelette 204 / 15 g, croque-monsieur 400 / 22 g,
    hachis parmentier 706 / 34 g, niçoise 342 / 20 g, lasagnes 977 / 48 g, crêpes 464 / 18 g, curry de lentilles 721 / 23 g,
    saumon et riz ≈ 540 / 31 g, tarte aux pommes 435 / 4 g, risotto 502 / 14 g (couverture 100 %).
- **Produit associé à un ingrédient** (`ingredient_product_links`, par foyer) : 1) lien mémorisé ; 2) sinon rapprochement
  automatique (`source: 'auto'`, non confirmé) : parmi les meilleurs candidats du catalogue (produits bruts, rayon attendu),
  **le moins cher au kilo, au litre ou à la pièce** est retenu, en écartant les variantes non demandées (allégé, sans sel,
  anti-gaspi « #AGD »…), les produits incompatibles (jambon sec pour « jambon blanc », lardons de volaille…) et les prix au
  kilo aberrants (contenance mal lue). Un lien automatique dont le produit devient indisponible est recherché à nouveau ; une
  recherche infructueuse n'est relancée qu'après un nouvel import du catalogue ou un nouveau produit personnel du foyer.
  Si Gemini est configuré, après chaque création/modification il choisit en tâche de fond parmi les 5 meilleurs candidats des
  ingrédients encore en lien automatique (`source: 'gemini'`) ou écarte un mauvais rapprochement.
  - `GET /ingredients/match?name=` : lien courant (recherché et mémorisé s'il manque), `source`, 8 candidats avec score 0–1 ;
    `notPurchased: true` pour l'eau.
  - `PUT /ingredients/links/:ingredientKey` (clé ou nom brut, normalisé) : `productId` → lien **confirmé** (`source: 'user'`),
    jamais remplacé automatiquement ; produit invisible pour le foyer → `404` ; `null` oublie le lien (retour au rapprochement
    automatique).
- **Brouillons** (`RecipeDraft`, non enregistrés, à relire puis envoyer en `POST /recipes`) :
  - `POST /recipes/parse` : texte (3–20 000 caractères) ou dictée (`audio` ≤ 15 Mo, WAV conseillé) structurés par Gemini :
    titre, emoji, portions (4 par défaut), temps, difficulté, type, tags, étapes, ingrédients aux unités normalisées,
    `pantryStaple`, `gramsPerPiece` estimé, allergènes et marqueurs (complétés d'après les ingrédients), apports par portion,
    `assumptions` (quantités estimées, points à vérifier) et `transcript` (dictée). Sans Gemini ou en cas d'échec, un **texte**
    est analysé sans IA (titre = 1re ligne, lignes « 200 g de penne » → ingrédients, sections « Ingrédients »/« Préparation »,
    « pour 6 personnes », « cuisson : 1 h ») avec une hypothèse explicative en tête d'`assumptions` ; une **dictée** → `503`.
  - `POST /recipes/suggest` : `count` 1–6 (défaut 3), `instructions` ≤ 1000 ; idées nouvelles adaptées au foyer (profils,
    mémoire, saison, budget), en évitant les recettes connues ; toute idée contenant un allergène d'une personne active ou un
    marqueur exclu par le régime de **toutes** les personnes est retirée ; `origin: 'gemini'`.
    `usePromos: true` : le prompt reçoit les promotions alimentaires actives utiles en cuisine (30 au plus, mêmes règles que
    `GET /api/deals`, sans allergène du foyer : libellé, prix payé, prix habituel, remise, fin) et la consigne de les
    utiliser ; si l'idée ne parle pas de promotion dans `assumptions`, une hypothèse « Profite des promotions de la
    semaine : … (−30 %) » est ajoutée en tête d'après ses ingrédients. Sans promotion active : consigne de recettes
    particulièrement économiques. Sans Gemini : `503` (inchangé).
- **Photos** : générées par Gemini (photo culinaire 4:3, sans texte ni personne) ou envoyées (type vérifié sur le contenu ;
  HEIC refusé avec un message) ; l'ancienne photo est supprimée du disque ; `imageUrl` = `/api/media/recipes/<uuid>.<ext>`,
  `imageSource` = `generated` | `upload`. Réglage du foyer `autoRecipeImages` : photo générée en tâche de fond à chaque
  nouvelle recette (`POST /recipes`).
- **Pack de démarrage** : pâtes carbonara, gratin dauphinois, poulet rôti et pommes de terre, quiche lorraine, chili con carne,
  soupe de légumes, omelette aux champignons, croque-monsieur, hachis parmentier, salade niçoise, lasagnes bolognaise, crêpes,
  curry de lentilles corail (végétal), saumon en papillote et riz, tarte aux pommes, risotto aux champignons — quantités pour 4,
  `origin: 'import'` ; un titre déjà présent (recette non archivée) n'est pas recréé ; `recipes` = recettes créées.
- **Journal** : `recipe_created` `{ recipeId, title, origin, ingredientCount }` (pack : un seul événement
  `{ title: 'Pack de démarrage (N recettes)', starterPack: true, count, recipeIds }`) ; `recipe_updated` `{ recipeId, title }`
  (`PUT`) ou `{ recipeId, title, archived }` (archivage/restauration).
- Limites de débit (par adresse IP, par minute, `429 rate_limited` au-delà) : `POST /recipes` et `PUT /recipes/:id` 30,
  `parse` 30, `suggest` 10, `image/generate` 10.
- **Services réutilisables** :
  - `modules/recipes/service.ts` : `getRecipeSummaries(db, householdId, ids)` → `Map<id, RecipeSummary>` (archivées incluses,
    coûts à jour, en lot) ; `getRecipeSummary`, `listRecipes`, `getRecipeDetail(db, hid, id, servings?)`,
    `exclusionsForPersonIds(db, hid, personIds)` → `{ allergens, flags }` ;
  - `modules/recipes/cost.ts` : `computeRecipeCost(db, hid, recipeId, servings?)` → `{ costCents, perServingCents, coverage,
    baseCostCents, servings, ingredients }`, `getScaledIngredients(db, hid, recipeId, servings)` → `IngredientDto[]`,
    `getScaledIngredientsBatch(db, hid, [{ recipeId, servings }])` → `IngredientDto[][]`, `computeRecipeCosts` (lot) ;
    `computeRecipeCost(...).nutrition` = `{ computed, computedCoverage, perServing, coverage, source }` (valeur affichée :
    saisie complétée par le calcul, sinon calcul si couverture ≥ 70 %) ;
  - `modules/nutrition/service.ts` : `computeRecipeNutrition(db, hid, recipeId, servings?)` → `{ baseServings, servings,
    perServing, coverage, total (pour servings portions), gramsPerServing, shown, shownCoverage, source, ingredients }`
    (détail par ingrédient : entrée de la table ou produit, grammes, kcal ; met le cache à jour ; `404` hors foyer),
    `loadRecipesNutrition(db, hid, recipeIds)` → `Map<id, MealNutrition>` (d'après le cache), `mealNutritionFor`,
    `dayNutrition(persons, meals)` ; fonctions pures dans `modules/nutrition/compute.ts` (`findNutritionEntry(key)`,
    `ingredientGrams`, `computeNutritionFromRows`, `dayNutritionPerPerson`, `SLOT_SHARE`, `NUTRITION_MIN_COVERAGE`) ;
  - `modules/recipes/matching.ts` : `matchIngredient(db, hid, key, { gramsPerPiece?, baseUnit? })`, `ensureIngredientLinks`,
    `matchIngredientsWithGemini(db, hid, keys)` ;
  - `modules/recipes/draft.ts` : `recipeDraftJsonSchema`, `parseRecipeDraft(value, { origin? })`, `RECIPE_DRAFT_GUIDE`
    (assistant vocal : action `add_recipe`) ;
  - `modules/recipes/ingredients.ts` : `exclusionsFor(persons)`, `isCompatible(recipe, exclusions)`, `inferMarkers(keys)`,
    `keyOf(name)`, `parseIngredientText(line)`, `formatIngredientDisplay(name, qty, unit)`.

## Semaine — module `weeks`

`:start` = lundi `YYYY-MM-DD` (toute autre date est ramenée au lundi de sa semaine).

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/weeks` | query `from?`, `to?` → `WeekSummary[]` |
| GET | `/api/weeks/:start` | → `WeekDetail` (crée la semaine vide si absente) |
| PATCH | `/api/weeks/:start` | `UpdateWeekRequest` → `WeekDetail` |
| POST | `/api/weeks/:start/generate` | `GenerateWeekRequest` → `WeekDetail` (Gemini, repli heuristique ; 5/min) |
| GET | `/api/meals/:id` | → `MealDto` |
| PATCH | `/api/meals/:id` | `UpdateMealRequest` → `MealDto` |
| POST | `/api/meals/:id/swap` | `SwapMealRequest` → `SwapProposal[]` (2 à 3 propositions) |
| POST | `/api/meals/:id/cooked` | `{ cooked: boolean }` → `MealDto` |
| POST | `/api/meals/:id/skip` | `SkipMealRequest` → `SkipMealResponse` |
| POST | `/api/meals/:id/feedback` | `FeedbackInput` → `MealDto` |
| POST | `/api/meals/move` | `MoveMealRequest` → `WeekDetail` (échange si le créneau cible est occupé) |
| GET | `/api/absences` | query `from?`, `to?` → `AbsenceDto[]` |
| POST | `/api/absences` | `AbsenceInput` → `AbsenceDto[]` (une par personne) |
| DELETE | `/api/absences/:id` | → `204` |

Validation stricte (clé inconnue → `400`, messages en français). Repas, semaine, recette, personne ou
absence d'un autre foyer → `404` ; `:id` non UUID ou date invalide → `400`.

### Semaine (`GET /api/weeks/:start`, `WeekDetail`)

- **Création à la demande** : la semaine absente est créée en brouillon (`draft`), avec le budget
  hebdomadaire du foyer (`budgetCents` = `weeklyBudgetCents` au moment de la création), et un repas par
  jour et par créneau du foyer (`kind: 'recipe'`, `recipe: null` = « à planifier »). Pour la semaine en
  cours et les suivantes, un créneau ajouté dans les réglages est complété à la lecture.
- `days` : 7 jours (lundi → dimanche) ; repas triés petit-déjeuner, midi, soir. Sont affichés les créneaux
  du foyer (`slots`) et tout repas qui a un contenu (recette, restes, sortie, statut, titre).
- **Présents** (`presentPersonIds`) : personnes **actives** non absentes (absence : date ∈ [début, fin] et
  créneau ∈ `slots` de l'absence). **Portions** : `computedServings` = Σ `portionFactor` des présents +
  1 par invité, arrondi au 0,25, au moins 1 dès qu'il y a quelqu'un (0 sinon) ; `servings` = `servingsOverride`
  s'il est renseigné, sinon `computedServings`, **plus** `leftoverServings` (portions des repas « restes »
  rattachés, cuisinées en même temps). Tout est recalculé à chaque lecture (profils, absences, invités).
- **Coût estimé** (`estimatedCostCents`) : coût de la recette (`computeRecipeCost`, prix de la source
  préférée) × `servings` / portions de la recette ; `null` pour les restes, sorties, repas libres, repas
  reportés (comptés à leur nouvelle date) et repas sans personne. Mémorisé dans `meals.estimated_cost_cents`
  (et `meals.servings`) à chaque lecture. Total de la semaine = somme des coûts connus (`null` si aucun).
- **Valeurs nutritionnelles d'un repas** (`MealDto.nutrition`, `MealNutrition`) : apports d'une portion adulte
  (`perPortion`, mêmes champs que `nutritionPerServing` de la recette), `coverage` (0–1 ; 1 pour une valeur saisie) et
  `source` (`computed` : calcul d'après les ingrédients ; `recipe` : valeur saisie sur la recette, complétée par le calcul
  pour les nutriments qu'elle ne donne pas). Repas « restes » : recette d'origine. `null` sans recette (sortie, repas
  libre, à planifier) ou si moins de 70 % du poids des ingrédients est chiffré. Présent aussi sur `GET`/`PATCH /meals/:id`.
- **Apports du jour par personne** (`WeekDayDto.nutrition.perPerson[]`, `PersonDayNutrition`, ordre du foyer) : pour
  chaque personne active présente à au moins un repas chiffré (prévu ou cuisiné, repas sautés exclus) : `kcal`,
  `proteins`, `carbs`, `sugars`, `fat`, `saturatedFat`, `fiber`, `salt` = Σ `perPortion` × `portionFactor` de la personne ;
  `kcalTarget` = `kcalPerDay` × `targetShare` (arrondi à 10 kcal), où `targetShare` = Σ des parts des créneaux comptés
  (petit-déjeuner 0,25, midi 0,35, soir 0,30 : midi + soir = 0,65 ; le reste — goûter — n'est pas planifié) ;
  `mealCount` (repas comptés), `missingMeals` (repas où la personne est présente sans valeurs : extérieur, libre, à
  planifier, recette non chiffrée — exclus de la cible), `kcalPerDay`, `portionFactor`. `nutrition: null` si aucun repas
  du jour n'est chiffré.
- `actualCostCents` : dépenses (`expenses`) rattachées à la semaine (`week_id`), ou sans semaine et datées
  du lundi au dimanche ; `null` sans dépense.
- Compteurs : `mealCount` = repas avec une recette (tous statuts), `cookedCount`, `skippedCount`,
  `toPlanCount` = repas « à planifier » des créneaux du foyer.
- `warnings` (repas prévus) : « Léa est allergique aux arachides. », « Ne convient pas au régime de Paul
  (végétarien) : contient de la volaille. », « Zoé n'aime pas : champignons. », « 55 min : au-delà de votre
  limite du soir en semaine (40 min). » (seulement si `weekdayMaxMinutes`/`weekendMaxMinutes` sont réglés ;
  semaine = lundi–vendredi), « Personne n'est présent à ce repas. », « Cette recette a été retirée de vos recettes. ».
- `title` : `titleOverride`, sinon titre de la recette, « Restes : <recette d'origine> », « Repas à l'extérieur »,
  « Repas libre » ou « À planifier ». `leftoversOf` (repas « restes ») : repas d'origine de la même semaine.
- `usesExpiringItems` : articles **disponibles** du placard dont la date est dans 4 jours au plus (DLC
  dépassées exclues, DDM conservées), utilisés par une recette d'un repas prévu **au plus tard** à cette
  date (clé d'ingrédient ou produit lié).
- `absences` : absences qui chevauchent la semaine (`personName` = prénom).
- `GET /api/weeks` : résumés des semaines **existantes** dont le lundi est dans [`from`, `to`] (défaut : de
  12 semaines avant à 4 semaines après la semaine en cours), plus récentes d'abord. `400` si `to < from`.
- `PATCH /api/weeks/:start` (crée la semaine si besoin) : `budgetCents` (0–1 000 000 ou `null`), `notes`
  (≤ 2000, vide → `null`), `status` (`draft` | `validated` | `archived`).

### Génération (`POST /api/weeks/:start/generate`)

- **Repas à remplir** : repas `planned` à venir (date ≥ aujourd'hui) des créneaux du foyer, hors repas
  verrouillés (`keepLocked`, défaut `true`) ; ou exactement `mealIds` (repas de cette semaine, verrouillés
  compris ; `404` sinon). Rien à remplir → `409`. `budgetCents` fourni → budget de la semaine mis à jour.
  Un repas sans personne présente devient « libre » (« Personne à la maison. »).
- **Gemini** (`useAi` ≠ `false` et IA configurée, label `week.generate`) : prompt français avec le contexte du
  foyer (profils, allergies, régimes, goûts, mémoire), les recettes connues (code `R…`, type, temps, coût par
  portion, tags, allergènes, marqueurs, fréquence, favori, note, dernière cuisson), les repas déjà fixés, pour
  chaque repas : présents et leurs contraintes, portions, temps max (semaine/week-end, réduit de 30 % les jours
  « souvent sautés »), budget et coût déjà engagé, consignes ponctuelles et permanentes, placard à DLC proche,
  repas des 3 semaines précédentes, taux de repas non cuisinés par jour et créneau (12 semaines), nombre
  maximal de nouvelles recettes (`newRecipesMax`, sinon `settings.newRecipesPerWeek`, sinon 1 ; 0–7).
  Réponse JSON stricte `{ meals: [{ date, slot, kind, recipeId, newRecipe?, note }], notes }`. Chaque recette
  dont des ingrédients sont en promotion porte « en promo cette semaine : −0,35 €/portion (lardons, crème) ».
  **Échéance** de l'appel : 60 s, réessais compris (`deadlineMs`) — au-delà, repli heuristique, toujours avant le
  délai de nginx.
- **Validation de chaque repas** : recette du foyer non archivée (code `R…`, identifiant ou titre exact),
  compatible avec **tous les présents** (allergènes et marqueurs de régime, y compris déduits des ingrédients),
  adaptée au créneau (plat, soupe ou salade le midi/soir ; petit-déjeuner dédié), jamais deux fois dans la
  semaine (repas conservés compris) ; `leftovers` seulement après un plat la veille au soir (ou le midi
  même) ; `out`/`free` seulement s'il y a des consignes (ou personne / petit-déjeuner) ; nouvelles recettes :
  fiche complète, compatible, dans la limite — créées avec l'origine `gemini` (un titre déjà connu réutilise
  la recette existante). Les repas refusés ou oubliés sont complétés par l'heuristique ; `generationNotes` =
  notes de Gemini + « N propositions de l'assistant ont été remplacées automatiquement (raisons). » +
  nouvelles recettes. `generatedBy: 'gemini'`.
- **Repli heuristique** (sans IA, `useAi: false` ou échec de Gemini) — déterministe : score = fréquence
  (souvent > parfois > rarement) + favori + note moyenne + ancienneté (jusqu'à 60 jours) − pénalité si
  cuisinée ou planifiée il y a moins de 10 jours + adéquation au temps du jour (plats rapides favorisés les
  jours souvent sautés) + adéquation au coût (budget restant / portions restantes) + produits du placard à
  consommer avant la date du repas + goûts des présents − ce qu'ils n'aiment pas − répétitions (même
  protéine, même style). Exclusions dures : allergies et régimes des présents, recette déjà au menu, plat
  inadapté. Si `settings.plannedLeftovers` : le midi du lendemain d'un dîner copieux devient « restes » (3 par
  semaine au plus, jamais deux jours de suite, jamais pour du poisson). Sans recette possible, le repas reste
  « à planifier » avec une note. `generatedBy: 'heuristic'`, `generationNotes` explique la méthode (et la
  raison du repli : IA non configurée ou en échec).
- **Mode économies** (`economy: true`, défaut : réglage du foyer `settings.economyMode`, sinon `false`) :
  - heuristique : coût par portion **promotions déduites** comparé à la médiane des plats du foyer (± 5 points),
    et bonus proportionnel à l'économie due aux promotions (1 point par 0,20 €/portion, 4 au plus) ; variété,
    allergies, régimes et temps restent pris en compte ;
  - Gemini : section « Mode économies (prioritaire) » (recettes les moins chères et en promotion, sans répéter un
    plat, nouvelles recettes économiques) + liste des promotions alimentaires de la semaine (40 au plus : libellé,
    prix payé et habituel, remise, fin, codes R… des recettes concernées) ;
  - `generationNotes` se termine par « Mode économies : 3 recettes profitent des promos : −4,20 €. » (ou « …
    aucune de vos recettes ne profite des promotions de cette semaine… »).
  Hors mode économies : léger bonus promotion dans l'heuristique (0,75 point au plus) et « 2 recettes profitent
  des promos : −1,10 €. » en fin de notes quand c'est le cas. Note du repas : « En promotion cette semaine :
  lardons fumés (−0,80 €). ». Économie d'une recette : voir **Bons plans** (`GET /api/deals`).
- **Consignes** (`instructions` de la demande + `settings.plannerInstructions`) — lues par un parseur français
  déterministe (`weeks/constraints.ts`), avec ou sans IA, et appliquées comme des **règles** :
  - comprises : protéines (viande, porc, bœuf, poulet/volaille, agneau, poisson, fruits de mer, œufs, « viande
    ou poisson »), régimes (végétarien, végan, « un repas sans viande »), légumes, types de plat (soupe, salade,
    pizza, pâtes, gratin, raclette…), mots d'ingrédients des recettes du foyer (« pas de champignons »), temps
    (« rapide », « rien de long », « max 30 min »), budget (« petit budget » ⇒ mode économies), restes (« un
    plat à base de restes », « pas de restes »), repas à l'extérieur / libre (« resto samedi soir ») ; créneaux :
    jours, midi/soir/petit-déjeuner, « en semaine », « le week-end », « tous les jours », « à chaque repas »,
    « sauf le lundi », « du lundi au jeudi », prénom (« pas de poisson pour Margaux » : seulement quand elle est
    présente) ; quantités : chaque repas du créneau, « deux fois », « une fois par jour cité » (« poisson le
    vendredi »), « pas plus de deux fois » ; négations (« pas de », « sans », « jamais », « ne … plus »), « moins
    de » / « éviter », « plus de » / « plutôt », « pas de pâtes deux jours de suite » ; fautes courantes et
    absence d'accents tolérées ;
  - application (heuristique) : interdiction ⇒ recettes exclues ; exigence ⇒ candidats filtrés (repas
    désignés et répartis pour « poisson le vendredi » ou « poulet deux fois », recettes rares réservées aux
    repas qui en ont besoin) ; en dernier recours, une recette déjà au menu revient (la moins utilisée puis la
    moins récente, jamais la veille, le jour même ni le lendemain), sinon les restes de la veille, sinon
    l'exigence la moins prioritaire est relâchée ; temps, espacement et limites sont levés seulement s'ils
    vident la liste ; préférences / « à éviter » = bonus / malus ; plat demandé absent des recettes ⇒ repas noté
    tel quel (`titleOverride`, ex. « Raclette ») ; jamais d'entorse aux allergies et régimes des présents ;
  - priorités : consignes de la semaine > consignes permanentes, puis la plus précise (« végétarien le lundi »
    l'emporte sur « viande à chaque repas » le lundi) ;
  - Gemini : section « Consignes à respecter strictement » + règles par repas (« consignes : viande
    obligatoire ; interdit : porc ; 30 min maximum ») ; sa réponse est **vérifiée** : repas non conformes,
    quantités non tenues, limites dépassées ou pâtes deux jours de suite ⇒ refusés (« consigne non respectée »)
    et recalculés par l'heuristique ;
  - `generationNotes` : explications (« « viande à chaque repas » : 7 recettes avec viande pour 14 repas, 7
    plats reviennent une deuxième fois (jamais deux jours de suite) — ajoutez des recettes avec viande pour plus
    de variété. », « « végétarien le lundi » l'emporte sur « viande à chaque repas » pour 2 repas. ») puis
    « Consignes comprises : viande à chaque repas ; rapide le mercredi. » et « Consigne non comprise : « … » »
    (avec Gemini : « Transmis tel quel à l'assistant (sans vérification automatique) : « … ». ») ; note du repas
    répété : « Déjà au menu lundi midi : plat servi une deuxième fois pour respecter « viande à chaque repas ». » ;
  - réponse : `understoodInstructions` (résumés) et `ignoredInstructions` (texte saisi) — champs de la réponse
    de génération uniquement (pas de `GET /weeks/:start`).
- Les repas remplis repassent `planned` (note = justification). Événements `menu_generated` (`economy`,
  `understoodInstructions`, `ignoredInstructions` en plus) (et
  `recipe_created` pour chaque nouvelle recette ; rapprochements produits et photo automatique
  — `autoRecipeImages` — en tâche de fond).

### Repas

- `PATCH /api/meals/:id` : `recipeId` (recette du foyer ; une recette archivée ne peut pas être planifiée)
  ⇒ `kind: 'recipe'` ; `kind` autre que `recipe` ⇒ recette retirée (`400` si `recipeId` est aussi fourni) ;
  `kind: 'leftovers'` : `leftoversOfMealId` (repas-recette plus tôt dans la même semaine, `400` sinon), absent
  = repas-recette précédent (au plus la veille), `null` = aucun ; `titleOverride` (≤ 120), `guests` (0–50),
  `servingsOverride` (0,25–100, arrondi au quart, `null` = calcul), `locked`, `note` (≤ 500). Changer le contenu
  d'un repas « non cuisiné » le replanifie (`planned`). **« Replanifier ce repas »** : `status: 'planned'` (seule
  valeur acceptée, `400` sinon) rouvre explicitement un repas cuisiné ou non cuisiné : statut `planned`,
  `cookedAt`, `skippedReason` et `skippedAction` effacés, recette conservée (avec `recipeId: null`, il redevient
  « à planifier ») ; les ingrédients déjà mis au placard par une annulation y restent ; sans effet sur un repas
  déjà prévu.
- `POST /api/meals/:id/swap` (repas `planned`, sinon `409`) : recettes du foyer compatibles avec les présents
  et adaptées au créneau, hors recette actuelle, classées selon `mode` — `other` (score de l'heuristique),
  `cheaper` (coût par portion **promotions de la semaine déduites** inférieur à celui du plat actuel ; raison
  « 1,90 € la portion au lieu de 4,50 €, grâce aux promos (lardons fumés). » ; l'idée Gemini reçoit alors les
  promotions), `faster` (temps total inférieur), `healthier` (kcal, légumes, soupe,
  salade, poisson…), `use_expiring` (produits du placard à DLC proche) — puis complétées si besoin ; une recette
  déjà prévue ailleurs dans la semaine n'est proposée qu'en dernier recours (raison « Déjà prévue mardi soir
  cette semaine. »). + 1 idée Gemini (`draft`, non enregistrée, label `week.swap`) si l'IA est configurée.
  `reason` en français (« Prête en 25 min (au lieu de 55 min). », « 1,20 € la portion au lieu de 2,10 €. »),
  `estimatedCostCents` = coût par portion × portions. Pour appliquer : `PATCH /api/meals/:id { recipeId }`,
  ou `POST /api/recipes` (brouillon) puis `PATCH`. Limité à 20 demandes par minute et par adresse IP.
  **Consignes** : celles de la dernière génération complète de la semaine (événement `menu_generated`), les
  consignes permanentes (`settings.plannerInstructions`) et `instructions` sont appliquées — recettes interdites
  jamais proposées, recettes conformes aux exigences du repas (« viande à chaque repas », temps max, exigence
  tenue par le plat actuel comme « poisson le vendredi ») en premier ; une recette hors consigne n'arrive qu'en
  dernier recours, avec la raison « Ne respecte pas la consigne « … ». » ; l'idée Gemini est vérifiée de même.
  `nutrition` (facultatif, `MealNutrition` d'une portion adulte de la recette proposée) : quand il est absent, le
  front lit `RecipeDetail.nutritionPerServing` (recette du foyer) ou `draft.nutritionPerServing` (idée Gemini).
  **Échange en un clic (front, page Semaine)** : les filtres rapides envoient `mode` + `instructions` —
  « Au hasard » `other`, « Moins cher » `cheaper`, « Plus rapide » `faster`, « Plus léger » `healthier`,
  « Utiliser le placard » `use_expiring`, « Avec viande » `other` + « viande <jour> <midi|soir|matin> »,
  « Végétarien » `other` + « végétarien <jour> <midi|soir|matin> » (consigne datée : plus précise que les
  consignes de la semaine, elle l'emporte sur « viande à chaque repas »). Les propositions du jour et du
  lendemain sont préchargées (cache 10 min, clé `['meal-swap', mealId, contenu, mode, instructions]`) ;
  l'adoption est optimiste et « Annuler » rétablit l'ancien contenu via `PATCH /api/meals/:id`.
- `POST /api/meals/:id/cooked` : `true` → `cooked` + `cookedAt` (événement `meal_cooked`) ; `false` → `planned`.
  `400` pour un repas sans recette, à l'extérieur ou libre ; `409` pour un repas « non cuisiné ».
- `POST /api/meals/:id/skip` (« prévu mais pas cuisiné », repas `planned` avec recette ; `409` sinon) :
  - `postpone` : le repas passe `skipped` / `postponed` (raison notée, recette gardée pour l'historique, coût
    `null`) ; la recette va sur `targetDate`/`targetSlot` (défaut : lendemain, même créneau), **après** le repas
    d'origine, dans cette semaine ou la suivante (`400` sinon), créneau créé si besoin (`movedTo`, note « Reporté
    du mardi soir (raison). »). Créneau cible occupé par une recette : la recette qui s'y trouvait est **décalée**
    au premier repas « à planifier » suivant (même créneau d'abord, cette semaine ou la suivante : `displaced`) ;
    `409` si aucun créneau libre, si la cible est verrouillée, déjà passée, ou prévue en restes / à l'extérieur.
  - `cancel` : `skipped` / `cancelled` ; sauf `addToPantry: false`, les ingrédients de la recette à l'échelle
    des portions (hors produits de base, facultatifs et eau) vont au placard (`pantryItemsCreated`,
    `addedVia: 'skipped_meal'`) : rayons frais (fruits et légumes, crèmerie, boucherie, poissonnerie,
    charcuterie-traiteur) au frigo avec une DLC estimée à J+3, fromages au frigo, surgelés au congélateur,
    le reste au placard sans date ; quantités arrondies (demi-unité supérieure pour ce qui se compte).
  - Dans les deux cas, les repas « restes » qui dépendaient de ce plat redeviennent « à planifier ».
    Événement `meal_skipped` (`action`, `reason`, cible) — base des taux « souvent sauté » du planificateur.
- `POST /api/meals/:id/feedback` : `rating` 1–4, `comment` (≤ 500), `personId` (du foyer, sinon `404`). Un avis
  par personne (ou par compte sans personne) et par repas : le suivant remplace le précédent. Recette évaluée :
  celle du repas (ou du plat d'origine pour des restes). Note 4 sur une recette sans fréquence ⇒
  `frequency: 'often'` ; note 1 ⇒ fait de mémoire « Léa n'a pas aimé « Lasagnes » (trop salé). » (`source:
  'feedback'`, catégorie `preference`, « Le foyer » sans personne, sans doublon). Événement `meal_feedback`.
- `POST /api/meals/move` : déplace le contenu (recette, type, titre, note, verrou) d'un repas `planned` vers
  `toDate`/`toSlot` (n'importe quelle semaine, créneau créé si besoin) ; cible occupée ⇒ **échange** ; invités
  et forçage des portions restent attachés au créneau. Cible cuisinée ou non cuisinée → `409`. Les restes
  suivent leur plat (lien retiré s'il n'est plus cohérent). Renvoie la semaine du repas d'origine. Événement
  `meal_moved`.

### Absences

- `POST /api/absences` : `personIds` (1 à 50, du foyer, sinon `404`), `startDate` ≤ `endDate` (un an au plus),
  `slots` (défaut : les trois), `note` (≤ 200) ⇒ une absence par personne (événement `absence_added`).
- `GET /api/absences` : absences qui chevauchent [`from`, `to`] (défaut : celles qui se terminent au plus tôt
  il y a 30 jours), triées par date.
- Services réutilisables (`modules/weeks`) : `getWeekDetail`, `buildWeek`, `getMealDto`, `ensureWeek`
  (`service.ts`) ; `presentPersons`, `computeServings`, `resolveServings`, `mealWarnings`, `loadAttendance`
  (`attendance.ts`) ; `planWeekHeuristic` (`heuristic.ts`) ; `generateWeek`, `loadPlanningData` (`planner.ts`).

## Courses — module `shopping`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/shopping/lists` | query `ShoppingListsQuery` (`status?`, `limit?` 1–100, défaut 30) → `ShoppingListSummary[]` |
| GET | `/api/shopping/lists/current` | → `ShoppingListDetail` (liste active, créée si besoin) |
| GET | `/api/shopping/lists/:id` | → `ShoppingListDetail` |
| POST | `/api/shopping/lists/from-week/:start` | `GenerateListRequest` → `ShoppingListDetail` |
| POST | `/api/shopping/lists/:id/items` | `AddShoppingItemRequest` → `ShoppingItemDto` (`201` ; `200` si fusionné avec une ligne existante) |
| PATCH | `/api/shopping/items/:id` | `UpdateShoppingItemRequest` → `ShoppingItemDto` |
| POST | `/api/shopping/items/:id/adopt-promo` | `AdoptPromoRequest` (facultatif : `productId?`) → `ShoppingItemDto` (`409` sans promotion avantageuse) |
| DELETE | `/api/shopping/items/:id` | → `204` |
| POST | `/api/shopping/lists/:id/complete` | `CompleteListRequest` → `ShoppingListDetail` (+ `completion`) |
| GET | `/api/shopping/lists/:id/export` | query `format` = `txt` (défaut) \| `csv` → fichier texte (`attachment`) |
| POST | `/api/shopping/missing` | `ReportMissingRequest` → `ReportMissingResponse` (30 appels/min) |
| GET | `/api/shopping/recurring` | → `RecurringItemDto[]` |
| POST | `/api/shopping/recurring` | `RecurringItemInput` → `RecurringItemDto` (`201`) |
| PATCH | `/api/shopping/recurring/:id` | `Partial<RecurringItemInput>` → `RecurringItemDto` |
| DELETE | `/api/shopping/recurring/:id` | → `204` |

Validation stricte (clé inconnue → `400`, messages en français). Liste, article, récurrent, repas ou produit
personnel d'un autre foyer → `404` ; `:id` non UUID ou date invalide → `400`.

### Listes (`ShoppingListDetail`)

- **Une seule liste active par foyer** (index unique) : `GET /current` la crée si besoin, titre « Courses du 28 déc. »
  (date du jour, « 1er » pour le premier du mois). La génération depuis une semaine renomme un titre automatique
  en « Courses de la semaine du 4 janv. ». Une liste terminée (`done`) n'accepte plus d'ajout (`409`) ; la
  prochaine lecture de `/current` crée une nouvelle liste.
- `items` triés par rayon (ordre de parcours `RayonRef.order`) puis libellé ; `byRayon` = rayons présents, dans
  le même ordre, avec `count`, `estimatedCents`, `checkedCount`.
- Totaux (centimes, articles sans prix comptés 0) : `estimatedCents`, `foodEstimatedCents`, `nonFoodEstimatedCents`,
  `checkedEstimatedCents` (déjà dans le caddie), `unpricedCount`.
- `budgetCents` : budget de la semaine liée, sinon budget hebdomadaire du foyer ; `weekEstimatedCostCents` : coût
  estimé des repas de la semaine liée (hors repas reportés) ; `actualCents` : montant du ticket (dépense rattachée
  à la liste) ; `generatedAt` et `lastGeneration` (`ShoppingGenerationInfo`, voir ci-dessous).
- **Prix** : une liste **active** est rechiffrée à chaque lecture avec les prix courants du catalogue (source
  préférée du foyer) ; une liste terminée garde les prix du jour des courses. `priceCents` = prix d'un
  conditionnement, remise immédiate active déduite (`effectivePriceCents`) ; `estimatedCents` = paquets × prix,
  remise par lot (« BRI : 6,42 € / 2 UVC ») appliquée aux lots complets. Produit indisponible → `null`.
- `ShoppingItemDto.usedFor` : repas liés (date, créneau, titre courant), triés ; `checkedAt` : heure de la coche ;
  `recurringItemId` : article récurrent d'origine.
- **Restes** (lignes « menu ») : `leftoverCents` = valeur de ce qui restera après les repas de la semaine (paquets ×
  contenance − besoin, part du montant payé ; `0` s'il ne reste rien à 8 % d'un paquet près, absent si l'achat ou le
  besoin n'est pas chiffrable), `leftoverText` (« 400 g resteront au placard ») ; total `leftoverEstimatedCents`
  (toute liste). C'est ce qui est rangé au placard à la fin des courses (même calcul).
- **Promotions** (liste **active** seulement, prix du jour) : `promoSavingsCents` = économies déjà comprises dans le
  total grâce aux promotions actives des produits de la liste (prix habituel, sinon prix en rayon, × paquets − montant
  payé ; baisse de prix et remise immédiate, pas le ticket E.Leclerc crédité sur la carte) ;
  `ShoppingItemDto.promoAlternative` (ligne « menu » non cochée) = produit **équivalent** (mêmes règles que le
  rapprochement : même produit demandé, pas de variante non demandée) en promotion active (baisse de prix, remise
  immédiate, ticket E.Leclerc) qui couvre le **même besoin** pour au moins 0,10 € de moins en caisse — la plus forte
  économie : `{ product, savingCents, reason }` (« Remise immédiate de 34 % en caisse jusqu’au 3 janv. : 1 paquet pour
  2,10 € au lieu de 3,29 €. ») ; `possibleSavingsCents` = somme des `savingCents`. Proposée aussi pour un lien
  confirmé par le foyer (si son produit fait partie des équivalents) : c'est une suggestion, jamais appliquée seule.
- `GET /shopping/lists` : liste active d'abord, puis plus récentes (`completed_at`, sinon création).

### Génération depuis le menu (`POST /shopping/lists/from-week/:start`)

`:start` = n'importe quel jour (ramené au lundi ; la semaine est créée si absente). Fonction pure testée :
`consolidateShopping` (`modules/shopping/consolidate.ts`).

- **Repas pris en compte** : `planned`, `kind: 'recipe'`, avec recette, portions > 0 (portions de la semaine :
  présents, invités, forçage, **plus** les portions des repas « restes » rattachés) et **à venir** (date ≥ aujourd'hui,
  sauf `includePastMeals: true`). Repas cuisinés, non cuisinés (`skipped`), restes, sorties et repas libres ignorés.
  Ingrédients à l'échelle des portions (`getScaledIngredientsBatch` du module recettes).
- **Exclusions par défaut** : produits de base (`pantryStaple` : sel, poivre, huile, épices… — `includeStaples: true`
  pour les ajouter), ingrédients facultatifs (`includeOptional: true`), eau du robinet (jamais). Leurs noms sont
  dans `lastGeneration.skippedStaples` / `skippedOptional`.
- **Regroupement** : par produit associé (lien ingrédient → produit), sinon par clé d'ingrédient. Quantités
  additionnées dans l'unité de base (`domain/units.ts`) : g ↔ ml (densité 1), pièce ↔ g avec le poids d'une pièce
  (valeur de la recette, estimation par ingrédient, sinon taille d'un élément du produit) ; regroupement dans l'unité
  du conditionnement du produit. Unités incompatibles (pièces sans poids connu et grammes) → **lignes séparées**.
  Un ingrédient sans quantité rejoint la ligne chiffrée du même ingrédient (sinon ligne sans quantité).
- **Placard** (`subtractPantry`, défaut `true`) : articles **disponibles** (DLC dépassée exclue, DDM conservée) de
  même clé d'ingrédient ou de même produit, date la plus proche d'abord, avec conversion d'unités. Le besoin est
  réduit d'autant (un article n'est jamais compté deux fois) ; la ligne disparaît si le reste est ≤ 8 % du besoin, ou
  si l'article du placard n'a pas de quantité. Unités non convertibles : article ignoré. Détail dans
  `lastGeneration.pantry` (`fully` : ligne retirée).
- **Produit acheté** (prix de caisse réaliste) : les ingrédients sont regroupés par le produit **lié** (lien
  ingrédient → produit : le moins cher au kilo, qui sert à **estimer une portion** — coût des recettes inchangé). Si
  aucun lien de la ligne n'est **confirmé** par le foyer, la ligne achète, parmi les produits **équivalents** du lien
  (`rankCandidates` de `recipes/matching.ts` : même produit demandé, pas de variante non demandée, prix au kilo
  plausible ; le produit lié doit en faire partie), celui qui **coûte le moins en caisse** pour couvrir le besoin de
  la semaine (paquets × prix payé : remise immédiate et remise par lot comprises) ; à ±5 % près, le moins cher au kilo
  l'emporte (`modules/shopping/purchase.ts`). Ex. : 600 g de pommes de terre → sac de 1 kg à 1,49 € plutôt que
  2,5 kg à 2,99 € ; 1,2 kg → le sac de 2,5 kg (2,99 € contre 2 × 1,49 €). Un besoin **compté en pièces** (« 1 poulet »)
  prend le poids d'une pièce propre à chaque produit (poulet entier de 1,3 kg = 1 paquet, pas un carton de 10 kg).
  Un lien confirmé est toujours acheté tel quel. Produit lié non chiffrable (sans contenance) : conservé.
  **Préférences de qualité** du foyer (`settings.quality`, défaut `equilibre`) : les équivalents sont marqués des
  préférences (`findEquivalentProducts`) et `choosePurchase` minimise « montant en caisse / (1 + bonus) » (bonus :
  voir « Qualité des produits », catalogue) ; un bonus positif est ignoré si le produit coûte plus de **6 €**
  (préférence générale) ou **15 €** (bio, Label Rouge, MDD demandés) de plus que le moins cher pour la ligne ; à 5 %
  près, le plus fort bonus puis le moins cher au kilo. Sans préférences (`prix`), le choix est celui du prix seul.
  Mesure (stack de dev, vrai catalogue de Belfort, 4 personnes, 14 repas, 46 lignes) : `prix` 127,83 € (6 premiers
  prix, 1 bio) ; `equilibre` 127,87 € ; `equilibre` + bio fruits et légumes 128,27 € ; `qualite` 134,99 € (1 premier
  prix, 8 bio, 3 haut de gamme) ; `qualite` + bio F&L + Label Rouge + sans premier prix 135,99 € (0 premier prix).
- **Raison du choix** (`ShoppingItemDto.choiceReason`, lignes « menu ») : « Le moins cher pour 600 g », « Le moins
  cher au kilo pour 1,2 kg (+0,05 €) », « Bio, comme vous le préférez pour les fruits et légumes (+0,60 €) »,
  « Label Rouge, comme vous le préférez pour les viandes et volailles (+3,50 €) », « Fermier, à défaut de Label
  Rouge (+2,50 €) », « Marque Repère, comme vous le préférez (+0,10 €) », « Premier prix écarté, comme vous le
  préférez (+0,10 €) », « Bio plutôt que le premier prix, comme vous le préférez (+0,50 €) », « Qualité
  privilégiée : AOP/IGP (+1,20 €) », « Mieux que le premier prix pour 0,03 € de
  plus », « Le moins cher pour 1 kg (le bio coûtait 2,70 € de plus) », « Seul produit équivalent trouvé (pas de
  version bio disponible) » ; lien confirmé : « Votre produit pour cet ingrédient » (`CONFIRMED_CHOICE_REASON`).
  Calculée par `choosePurchase` (`PurchaseOption.reason`) et enregistrée dans `purchase_info.choiceReason`
  (`readPurchaseInfo`). Absente des lignes saisies à la main et des lignes générées avant ce champ.
- **Ligne « menu »** : `neededQty`/`baseUnit` = besoin restant ; `packages` = `packagesFor` (tolérance 8 %, produit
  vendu à la pièce = 1 pièce), sinon 1 ; `quantityText` lisible : « 2 paquets · 750 g nécessaires (250 g au placard) »,
  « 1 paquet · 11 gousses nécessaires », « 3 pièces · 3 poivrons nécessaires » (besoin exprimé dans l'unité de la
  recette quand elle est commune : gousses, c. à soupe, pièces accordées au nom, arrondies à l'unité supérieure
  au-delà d'une) ; `label` = nom d'ingrédient le plus fréquent ; `rayon`/`isFood` du produit, sinon indication de
  la recette (`rayonHint`), sinon mots-clés du nom (`rayonFromLabel`), sinon `autre`.
- **Régénération** (`replaceMenuItems`, défaut `true`) : chaque nouvelle ligne reprend la ligne « menu » de **même
  clé** (produit ou ingrédient + unité de base ; à défaut même ingrédient et même unité) en **conservant son id, sa
  coche et sa note** ; les lignes « menu » non cochées disparues sont supprimées, les **cochées sont gardées**
  (déjà achetées) ; les lignes manuelles, vocales, récurrentes et « manque » ne sont jamais touchées.
  `replaceMenuItems: false` : les besoins sont **ajoutés** aux lignes « menu » non cochées de même clé (paquets
  recalculés), les autres lignes sont créées (pour regrouper deux semaines).
- **Articles récurrents** (`includeRecurring`, défaut `true`) : actifs et dus pour la semaine (`last_added_week` absent
  ou ≥ `everyNWeeks` semaines avant `:start`) → ligne `source: 'recurring'` (sauf si la liste en contient déjà une
  pour cet article) ; `lastAddedWeek` passe à `:start` (jamais en arrière).
- La liste est rattachée à la semaine (`weekStartDate`), `generatedAt`/`lastGeneration` mis à jour. Événement
  `list_generated` (`listId`, `weekStart`, `itemCount`, `menuItemCount`, `mealCount`, `estimatedCents`,
  `recurringAdded`, `pantryCovered`). Une semaine sans repas à venir donne `mealCount: 0` (lignes « menu » non cochées
  retirées).

### Articles

- `POST /lists/:id/items` (liste active, sinon `409`) : `productId` (produit visible du foyer — alimentaire ou non :
  bazar, hygiène, entretien… — sinon `404`) **ou** `label` (1–120, espaces normalisés, majuscule initiale ; libellé du
  produit par défaut) ; `quantityText` (≤ 80), `packages` (1–99, défaut 1), `note` (≤ 300), `source` (`manual` défaut,
  `voice`, `missing`, `recurring` ; `menu` → `400`), `rayon`/`isFood` (sinon ceux du produit, sinon devinés du
  libellé : « ampoules » → maison & bazar, « liquide vaisselle » → entretien ; inconnu → `autre`, non alimentaire).
  Une ligne **non cochée hors menu** du même produit (ou, sans produit, de même libellé) est **complétée** (paquets
  additionnés, plafonnés à 99) au lieu d'être dupliquée → `200`. `clientOpId` (facultatif, 1–100 caractères :
  identifiant de l'opération de la file hors ligne) : un second envoi avec le même identifiant pour la même liste
  n'ajoute rien et renvoie l'article ajouté ou complété la première fois (`200`, même si la liste est terminée depuis) ;
  `409` si cet article a été supprimé depuis (table `shopping_item_ops`, migration 081).
- `POST /items/:id/adopt-promo` (ligne « menu » non cochée d'une liste active, sinon `409`) : la ligne passe au produit
  de `promoAlternative` (ou au produit `productId`, s'il est lui aussi une promotion équivalente plus avantageuse ;
  sinon `409`) : produit, rayon, paquets, prix et quantité recalculés pour le même besoin. Le produit devient le lien
  de l'ingrédient en **non confirmé** (`source: 'auto'` : une prochaine génération le garde tant qu'il reste le moins
  cher en caisse) ; un lien **confirmé** par le foyer n'est pas remplacé (la génération suivante revient à son produit
  et repropose la promotion). Plus d'alternative (promotion terminée, prix changés) → `409`.
- `PATCH /items/:id` : `checked` (`checkedAt` = maintenant / effacé), `packages` (1–99 ; prix et texte des lignes « menu »
  recalculés), `label`, `quantityText` (remplace le texte calculé d'une ligne « menu »), `note`, `rayon`, `isFood`,
  `productId` (`null` retire le produit et le prix ; un autre produit : rayon, prix et paquets d'une ligne « menu »
  recalculés, libellé suivi s'il était celui de l'ancien produit). `rememberProduct` (défaut `true` pour une ligne
  « menu ») : le produit devient le lien de l'ingrédient (`source: 'user'`) pour les recettes et les prochaines listes.
- Modifier ou supprimer reste possible sur une liste terminée (correction de l'historique).

### Fin des courses (`POST /lists/:id/complete`)

Liste active uniquement (`409` sinon). `actualTotalCents` (1 – 10 000 000) → dépense (`createExpense`, date du jour,
rattachée à la semaine de la liste, `listId`) ; `moveToPantry: true` → articles **alimentaires cochés** au placard
(`addedVia: 'shopping'`, quantité achetée = paquets × contenance, sinon besoin — pour une ligne « menu », seulement le
**reste** après les repas prévus, `leftoverCents`/`leftoverText` : le besoin des repas est réputé mangé ; surgelés au congélateur, crèmerie,
fromages, viandes, poissons, traiteur au frigo, fruits et légumes selon le produit, le reste au placard ; sans date) ;
`carryOverUnchecked: true` → les articles non cochés sont recopiés sur une nouvelle liste active. Réponse : la liste
terminée + `completion` (`expenseId`, `pantryItemsCreated`, `carriedOver`). Événement `list_completed` (`listId`,
`weekStart`, `itemCount`, `checkedCount`, `estimatedCents`, `checkedEstimatedCents`, `actualTotalCents`, `expenseId`,
`pantryCount`, `carriedOver`).

### Export (`GET /lists/:id/export`)

`Content-Disposition: attachment; filename="kourses-courses-2027-01-04.txt"` (lundi de la semaine liée, sinon date de
création) ; `Cache-Control: no-store`.
- `txt` (`text/plain; charset=utf-8`) : titre, « Menu de la semaine du 4 au 10 janvier · 23 articles · 87,40 € estimés »,
  rayons dans l'ordre de parcours (« 🥕 Fruits & légumes »), une ligne par article « ☐ Penne [PENNE RIGATE 500G] —
  1 paquet · 400 g nécessaires — 1,29 € · note » (« ☑ » si coché), puis total estimé (alimentaire / non alimentaire),
  articles sans prix, budget, articles déjà cochés, ticket.
- `csv` (`text/csv; charset=utf-8`, BOM UTF-8, séparateur `;`, fins de ligne CRLF) :
  `rayon;article;quantité;paquets;prix unitaire;total;coché` — montants « 1,29 » sans symbole, `oui`/`non`, champs
  contenant `;`, `"` ou un retour à la ligne entre guillemets.

### « Il manque… » (`POST /shopping/missing`)

- `label` ou `productId` obligatoire (`400`), `note`, `mealId` (repas du foyer, sinon `404`). Sans `productId` : produit
  rapproché (lien ingrédient → produit du foyer, sinon meilleur candidat `findProductCandidates` de score ≥ 0,5).
- Ajouté à la **liste active** (`source: 'missing'`) sauf si une ligne non cochée hors menu du même produit ou du
  même libellé existe (`alreadyListed: true`, note complétée). Les articles **disponibles** du placard de même produit
  ou de même clé passent « utilisé » (`pantryItemsUsed`, événements `pantry_used`). Événement `item_missing`
  (`label`, `itemId`, `listId`, `productId`, `mealId`, `alreadyListed`, `pantryItemIds`).
- Avec `mealId` et un article **alimentaire** : `suggestions` — d'abord 1 à 3 remplacements (`kind: 'substitute'`) :
  Gemini (label `shopping.substitute` : recette, ingrédients, quantité manquante, personnes présentes avec allergies
  et régimes, placard, contexte du foyer) si configuré, sinon ou en cas d'échec table de remplacements courants
  (crème fraîche → yaourt grec / lait + beurre, beurre → huile, œufs → compote ou fécule selon l'usage — pâtisserie ou
  cuisine —, lait → eau + crème…) filtrée selon les allergies et régimes des présents ; ingrédient facultatif de la
  recette signalé ; puis jusqu'à 3 autres recettes du foyer (`kind: 'other_recipe'`, `recipeId`) sans cet ingrédient,
  compatibles avec les présents et adaptées au créneau, classées par ingrédients déjà au placard, favoris, fréquence et
  rapidité (« Plutôt « Omelette » : sans crème fraîche, prête en 15 min, 3 ingrédients déjà à la maison. »).
  `suggestionsSource` : `gemini` \| `heuristic` (`null` sans repas ou pour un article non alimentaire).

### Articles récurrents (`/shopping/recurring`)

- `POST` : `label` (sinon libellé du produit) ou `productId` obligatoire ; `packages` 1–99 (défaut 1), `everyNWeeks`
  1–52 (défaut 1), `rayon`/`isFood` (sinon produit, sinon devinés du libellé), `active` (défaut `true`).
- `PATCH` : champs facultatifs ; `productId: null` retire le produit ; un nouveau produit impose son rayon sauf `rayon`
  fourni. `DELETE` : les lignes déjà ajoutées restent (lien `recurringItemId` effacé).
- `RecurringItemDto.nextDueWeek` : lundi du prochain ajout (`lastAddedWeek` + `everyNWeeks` semaines, au plus tôt la
  semaine en cours ; semaine en cours si jamais ajouté) ; `null` si désactivé. Liste : actifs d'abord, puis libellé.
- Services réutilisables (`modules/shopping/service.ts`) : `getOrCreateActiveList`, `getListDetail`, `generateFromWeek`,
  `addItem`, `updateItem`, `adoptPromo`, `reportMissing`, `completeList`, `loadPantryStock`, `isRecurringDue`, `nextDueWeek` ;
  `consolidate.ts` : `consolidateShopping`, `finalizeLine`, `linePrice` ; `purchase.ts` (pur) : `choosePurchase`,
  `purchaseOption`, `promoAlternative`, `promoSavingCents`, `leftoverBase` ; `recipes/matching.ts` : `rankCandidates`,
  `findEquivalentProducts` ; `export.ts` : `shoppingListToText`,
  `shoppingListToCsv` ; `substitutes.ts` : `heuristicSubstitutes`, `rankOtherRecipes`.

### Front (`api/queries/shopping.ts`)

- Lecture : `useCurrentList()` (`qk.shoppingCurrent()`, affichée aussitôt depuis le dernier instantané local au
  lancement hors ligne), `useList(id)` (`qk.shoppingList(id)`), `useLists(query)` (`qk.shoppingLists()` + query),
  `useRecurring()` (`qk.recurring()`), `useShoppingSync()` (état de la file : `pending`, `syncing`, `stalledSince`,
  `itemIds`).
- Articles **optimistes et hors ligne** : `useAddItem()` (`{ listId, body, product? }`, fusion avec une ligne
  identique non cochée comme le serveur), `useUpdateItem()` (`{ id, patch, product? }` : coche instantanée, paquets,
  libellé, note, produit), `useDeleteItem()` (`id`). Ils passent par une file persistée (`localStorage`,
  `features/shopping/sync.ts`) : appliquée au cache tout de suite, envoyée dans l'ordre, rejouée au retour du réseau
  (`onlineManager` de TanStack Query), au retour sur l'onglet, à intervalle croissant ou au lancement suivant. Les
  lectures superposent les modifications encore en file ; un refus du serveur (`4xx`) abandonne la modification avec un
  toast et relit la liste. Résultat : `{ status: 'synced', item? }` ou `{ status: 'queued' }` (hors ligne). La file est
  liée au foyer connecté (abandonnée si un autre foyer se connecte sur l'appareil). Chaque ajout part avec
  `clientOpId` = identifiant de l'opération en file : un renvoi après une réponse perdue renvoie l'article déjà ajouté
  (pas de doublon) ; un ajout déjà tenté n'est plus modifié (les changements suivants deviennent des modifications
  distinctes, envoyées après lui).
- En ligne seulement (erreur `network` claire sinon) : `useGenerateList(defaultStart)` (`{ start?, ...GenerateListRequest }`,
  envoie d'abord les coches en attente), `useCompleteList()` (`{ listId, ...CompleteListRequest }`, refusé tant que des
  coches de la liste attendent le réseau), `useReportMissing()`, `useCreateRecurring()`, `useUpdateRecurring()`
  (optimiste), `useDeleteRecurring()`, `useAdoptPromo()` (`{ item, productId? }` → `POST /items/:id/adopt-promo` :
  la ligne passe aussitôt au produit en promotion — montant réduit de `savingCents`, paquets lus dans `reason` —, puis
  réponse du serveur et relecture de la liste ; annulé en cas de refus `409`). Export : `exportUrl(listId, 'txt' | 'csv')`,
  `fetchExportText(listId)`.
- Écran (`pages/ShoppingPage.tsx`, `features/shopping/*`) : le résumé distingue « À payer en caisse (estimé) »
  (`estimatedCents`, comparé au budget par la jauge) et « Coût des repas de la semaine » (`weekEstimatedCostCents`),
  « dont X € de produits qui resteront au placard » (`leftoverEstimatedCents`, info-bulle) et explique l'écart quand
  les restes pèsent (≥ 5 € ou ≥ 10 % du montant) ; « −X € grâce aux promos » (`promoSavingsCents`) ; bons plans
  (somme des `promoAlternative.savingCents` des lignes non cochées = `possibleSavingsCents`) avec « Voir les bons plans »
  (filtre sur ces lignes, figé à l'ouverture). Ligne : prix habituel barré (`promo.regularPriceCents`, sinon
  `priceCents`, × paquets) pour une baisse de prix ou une remise immédiate active, encart « En promo : … · économisez
  X € » + « Prendre », reste « 1,9 kg restera au placard · ~0,80 € » (`leftoverText`, `leftoverCents` ≥ 0,10 €). Fin des
  courses : « Ranger les produits au placard » précise que seuls les restes des articles du menu y vont.
- Invalidations : génération → courses, récurrents, semaines, historique ; fin des courses → courses, placard,
  statistiques, dépenses, historique, semaines ; « il manque » → courses, placard, statistiques, historique ;
  remplacement de produit mémorisé (`rememberProduct`) → recettes, correspondances d'ingrédients, semaines.

## Placard / DLC — module `pantry`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/pantry` | query `status?` (`available` défaut \| `used` \| `thrown` \| `all`), `location?`, `limit?` (≤ 500) → `PantryItemDto[]` |
| GET | `/api/pantry/expiring` | query `days?` (0–60, défaut 3) → `PantryItemDto[]` |
| GET | `/api/pantry/stats` | query `from?`, `to?` (défaut : mois en cours) → `PantryStats` |
| POST | `/api/pantry` | `PantryItemInput` → `PantryItemDto` |
| POST | `/api/pantry/bulk` | `{ items: PantryItemInput[] }` (1 à 100) → `PantryItemDto[]` |
| PATCH | `/api/pantry/:id` | `UpdatePantryItemRequest` → `PantryItemDto` |
| DELETE | `/api/pantry/:id` | → `204` |
| POST | `/api/pantry/parse` | JSON `PantryParseRequest` **ou** multipart `audio` (+ champ `text` facultatif) → `PantryParseResponse` (rien n'est enregistré) |

Règles :
- **Tri** : `available` → date limite croissante, articles sans date à la fin, puis libellé ; `used`/`thrown`/`all`
  → plus récemment consommés d'abord. `daysLeft` = jours entre aujourd'hui (Europe/Paris) et la date (négatif = dépassée).
- **`/expiring`** : articles **disponibles** datés au plus tard aujourd'hui + `days` (les dates dépassées sont incluses),
  date croissante.
- **Création** (`POST`, `bulk`) — validation stricte (clé inconnue → `400`) : `label` 1–120 caractères (espaces normalisés) ;
  `quantity` > 0 et ≤ 100 000 ; `unit` code d'unité du référentiel (défaut `piece` si une quantité est donnée, `null` sans
  quantité) ; `location` deviné d'après le libellé s'il est absent (surgelés → `congelateur`, épicerie sèche, conserves,
  pommes de terre… → `placard`, sinon `frigo`) ; `expiryDate` AAAA-MM-JJ (années 2000–2100) ; `expiryKind` par défaut
  `ddm` au placard, `dlc` ailleurs, `null` sans date ; `addedVia` défaut `manual` ; `dateText` (renvoyé par `/parse`) est
  accepté et ignoré. `ingredientKey` = clé d'ingrédient du libellé (même règle que les recettes) ; `quantityBase`/`baseUnit`
  via `toBase`. Ajout groupé **tout ou rien** (une ligne invalide → `400`, message `items.N.champ : …`).
- **Produit** : `productId` absent → rapprochement automatique (lien ingrédient → produit déjà choisi pour le foyer — par lui ou par Gemini — sinon
  meilleur candidat du catalogue alimentaire, cherché par le libellé et par le terme des recettes, si son score ≥ 0,55, sinon aucun) ; `null` → aucun produit ; un id → produit
  visible du foyer obligatoire (`404` sinon).
- **Modification** : champs facultatifs, `null` efface (`expiryDate: null` efface aussi `expiryKind` ; `quantity: null` efface
  l'unité). Un libellé qui change de clé relance le rapprochement produit (sauf `productId` fourni).
  `status` : `used` / `thrown` → `consumedAt` = maintenant + événement `pantry_used` / `pantry_thrown`
  (`payload` : `pantryItemId`, `label`, `ingredientKey`, `location`, `expiryDate`, `daysLeft`, `productId`) ; retour à
  `available` (« Annuler ») → `consumedAt` effacé et l'événement correspondant des 2 derniers jours supprimé.
- **Événement `pantry_added`** à chaque création (unitaire ou groupée) : `payload` `{ count, via[], items[{ pantryItemId,
  label, expiryDate, location }] }` (20 premiers articles).
- **`/stats`** (`PantryStats`) : `added` (créés), `used`, `thrown` (consommés pendant la période, jours de Paris), état actuel
  `available`, `expired` (date dépassée), `expiringSoon` (aujourd'hui à J+3), `byLocation`. `from > to` → `400`.
- **`/parse`** — « saisie rapide des DLC » (« Les yaourts périment le 5, le poulet à consommer avant mardi, le jambon jeudi ») :
  - avec Gemini (label `pantry.parse`) : prompt avec la date du jour et les 14 jours suivants datés ; Gemini renvoie pour chaque
    produit `label`, `quantity`/`unit` si dits, `location`, `expiryDate`, l'expression dite (`dateText`) et `expiryKind`.
    L'expression est ensuite **résolue par l'application** quand elle est comprise (règles ci-dessous), sinon la date de
    Gemini est gardée si elle est plausible (−1 an … +10 ans) ; `source: 'gemini'`, `notice: null` ;
  - texte sans Gemini (non configuré ou en échec) : **analyseur à règles** (séparateurs `,` `;` `.` retour à la ligne, « et »,
    « puis » ; une date dite après plusieurs produits liés par « et » vaut pour chacun) ; `source: 'rules'` et `notice`
    « analyse simplifiée… vérifiez chaque ligne » ;
  - audio sans Gemini → `503 gemini_unavailable` (« … écrivez vos produits et leurs dates au clavier ») ;
  - texte ≤ 4 000 caractères, vide → `400` ; 50 articles au plus ; `addedVia` = `voice` pour l'audio, `manual` pour le texte ;
    `transcript` = transcription (audio) ou texte reçu. Limite : 30 appels/minute.
- **Dates comprises** (`modules/pantry/dates.ts`, fonctions pures) : « le 5 » = prochain 5 du mois, aujourd'hui compris
  (le 28 décembre → 5 janvier) ; jour de la semaine (« mardi », « mardi prochain ») = le prochain, jamais aujourd'hui
  (« ce mardi » un mardi = aujourd'hui, « mardi en huit » = +7 jours) ; « aujourd'hui », « demain », « après-demain », « hier » ;
  « dans 3 jours », « d'ici une semaine », « dans huit jours » (7), « dans quinze jours » (14), « dans 2 mois », « J+2 » ;
  « fin de semaine » = dimanche qui vient ; « ce week-end » = samedi qui vient (aujourd'hui le week-end) ; « semaine
  prochaine » = lundi prochain ; « fin du mois », « début du mois prochain » ; « 5 janvier », « 1er février », « fin janvier »,
  « mi-janvier » ; numériques jour/mois « 05/01 », « 5.1 », « 05/01/27 », ISO ; DDM au mois « 12/2027 », « décembre 2028 »
  (dernier jour du mois). Sans année : année en cours, ou suivante si la date est passée depuis plus de 60 jours, ou
  précédente si elle est à plus de 305 jours. Les formules « DLC », « à consommer avant/jusqu'au », « périme le »… sont
  tolérées autour ; une quantité (« 1/2 litre », « 1.5 kg ») n'est jamais lue comme une date.
- Services réutilisables (`modules/pantry/service.ts`) : `createPantryItems(db, householdId, userId, inputs, { defaultVia })` (`db` ou transaction en cours ; `inputs` validés par `PantryItemInputSchema`)
  (ex. `skipped_meal`, `shopping`), `listPantry`, `listExpiring(db, householdId, days)`, `availablePantryKeys(db,
  householdId)` → `Map<ingredientKey, PantryItemDto[]>` (déduction de la liste de courses, planning), `pantryKey(label)`,
  `getPantryStats`.

## Mémoire, historique, stats, dépenses — module `memory`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/memory/facts` | query `MemoryFactsQuery` (`active?`, `personId?`, `category?`) → `MemoryFactDto[]` |
| POST | `/api/memory/facts` | `MemoryFactInput` → `MemoryFactDto` |
| PATCH | `/api/memory/facts/:id` | `Partial<MemoryFactInput>` → `MemoryFactDto` |
| DELETE | `/api/memory/facts/:id` | → `204` |
| POST | `/api/memory/suggest` | → `MemoryFactSuggestion[]` (≤ 6 propositions à valider ; 10 appels/min) |
| POST | `/api/memory/suggest/dismiss` | `DismissMemorySuggestionsRequest` → `204` |
| GET | `/api/history` | query `HistoryQuery` → `EventDto[]` |
| GET | `/api/stats` | query `weeks?` (1–52, défaut 12) → `StatsResponse` |
| GET | `/api/expenses` | query `ExpensesQuery` (`from?`, `to?`, `limit?`) → `ExpenseDto[]` |
| POST | `/api/expenses` | `ExpenseInput` → `ExpenseDto` |
| DELETE | `/api/expenses/:id` | → `204` |

Toutes les routes sont filtrées sur le foyer de la session (ressource d'un autre foyer → `404`, `:id` non UUID → `400`).

### Faits (« Ce que l'app sait de nous »)

- Lus par `buildHouseholdContext()` (faits **actifs**, 60 plus récents) et réinjectés dans chaque prompt Gemini.
- `GET` : tous les faits (actifs puis désactivés), plus récents d'abord ; filtres facultatifs.
- `POST` / `PATCH` — validation stricte (clé inconnue → `400`) :
  - `text` : 3 à 300 caractères après nettoyage (espaces normalisés, apostrophe droite) ;
  - `personId` : personne **du foyer** ou `null` (autre foyer / inconnue → `400`) ;
  - `category` : `preference` | `habit` | `constraint` | `health` | `kitchen` | `other` ; absente en création,
    elle est **devinée** d'après le texte (allergie → santé, four/robot → cuisine, « pas le temps »/budget →
    contrainte, jour de semaine/« souvent » → habitude, sinon préférence) ;
  - `source` (défaut `user`) : `user` | `voice` | `feedback` | `gemini` | `system` — renvoyer celle d'une
    proposition acceptée, `voice` pour « retiens que… » ;
  - `active` (défaut `true`) : un fait désactivé est conservé mais n'est plus envoyé à Gemini.
- Doublon (même personne, texte identique sans tenir compte de la casse, des accents ni de la ponctuation) → `409`
  (« Ce fait est déjà enregistré. » ou « … (désactivé) : réactivez-le plutôt. »).
- `POST` journalise `memory_added`. `PATCH` avec un corps vide renvoie le fait inchangé.
- `DELETE` est définitif ; le texte rejoint les propositions écartées (il ne sera plus reproposé).
  Supprimer une personne supprime ses faits.

### Propositions de faits (`POST /api/memory/suggest`)

Renvoie au plus **6** `MemoryFactSuggestion` (`text`, `personId`, `category`, `source`, `reason`) **nouvelles et non
redondantes** ; rien n'est enregistré : l'utilisateur valide chaque proposition (`POST /api/memory/facts` avec
`source` de la proposition) ou la refuse (`POST /api/memory/suggest/dismiss` `{ texts }`, 1 à 20 textes).

- **Avec Gemini** (label `memory.suggest`, `source: 'gemini'`) : contexte du foyer (prénoms uniquement), faits
  existants (actifs et désactivés), propositions refusées, indices calculés (ci-dessous) et les **60 derniers
  événements** du journal sous forme de phrases. Les sorties sont nettoyées : `personId` inconnu → `null`, catégorie
  invalide → devinée, textes hors 3–300 caractères écartés.
- **Sans Gemini** (non configuré ou en échec → repli, jamais de `503`) : règles simples (`source: 'system'`), par ordre :
  1. dernier avis 👎 (note 1) d'une personne sur une recette → « Léa n'aime pas la recette « Soupe de potiron » »
     (sans personne : « La recette « … » n'a pas plu ») ;
  2. ≥ 2 repas non cuisinés le même jour de semaine sur 8 semaines → « Le mardi soir, souvent pas le temps de
     cuisiner » (créneau dominant si ≥ 2 fois, sinon le jour seul ; raisons « restaurant, invités… » → « on mange
     souvent à l'extérieur » ; autres raisons → « le repas prévu est souvent annulé ou reporté ») ;
  3. absence courte (≤ 2 jours) d'une personne active le même jour et créneau sur ≥ 2 semaines (12 dernières
     semaines) → « Paul n'est souvent pas là le mercredi midi » (« le mercredi » si tous les créneaux du foyer) ;
  4. recette notée 4 (😍) au moins 2 fois → « La recette « Lasagnes » plaît beaucoup » ;
  5. même article signalé manquant 2 jours différents en 90 jours (événements `item_missing`) → « On manque souvent
     de beurre : en garder d'avance » ;
  6. recette cuisinée ≥ 3 fois en 8 semaines (et pas déjà « plaît beaucoup ») → « On refait souvent la recette « … » ».
- **Redondance** (les deux modes) : écartée si un fait existant ou une autre proposition a le même texte normalisé, des
  mots très proches (Jaccard ≥ 0,6), ou couvre le même sujet (règles : mêmes jour + créneau, même recette, même
  personne + recette, même article) ; propositions refusées ou faits supprimés : jamais reproposés.

### Historique (`GET /api/history`)

- `EventDto[]` du plus récent au plus ancien (tri par `id` décroissant). Pagination : `limit` (1–200, défaut 50) et
  `before` = `id` du dernier événement reçu. `type` : un type ou plusieurs séparés par des virgules (ou répétés) ;
  `from` / `to` : jours (heure de Paris) inclus. Type inconnu, dates invalides ou `from > to` → `400`.
- `userName` = nom affiché de l'utilisateur (null si inconnu/supprimé). `payload` est renvoyé tel que journalisé.
- `summary` : phrase française pour **chaque** `EventType`, complétée au besoin par les données du foyer (repas,
  recettes, personnes, listes, semaines référencés par id). Les jours proches sont nommés (« mardi soir »), les autres
  datés (« mardi 5 janv. ») ; l'année n'apparaît qu'à plus de six mois. Exemples :
  « Lasagnes cuisinées mardi soir », « Repas de jeudi midi non cuisiné (pas eu le temps) — reporté à vendredi »,
  « Liste de courses terminée : 87,40 € », « 3 produits ajoutés au placard », « Catalogue drive importé :
  12 900 produits », « Absence de Léa du 2 au 5 janv. ». Phrase générique si la charge utile est incomplète.
- Réutilisable : `summarizeEvent()` (`modules/memory/summaries.ts`), `listHistory()` / `toEventDtos()` (`history.ts`).

#### Journal d'activité : charges utiles lues par les phrases

Clés reconnues (toutes facultatives ; un id suffit souvent, le reste est retrouvé en base) :

| Type | Clés |
|---|---|
| `menu_generated` | `weekStart` \| `weekId`, `generatedBy` (`gemini`/`heuristic`), `mealCount`, `mealIds` (régénération partielle), `newRecipes[]` |
| `meal_cooked` | `mealId`, `recipeId`, `title`, `date`, `slot`, `cooked` (`false` = remis à « prévu ») |
| `meal_skipped` | `mealId`, `title`, `date`, `slot`, `action` (`postponed`/`cancelled`), `reason`, `targetMealId`, `targetDate`, `targetSlot`, `pantryItems` (nombre) |
| `meal_moved` | `fromMealId`, `toMealId`, `title`, `from: { date, slot }`, `to: { date, slot }`, `swappedWith` (titre ou type de repas) |
| `meal_feedback` | `mealId`, `recipeId`, `title`, `rating` (1–4), `comment`, `personId`, `personName` |
| `recipe_created` | `recipeId`, `title`, `origin`, `via` (`voice`) ; lot : `count`, `starterPack` |
| `recipe_updated` | `recipeId`, `title`, `archived`, `isFavorite`, `image` (`generated`/`upload`/`removed`) |
| `list_generated` / `list_completed` | `listId`, `weekStart`, `itemCount`, `estimatedCents`, `actualTotalCents`, `checkedCount`, `pantryCount` |
| `item_missing` | `label` ou `items[].label`, `mealId` |
| `pantry_added` / `pantry_used` / `pantry_thrown` | `count`, `label` ou `items[].label`, `location`, `via` (`skipped_meal`/`shopping`/`voice`, chaîne ou liste), `expiryDate` |
| `absence_added` | `personIds` (ou `personNames`), `startDate`, `endDate`, `slots`, `note` |
| `voice_command` | `transcript`, `status` (`confirmed`/`rejected`/`failed`), `actionCount` ou `actionTypes[]` |
| `memory_added` | `factId`, `text`, `personId`, `category`, `source` |
| `expense_added` | `expenseId`, `amountCents`, `store`, `date`, `weekStart`, `listId`, `note` |
| `catalog_imported` | `source`, `rowsImported`, `newProducts`, `priceChanges` |
| `invite_created` | `inviteId`, `inviteeName`, `expiresAt` |
| `invite_used` | `inviteId`, `inviteeName`, `displayName` (compte créé), `householdName` (foyer créé) |

### Statistiques (`GET /api/stats`)

Période : les `weeks` dernières semaines (lundi → dimanche, semaine en cours comprise), sans remonter avant la
première activité du foyer (création, premier repas renseigné ou dépense ; afficher une semaine, qui crée ses
créneaux vides, ne compte pas) ; `period` la précise.

- `weeks[]` (chronologique, chaque semaine de la période même vide) :
  - `budgetCents` : budget de la semaine de menu, à défaut budget hebdomadaire du foyer ;
  - `estimatedCents` : Σ `meals.estimated_cost_cents` de la semaine, **hors repas reportés** (comptés à leur nouvelle
    date), `null` si aucun coût connu (somme nulle : prix du catalogue absents) ;
  - `actualCents` : Σ des dépenses rattachées à la semaine de menu (`week_id`), sinon à la semaine du ticket ; `null` si aucune ;
  - `mealsPlanned` / `mealsCooked` / `mealsSkipped` : repas `recipe` ou `leftovers` (hors repas à l'extérieur et libres,
    hors créneaux « à planifier » restés vides), tous statuts / cuisinés / non cuisinés. Même règle pour
    `skipRateByWeekday`.
- `totals` : sommes de la période (`null` si aucune valeur) et `avgWeeklyActualCents` (moyenne des semaines avec dépenses).
- `topRecipes` : 5 recettes les plus cuisinées sur la période (`count`), `RecipeSummary` complet (archivées comprises).
- `avgCostPerMealCents` / `avgCostPerPortionCents` : repas `recipe`/`leftovers` non annulés ayant un coût estimé
  non nul (un coût de 0 signifie des prix inconnus) ;
  par portion = Σ coûts / Σ portions (`servingsOverride` sinon portions calculées).
- `skipRateByWeekday` : 7 entrées (1 = lundi), repas passés jusqu'à aujourd'hui : `planned`, `rate` = non cuisinés /
  planned (3 décimales, 0 sans repas). `skipReasons` : 5 raisons les plus fréquentes (regroupées sans casse ni accents).
- `spendByRayon` : Σ `estimated_cents` des articles **cochés** des listes terminées (`completed_at` dans la période),
  par rayon (code inconnu → `autre`), décroissant, montants nuls exclus.
- `pantryUsedCount` / `pantryThrownCount` : produits passés « utilisé » / « jeté » sur la période.

### Dépenses (`/api/expenses`)

- `POST` (validation stricte) : `date` (jour valide, pas dans le futur), `amountCents` entier 1 – 10 000 000,
  `store` 1–60 caractères (défaut « Leclerc »), `note` ≤ 300 (vide → `null`), `weekStart` (ramené au lundi : la dépense
  est rattachée à cette semaine de menu **si elle existe**), `listId` (liste du foyer, sinon `400` ; sa semaine est
  reprise sans `weekStart` ; une seule dépense par liste, sinon `409`). Journalise `expense_added`.
- `ExpenseDto` : `weekStart` = semaine de menu rattachée (ou `null`), `countedWeekStart` = semaine où la dépense est
  comptée (budget, stats), `createdByName`, `listId`.
- `GET` : plus récentes d'abord (date du ticket), `from`/`to` inclus, `limit` 1–500 (défaut 200).
- Service réutilisable (ex. fin de liste avec montant du ticket) : `createExpense(db, { householdId, userId }, input)`
  (`modules/memory/expenses.ts`).

### Front (`api/queries/memory.ts`)

- Faits : `useMemoryFacts()` (`qk.memoryFacts()`), `useCreateFact()`, `useUpdateFact()` (optimiste : l'interrupteur
  « actif » réagit aussitôt, retour arrière en cas d'erreur), `useDeleteFact()` ; propositions : `useSuggestFacts()`,
  `useDismissSuggestions()`. Toute écriture invalide aussi `qk.history()`.
- Historique : `useHistory({ types?, from?, to? })` — `useInfiniteQuery` paginé par `before` (30 par page),
  clé `qk.history({ types, from, to, pageSize })`.
- Statistiques : `useStats(weeks)` (`qk.stats(weeks)`). Dépenses : `useExpenses(query)` (`qk.expenses(query)`),
  `useCreateExpense()`, `useDeleteExpense()` : invalident dépenses, statistiques, semaines (`actualCostCents`),
  budget conseillé, courses et historique. `useMenuWeeks(from, to)` vérifie qu'une semaine de menu existe
  (rattachement d'une dépense à la semaine suivante).
- Dictée d'un fait (page Mémoire) : `POST /voice/interpret` (contexte `{ page: 'memory', today }`) ; les actions
  `add_memory_fact` sont relues puis enregistrées par `POST /memory/facts` (`source: 'voice'` pour un enregistrement
  audio), puis `POST /voice/confirm`. Sans action reconnue, la transcription (ou le texte tapé) devient le fait.

## Voix — module `voice`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| POST | `/api/voice/interpret` | JSON `VoiceInterpretRequest` **ou** multipart `audio` + `context` (JSON) [+ `text`] → `VoiceInterpretation` |
| POST | `/api/voice/confirm` | `VoiceConfirmRequest` → `204` |

Les actions vocales sont **exécutées par le front** en appelant les endpoints ci-dessus
(après confirmation de l'utilisateur), puis `/api/voice/confirm` journalise le résultat.

- `POST /api/voice/interpret`
  - JSON : `text` 1–2000 caractères (obligatoire), `context` facultatif. Multipart : champ `audio`
    (WAV 16 kHz mono, voir plus bas) ou `text`, et `context` = chaîne JSON (`400` si elle n'est pas du JSON).
    Un seul fichier par requête (`400` sinon). Limite : 20 requêtes/min (`429 rate_limited` au-delà).
    Un contexte mal formé n'est jamais bloquant : les champs invalides sont ignorés.
  - `context.today` (date du client) n'est retenu que s'il est à ± 1 jour de la date de Paris du serveur ;
    il sert à résoudre « demain », « jeudi », « le 5 » et est renvoyé dans `today`.
  - Avec Gemini (label `voice.interpret`) : le prompt contient le foyer (`contextToPrompt`, prénoms et
    `personId`), un calendrier daté (hier → J+13), les repas de la semaine passée, en cours et suivante
    (+ la semaine affichée : `mealId | date | créneau | plat | statut`), la page affichée, le placard
    (dates limites), la liste de courses en cours et les recettes connues. Sortie JSON structurée
    (`transcript`, `reply`, `actions[]` « à plat ») validée action par action (zod) : une action invalide est
    **écartée** (journalisée, compteur `dropped` dans `voice_logs.interpretation`) sans faire échouer la commande.
  - Résolution côté serveur : `personNames` → `personIds` (prénoms sans tenir compte des accents ; « on »,
    « nous » → tout le foyer, « les enfants » → moins de 18 ans ; identifiants d'un autre foyer ignorés ; une
    personne inconnue est signalée dans `reply` et l'absence n'est pas proposée) ; `date` + `slot` → `mealId`
    (ou l'inverse : un `mealId` du foyer impose sa date et son créneau) avec un aperçu `meal: VoiceMealRef`
    (`targetMeal` = repas déjà prévu sur le créneau cible d'un report, il sera échangé) ; articles de courses et
    de manque → `productId` + `product` via `findProductCandidates` (score ≥ 0,32, ou ≥ 0,1 si la recherche du
    catalogue classe le même produit en tête) ; « 6 œufs » → 1 boîte de 6, « 2 baguettes » → 2 ; placard → `productId`
    si score ≥ 0,45.
  - Sans Gemini (ou Gemini en échec) : un **texte** est analysé par des règles françaises (`fallback.ts` :
    courses, manques, absences, mémoire, budget, repas cuisiné / non fait / décalé, DLC, changement de plat,
    génération de la semaine, avis, recette dictée, « qu'est-ce qu'on mange ce soir ? ») avec `source: 'fallback'` ;
    un **audio** répond `503 gemini_unavailable` (journalisé en `failed`).
  - Chaque interprétation est journalisée dans `voice_logs` (statut `proposed`, `interpretation` = source,
    réponse, actions, contexte, date retenue, actions écartées).
- `POST /api/voice/confirm` : `voiceLogId` du foyer (`404` sinon), `status` `confirmed` | `rejected`, `actions`
  exécutées (éventuellement modifiées, ≤ 24). Une commande déjà décidée → `409`. Les actions exécutées (vide si
  rejet), la date et l'auteur de la décision sont ajoutés à `interpretation` ; un événement `voice_command`
  (`payload` : `voiceLogId`, `status`, `transcript`, `actionTypes`, `actionCount`) est journalisé.
- Exécution par le front (`features/voice/execute.ts`) : `add_shopping_items` → `GET /shopping/lists/current` puis
  `POST /shopping/lists/:id/items` (`source: 'voice'`) ; `report_missing` → `POST /shopping/missing` ;
  `set_absence` → `POST /absences` ; `add_recipe` → `POST /recipes` ; `add_memory_fact` → `POST /memory/facts` ;
  `add_pantry_items` → `POST /pantry/bulk` ; `skip_meal` → `POST /meals/:id/skip` ; `mark_cooked` →
  `POST /meals/:id/cooked` ; `swap_meal` → `POST /meals/:id/swap` puis, au choix, `PATCH /meals/:id`
  (`recipeId`, après `POST /recipes` pour un brouillon) ; `set_budget` → `PATCH /household` ;
  `generate_week` → `POST /weeks/:start/generate` ; `feedback` → `POST /meals/:id/feedback` ; `answer` : affichage seul.

## IA & médias — modules `ai`, `media`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/ai/status` | → `AiStatus` |
| POST | `/api/ai/check` (owner) | → `AiStatus` (appel test à Gemini) |
| GET | `/api/media/*` | fichiers (photos de recettes) depuis `MEDIA_DIR` |

- `GET /api/ai/status` : accessible à tout membre du foyer. `lastCheck` est le résultat du dernier
  `POST /api/ai/check`, gardé en mémoire du processus (remis à `null` au redémarrage du serveur).
- `POST /api/ai/check` : réservé au rôle owner (`403 forbidden` sinon), limité à 10 appels/minute.
  Répond toujours `200` : l'échec éventuel est dans `lastCheck` (`ok: false` + message français, ex.
  « Clé API refusée par Gemini : vérifiez la variable GEMINI_API_KEY du serveur. »). Le test fait un
  petit appel texte au modèle `model` et vérifie (sans génération) que `imageModel` existe ; un modèle
  d'images introuvable est signalé dans `message` sans rendre `ok` faux.
- Toute route qui appelle Gemini et échoue renvoie `503 gemini_unavailable` avec un message français
  affichable et `details.reason` (type `AiFailureReason`) parmi : `auth` (clé refusée), `quota` (quota dépassé), `model_not_found`,
  `precondition` (facturation/région), `bad_request`, `server` (Gemini indisponible), `network`,
  `timeout`, `blocked` (filtre de sécurité), `recitation`, `empty`, `invalid_output` (réponse
  inexploitable après réessai), `no_image`. Sans clé configurée, le message est « L'assistant IA n'est
  pas configuré (clé GEMINI_API_KEY absente). » (sans `details`).
- **Échéance par appel** (texte/JSON) : `deadlineMs` (défaut 90 s) couvre réessais, demande de correction et replis
  de schéma ; chaque requête est bornée au temps restant et aucun réessai n'est tenté s'il ne reste pas assez de
  temps → `timeout` (« L'assistant IA met trop de temps à répondre. »). La génération de la semaine utilise 60 s
  pour que son repli heuristique réponde avant le délai de nginx vers l'API (120 s).
- Audio envoyé par le front (champ multipart `audio` de `/api/recipes/parse`, `/api/pantry/parse`,
  `/api/voice/interpret`) : toujours un **WAV PCM 16 bits mono à 16 kHz** (`audio/wav`, ≈ 32 ko/s), produit par
  `frontend/src/lib/audio` (`useVoiceRecorder`, `blobToWav`) quel que soit le format d'enregistrement du navigateur
  (webm/opus, mp4/aac, ogg) ; durée limitée à 90 s côté front (≈ 2,9 Mo, sous la limite multipart de 15 Mo).
