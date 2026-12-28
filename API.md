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
| POST | `/api/auth/register` **public** | `RegisterRequest` → `MeResponse` (+ cookie) |
| POST | `/api/auth/login` **public** | `LoginRequest` → `MeResponse` (+ cookie) |
| POST | `/api/auth/logout` | → `204` |
| GET | `/api/auth/me` | → `MeResponse` |
| GET | `/api/reference` | → `ReferenceData` |
| GET | `/api/household` | → `HouseholdDto` |
| PATCH | `/api/household` | `UpdateHouseholdRequest` → `HouseholdDto` |
| POST | `/api/household/invite/regenerate` (owner) | → `{ inviteCode }` |
| GET | `/api/household/budget-advice` | → `BudgetAdvice` |
| GET | `/api/persons` | → `PersonDto[]` (actives et inactives, tri `sortOrder`) |
| POST | `/api/persons` | `PersonInput` → `PersonDto` |
| PATCH | `/api/persons/:id` | `Partial<PersonInput>` → `PersonDto` |
| DELETE | `/api/persons/:id` | → `204` |

## Catalogue — module `catalog`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| POST | `/api/catalog/import` (owner) | multipart : `file` (CSV Leclerc), `source` = `drive`\|`magasin` → `CatalogImportDto` (`202`, traitement en tâche de fond) |
| GET | `/api/catalog/imports` | → `CatalogImportDto[]` (récents d'abord) |
| GET | `/api/catalog/imports/:id` | → `CatalogImportDto` |
| GET | `/api/catalog/stats` | → `CatalogStats` |
| GET | `/api/catalog/products` | query `ProductSearchQuery` → `Paged<ProductSummary>` |
| GET | `/api/catalog/products/:id` | → `ProductDetail` |
| PATCH | `/api/catalog/products/:id` | `UpdateProductRequest` → `ProductDetail` |
| POST | `/api/catalog/products/:id/enrich` | → `ProductDetail` (Open Food Facts par EAN) |

## Recettes — module `recipes`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/recipes` | query `RecipeListQuery` (`forPersonIds` séparés par virgules) → `RecipeSummary[]` |
| GET | `/api/recipes/:id` | query `servings?` → `RecipeDetail` |
| POST | `/api/recipes` | `RecipeInput` → `RecipeDetail` (`201`) |
| PUT | `/api/recipes/:id` | `RecipeInput` → `RecipeDetail` |
| PATCH | `/api/recipes/:id` | `{ isFavorite?, frequency? }` → `RecipeSummary` |
| DELETE | `/api/recipes/:id` | → `204` (archivage) |
| POST | `/api/recipes/parse` | JSON `ParseRecipeRequest` **ou** multipart `audio` → `RecipeDraft` |
| POST | `/api/recipes/suggest` | `SuggestRecipesRequest` → `RecipeDraft[]` |
| POST | `/api/recipes/:id/image/generate` | → `RecipeSummary` (photo générée par Gemini) |
| POST | `/api/recipes/:id/image` | multipart `image` → `RecipeSummary` |
| DELETE | `/api/recipes/:id/image` | → `RecipeSummary` |
| GET | `/api/ingredients/match` | query `name` → `IngredientMatchResponse` |
| PUT | `/api/ingredients/links/:ingredientKey` | `{ productId: number \| null }` → `IngredientMatchResponse` |

## Semaine — module `weeks`

`:start` = lundi `YYYY-MM-DD` (toute autre date est ramenée au lundi de sa semaine).

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/weeks` | query `from?`, `to?` → `WeekSummary[]` |
| GET | `/api/weeks/:start` | → `WeekDetail` (crée la semaine vide si absente) |
| PATCH | `/api/weeks/:start` | `UpdateWeekRequest` → `WeekDetail` |
| POST | `/api/weeks/:start/generate` | `GenerateWeekRequest` → `WeekDetail` (Gemini, repli heuristique) |
| PATCH | `/api/meals/:id` | `UpdateMealRequest` → `MealDto` |
| POST | `/api/meals/:id/swap` | `SwapMealRequest` → `SwapProposal[]` (2 à 3 propositions) |
| POST | `/api/meals/:id/cooked` | `{ cooked: boolean }` → `MealDto` |
| POST | `/api/meals/:id/skip` | `SkipMealRequest` → `SkipMealResponse` |
| POST | `/api/meals/:id/feedback` | `FeedbackInput` → `MealDto` |
| POST | `/api/meals/move` | `MoveMealRequest` → `WeekDetail` (échange si le créneau cible est occupé) |
| GET | `/api/absences` | query `from?`, `to?` → `AbsenceDto[]` |
| POST | `/api/absences` | `AbsenceInput` → `AbsenceDto[]` (une par personne) |
| DELETE | `/api/absences/:id` | → `204` |

## Courses — module `shopping`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/shopping/lists` | → `ShoppingListSummary[]` |
| GET | `/api/shopping/lists/current` | → `ShoppingListDetail` (liste active, créée si besoin) |
| GET | `/api/shopping/lists/:id` | → `ShoppingListDetail` |
| POST | `/api/shopping/lists/from-week/:start` | `GenerateListRequest` → `ShoppingListDetail` |
| POST | `/api/shopping/lists/:id/items` | `AddShoppingItemRequest` → `ShoppingItemDto` (`201`) |
| PATCH | `/api/shopping/items/:id` | `UpdateShoppingItemRequest` → `ShoppingItemDto` |
| DELETE | `/api/shopping/items/:id` | → `204` |
| POST | `/api/shopping/lists/:id/complete` | `CompleteListRequest` → `ShoppingListDetail` |
| GET | `/api/shopping/lists/:id/export` | query `format` = `txt`\|`csv` → fichier texte |
| POST | `/api/shopping/missing` | `ReportMissingRequest` → `ReportMissingResponse` |
| GET | `/api/shopping/recurring` | → `RecurringItemDto[]` |
| POST | `/api/shopping/recurring` | `RecurringItemInput` → `RecurringItemDto` |
| PATCH | `/api/shopping/recurring/:id` | `Partial<RecurringItemInput>` → `RecurringItemDto` |
| DELETE | `/api/shopping/recurring/:id` | → `204` |

## Placard / DLC — module `pantry`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/pantry` | query `status?` (défaut `available`), `location?` → `PantryItemDto[]` (tri DLC) |
| GET | `/api/pantry/expiring` | query `days?` (défaut 3) → `PantryItemDto[]` |
| POST | `/api/pantry` | `PantryItemInput` → `PantryItemDto` |
| POST | `/api/pantry/bulk` | `{ items: PantryItemInput[] }` → `PantryItemDto[]` |
| PATCH | `/api/pantry/:id` | `UpdatePantryItemRequest` → `PantryItemDto` |
| DELETE | `/api/pantry/:id` | → `204` |
| POST | `/api/pantry/parse` | JSON `PantryParseRequest` **ou** multipart `audio` → `PantryParseResponse` |

## Mémoire, historique, stats, dépenses — module `memory`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/memory/facts` | → `MemoryFactDto[]` |
| POST | `/api/memory/facts` | `MemoryFactInput` → `MemoryFactDto` |
| PATCH | `/api/memory/facts/:id` | `Partial<MemoryFactInput>` → `MemoryFactDto` |
| DELETE | `/api/memory/facts/:id` | → `204` |
| GET | `/api/history` | query `HistoryQuery` → `EventDto[]` |
| GET | `/api/stats` | query `weeks?` (défaut 12) → `StatsResponse` |
| GET | `/api/expenses` | query `from?`, `to?` → `ExpenseDto[]` |
| POST | `/api/expenses` | `ExpenseInput` → `ExpenseDto` |
| DELETE | `/api/expenses/:id` | → `204` |

## Voix — module `voice`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| POST | `/api/voice/interpret` | JSON `VoiceInterpretRequest` **ou** multipart `audio` + `context` (JSON) → `VoiceInterpretation` |
| POST | `/api/voice/confirm` | `VoiceConfirmRequest` → `204` |

Les actions vocales sont **exécutées par le front** en appelant les endpoints ci-dessus
(après confirmation de l'utilisateur), puis `/api/voice/confirm` journalise le résultat.

## IA & médias — modules `ai`, `media`

| Méthode | Chemin | Corps → Réponse |
|---|---|---|
| GET | `/api/ai/status` | → `AiStatus` |
| POST | `/api/ai/check` (owner) | → `AiStatus` (appel test à Gemini) |
| GET | `/api/media/*` | fichiers (photos de recettes) depuis `MEDIA_DIR` |
