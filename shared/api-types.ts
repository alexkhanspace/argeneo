/**
 * Kourses — CONTRAT D'API partagé backend ↔ frontend.
 *
 * Règles :
 *  - Ce fichier ne contient QUE des types (aucun code exécutable) : il est importé
 *    avec `import type` des deux côtés.
 *  - JSON en camelCase. Montants en CENTIMES (number entier). Dates de jour en
 *    "YYYY-MM-DD" (type IsoDate), horodatages en ISO 8601 (type IsoDateTime).
 *  - Les endpoints sont documentés dans API.md. Toute évolution du contrat se fait
 *    ici d'abord (ajout de champs optionnels de préférence).
 *  - Erreurs : réponse HTTP 4xx/5xx avec un corps ApiErrorBody.
 */

export type IsoDate = string; // "2026-12-28"
export type IsoDateTime = string; // "2026-12-28T10:15:00.000Z"
export type Uuid = string;

export interface ApiErrorBody {
  error: {
    /** Code machine stable, ex. "not_found", "validation", "unauthorized", "gemini_unavailable". */
    code: string;
    /** Message lisible en FRANÇAIS, affichable tel quel. */
    message: string;
    details?: unknown;
  };
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number; // 1-based
  pageSize: number;
}

// =============================================================================
// Référentiels
// =============================================================================

/** Les 14 allergènes réglementaires UE. */
export type AllergenCode =
  | 'gluten'
  | 'crustaces'
  | 'oeufs'
  | 'poissons'
  | 'arachides'
  | 'soja'
  | 'lait'
  | 'fruits_a_coque'
  | 'celeri'
  | 'moutarde'
  | 'sesame'
  | 'sulfites'
  | 'lupin'
  | 'mollusques';

/** Régimes déclarables sur une personne. */
export type DietCode =
  | 'vegetarien'
  | 'vegan'
  | 'pescetarien'
  | 'sans_porc'
  | 'halal'
  | 'sans_gluten'
  | 'sans_lactose'
  | 'sans_alcool';

/** Marqueurs portés par une recette, servent à vérifier la compatibilité avec les régimes. */
export type DietFlag =
  | 'porc'
  | 'boeuf'
  | 'volaille'
  | 'agneau'
  | 'viande' // toute viande (posé dès qu'une viande est présente)
  | 'poisson'
  | 'fruits_de_mer'
  | 'oeuf'
  | 'laitier'
  | 'gluten'
  | 'alcool'
  | 'miel';

export type MealSlot = 'breakfast' | 'lunch' | 'dinner';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';
export type Goal = 'maintain' | 'lose' | 'gain';
export type Sex = 'f' | 'm' | 'x';
export type PriceSource = 'drive' | 'magasin';
export type BaseUnit = 'g' | 'ml' | 'piece';

/** Unités de recette acceptées (normalisées). */
export type UnitCode =
  | 'g'
  | 'kg'
  | 'mg'
  | 'ml'
  | 'cl'
  | 'dl'
  | 'l'
  | 'piece'
  | 'cas' // cuillère à soupe (15 ml)
  | 'cac' // cuillère à café (5 ml)
  | 'pincee'
  | 'gousse'
  | 'tranche'
  | 'botte'
  | 'sachet'
  | 'boite'
  | 'pot'
  | 'verre' // 200 ml
  | 'bol' // 350 ml
  | 'brin'
  | 'feuille'
  | 'filet'
  | 'noix' // noix de beurre ≈ 10 g
  | 'poignee';

/** Rayons (dérivés du codelec Leclerc + ajout manuel). */
export type RayonCode =
  | 'fruits_legumes'
  | 'boulangerie'
  | 'cremerie'
  | 'fromage'
  | 'boucherie'
  | 'poissonnerie'
  | 'charcuterie_traiteur'
  | 'surgeles'
  | 'epicerie_salee'
  | 'epicerie_sucree'
  | 'petit_dejeuner'
  | 'conserves'
  | 'condiments_sauces'
  | 'aperitif'
  | 'monde'
  | 'boissons'
  | 'alcools'
  | 'bebe'
  | 'animaux'
  | 'hygiene_beaute'
  | 'entretien'
  | 'maison_bazar'
  | 'papeterie_multimedia'
  | 'textile'
  | 'parapharmacie'
  | 'autre';

export interface RefItem<C extends string = string> {
  code: C;
  label: string;
  emoji: string;
}

export interface RayonRef extends RefItem<RayonCode> {
  isFood: boolean;
  /** Ordre de parcours conseillé en magasin (tri de la liste). */
  order: number;
  /** Couleur d'accent hex. */
  color: string;
}

export interface ReferenceData {
  allergens: RefItem<AllergenCode>[];
  diets: (RefItem<DietCode> & { excludes: DietFlag[] })[];
  dietFlags: RefItem<DietFlag>[];
  rayons: RayonRef[];
  activityLevels: (RefItem<ActivityLevel> & { factor: number; description: string })[];
  goals: RefItem<Goal>[];
  units: (RefItem<UnitCode> & { base: BaseUnit | null; toBase: number | null })[];
  mealSlots: RefItem<MealSlot>[];
  courses: RefItem<RecipeCourse>[];
}

// =============================================================================
// Auth, foyer, personnes
// =============================================================================

export interface AuthStatus {
  /** false => aucun compte : l'écran d'accueil propose la création du foyer. */
  hasUsers: boolean;
  geminiConfigured: boolean;
}

export interface RegisterRequest {
  email: string;
  password: string; // >= 8 caractères
  displayName: string;
  /** Premier compte : nom du foyer à créer. */
  householdName?: string;
  /** Comptes suivants : code d'invitation du foyer (obligatoire dès qu'un compte existe). */
  inviteCode?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface UserDto {
  id: Uuid;
  email: string;
  displayName: string;
  role: 'owner' | 'member';
}

export interface HouseholdSettings {
  /** Temps max de préparation+cuisson les soirs de semaine (minutes). */
  weekdayMaxMinutes?: number;
  /** Temps max le week-end. */
  weekendMaxMinutes?: number;
  /** Nombre max de recettes nouvelles (jamais faites) proposées par semaine. */
  newRecipesPerWeek?: number;
  /** Jour habituel des courses (1 = lundi … 7 = dimanche). */
  shoppingDay?: number;
  /** Prévoir des restes (cuisiner plus pour le lendemain midi). */
  plannedLeftovers?: boolean;
  /** Niveau de budget visé pour le budget conseillé. */
  budgetLevel?: 'economique' | 'equilibre' | 'confort';
  /** Générer automatiquement une photo pour les nouvelles recettes. */
  autoRecipeImages?: boolean;
  /** Consignes libres permanentes données à Gemini. */
  plannerInstructions?: string;
}

export interface HouseholdDto {
  id: Uuid;
  name: string;
  /** Visible uniquement par le rôle owner (sinon null). */
  inviteCode: string | null;
  weeklyBudgetCents: number | null;
  priceSource: PriceSource;
  mealSlots: MealSlot[];
  settings: HouseholdSettings;
  members: UserDto[];
}

export interface MeResponse {
  user: UserDto;
  household: HouseholdDto;
}

export interface UpdateHouseholdRequest {
  name?: string;
  weeklyBudgetCents?: number | null;
  priceSource?: PriceSource;
  mealSlots?: MealSlot[];
  /** Fusionné avec les réglages existants. */
  settings?: Partial<HouseholdSettings>;
}

export interface PersonInput {
  name: string;
  avatar?: string | null;
  color?: string | null;
  birthYear?: number | null;
  sex?: Sex | null;
  weightKg?: number | null;
  heightCm?: number | null;
  activityLevel?: ActivityLevel;
  sportNotes?: string | null;
  goal?: Goal;
  allergens?: AllergenCode[];
  diets?: DietCode[];
  dislikes?: string[];
  likes?: string[];
  notes?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}

export interface PersonDto extends Required<Omit<PersonInput, 'avatar' | 'color' | 'birthYear' | 'sex' | 'weightKg' | 'heightCm' | 'sportNotes' | 'notes'>> {
  id: Uuid;
  avatar: string | null;
  color: string | null;
  birthYear: number | null;
  sex: Sex | null;
  weightKg: number | null;
  heightCm: number | null;
  sportNotes: string | null;
  notes: string | null;
  /** Âge calculé (null si année inconnue). */
  age: number | null;
  /** Besoins estimés (Mifflin-St Jeor × activité × objectif ; repère enfant si < 18 ans). */
  kcalPerDay: number;
  /** Facteur de portion (≈ kcalPerDay / 2100, borné 0.4–1.6). Une portion « adulte » = 1. */
  portionFactor: number;
  /** IMC si poids et taille connus. */
  bmi: number | null;
}

export interface BudgetAdvice {
  /** Budget hebdomadaire conseillé pour chaque niveau (centimes). */
  levels: { economique: number; equilibre: number; confort: number };
  /** Niveau retenu (réglage du foyer, défaut 'equilibre'). */
  recommendedLevel: 'economique' | 'equilibre' | 'confort';
  recommendedCents: number;
  /** Moyenne observée des 8 dernières semaines (dépenses réelles sinon estimées), null si pas d'historique. */
  historyAvgCents: number | null;
  perPerson: { personId: Uuid; name: string; weeklyCents: number; portionFactor: number }[];
  /** Explication courte en français de la méthode de calcul. */
  explanation: string;
}

// =============================================================================
// Catalogue Leclerc
// =============================================================================

export interface Nutrition {
  kcal?: number;
  fat?: number;
  saturatedFat?: number;
  carbs?: number;
  sugars?: number;
  fiber?: number;
  proteins?: number;
  salt?: number;
}

export interface ProductOfferDto {
  source: PriceSource;
  priceCents: number;
  nivactif: number | null;
  available: boolean;
  updatedAt: IsoDateTime;
}

export interface ProductSummary {
  id: number;
  ean: string;
  label: string;
  labelLong: string | null;
  rayon: RayonCode;
  isFood: boolean;
  /** Image affichable (OFF si dispo, sinon catalogue), null si aucune. */
  imageUrl: string | null;
  /** Prix retenu selon la source préférée du foyer (repli sur l'autre source). */
  priceCents: number | null;
  priceSource: PriceSource | null;
  packQty: number | null;
  packUnit: BaseUnit | null;
  packCount: number | null;
  /** Prix au kg / L / pièce en centimes, si calculable. */
  unitPriceCents: number | null;
  unitPriceUnit: 'kg' | 'l' | 'piece' | null;
  available: boolean;
}

export interface ProductDetail extends ProductSummary {
  codelec: string | null;
  offers: ProductOfferDto[];
  priceHistory: { source: PriceSource; priceCents: number; recordedAt: IsoDateTime }[];
  nutrition: Nutrition | null;
  nutritionSource: 'catalog' | 'off' | null;
  allergens: AllergenCode[];
  nutriscore: string | null;
  packSource: 'parsed' | 'manual' | 'gemini' | 'off' | null;
}

export interface UpdateProductRequest {
  packQty?: number | null;
  packUnit?: BaseUnit | null;
  packCount?: number | null;
  rayon?: RayonCode;
  isFood?: boolean;
}

export interface CatalogImportDto {
  id: Uuid;
  source: PriceSource;
  filename: string | null;
  status: 'running' | 'done' | 'failed';
  rowsTotal: number;
  rowsImported: number;
  rowsSkipped: number;
  priceChanges: number;
  error: string | null;
  startedAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
}

export interface CatalogStats {
  totalProducts: number;
  availableProducts: number;
  bySource: { source: PriceSource; offers: number; available: number; lastImportAt: IsoDateTime | null }[];
  byRayon: { rayon: RayonCode; count: number }[];
  withPackSize: number;
  withNutrition: number;
}

export interface ProductSearchQuery {
  q?: string;
  rayon?: RayonCode;
  food?: boolean;
  /** true (défaut) : seulement les produits disponibles (nivactif 1, 2 ou 3). */
  availableOnly?: boolean;
  page?: number;
  pageSize?: number; // défaut 30, max 100
}

// =============================================================================
// Recettes
// =============================================================================

export type RecipeCourse = 'main' | 'starter' | 'dessert' | 'side' | 'breakfast' | 'snack' | 'soup' | 'salad';
export type RecipeOrigin = 'family' | 'gemini' | 'import';
export type RecipeFrequency = 'often' | 'sometimes' | 'rarely';

export interface RecipeStep {
  text: string;
  minutes?: number;
}

export interface IngredientInput {
  name: string;
  display?: string | null;
  quantity?: number | null;
  unit?: UnitCode | null;
  gramsPerPiece?: number | null;
  optional?: boolean;
  pantryStaple?: boolean;
  rayonHint?: RayonCode | null;
  note?: string | null;
}

export interface IngredientDto extends IngredientInput {
  id: Uuid;
  ingredientKey: string;
  display: string;
  quantity: number | null;
  unit: UnitCode | null;
  /** Quantité dans l'unité de base, mise à l'échelle des portions demandées. */
  quantityBase: number | null;
  baseUnit: BaseUnit | null;
  /** Produit Leclerc associé (lien mémorisé ou meilleure correspondance). */
  product: ProductSummary | null;
  productLinkConfirmed: boolean;
  /** Coût de la quantité utilisée (proportionnel), null si non chiffrable. */
  costCents: number | null;
}

export interface RecipeInput {
  title: string;
  description?: string | null;
  emoji?: string | null;
  servings: number;
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  difficulty?: 1 | 2 | 3 | null;
  course?: RecipeCourse;
  mealSlots?: MealSlot[];
  tags?: string[];
  cuisine?: string | null;
  steps?: RecipeStep[];
  allergens?: AllergenCode[];
  dietFlags?: DietFlag[];
  origin?: RecipeOrigin;
  sourceNote?: string | null;
  frequency?: RecipeFrequency | null;
  isFavorite?: boolean;
  nutritionPerServing?: Nutrition | null;
  ingredients: IngredientInput[];
}

export interface RecipeSummary {
  id: Uuid;
  title: string;
  description: string | null;
  emoji: string | null;
  /** URL servie par /api/media/…, null si pas de photo. */
  imageUrl: string | null;
  servings: number;
  prepMinutes: number | null;
  cookMinutes: number | null;
  totalMinutes: number | null;
  difficulty: 1 | 2 | 3 | null;
  course: RecipeCourse;
  mealSlots: MealSlot[];
  tags: string[];
  allergens: AllergenCode[];
  dietFlags: DietFlag[];
  origin: RecipeOrigin;
  frequency: RecipeFrequency | null;
  isFavorite: boolean;
  /** Coût estimé pour `servings` portions et par portion (centimes), null si non chiffrable. */
  costCents: number | null;
  costPerServingCents: number | null;
  timesCooked: number;
  lastCookedAt: IsoDate | null;
  /** Moyenne des avis (1–4), null si aucun. */
  avgRating: number | null;
  ingredientCount: number;
  updatedAt: IsoDateTime;
}

export interface RecipeDetail extends RecipeSummary {
  cuisine: string | null;
  sourceNote: string | null;
  steps: RecipeStep[];
  nutritionPerServing: Nutrition | null;
  /** Portions pour lesquelles les quantités/coûts ci-dessous sont calculés (?servings=). */
  scaledServings: number;
  ingredients: IngredientDto[];
  /** Coût total pour scaledServings (centimes). */
  scaledCostCents: number | null;
  /** Part du coût chiffrée (0–1) : 1 = tous les ingrédients ont un prix. */
  costCoverage: number;
}

/** Brouillon produit par Gemini (dictée, texte libre, suggestion). Non enregistré. */
export interface RecipeDraft extends RecipeInput {
  /** Ce que Gemini a compris / hypothèses faites, à relire. */
  assumptions?: string[];
}

export interface RecipeListQuery {
  q?: string;
  tag?: string;
  course?: RecipeCourse;
  maxMinutes?: number;
  favorite?: boolean;
  origin?: RecipeOrigin;
  /** Exclut les recettes incompatibles avec les allergies/régimes de ces personnes. */
  forPersonIds?: Uuid[];
  sort?: 'title' | 'recent' | 'cooked' | 'cost' | 'time' | 'rating';
}

export interface ParseRecipeRequest {
  /** Texte libre ou transcription (sinon envoyer un fichier audio en multipart, champ "audio"). */
  text?: string;
}

export interface SuggestRecipesRequest {
  count?: number; // défaut 3
  instructions?: string;
}

export interface IngredientMatchCandidate {
  product: ProductSummary;
  score: number; // 0–1
}

export interface IngredientMatchResponse {
  ingredientKey: string;
  linked: ProductSummary | null;
  confirmed: boolean;
  candidates: IngredientMatchCandidate[];
}

// =============================================================================
// Planning de la semaine
// =============================================================================

export type MealKind = 'recipe' | 'leftovers' | 'out' | 'free';
export type MealStatus = 'planned' | 'cooked' | 'skipped';

export interface MealDto {
  id: Uuid;
  date: IsoDate;
  slot: MealSlot;
  kind: MealKind;
  recipe: RecipeSummary | null;
  titleOverride: string | null;
  /** Personnes présentes à ce repas (après absences). */
  presentPersonIds: Uuid[];
  guests: number;
  /** Portions retenues (override sinon calcul). */
  servings: number;
  servingsOverride: number | null;
  status: MealStatus;
  skippedReason: string | null;
  skippedAction: 'postponed' | 'cancelled' | null;
  cookedAt: IsoDateTime | null;
  locked: boolean;
  note: string | null;
  estimatedCostCents: number | null;
  /** Avis déjà donnés pour ce repas. */
  feedback: FeedbackDto[];
  /** Avertissements (allergène d'un présent, temps trop long…). */
  warnings: string[];
}

export interface WeekDayDto {
  date: IsoDate;
  meals: MealDto[]; // triés breakfast, lunch, dinner (uniquement les créneaux planifiés)
}

export interface WeekSummary {
  id: Uuid;
  startDate: IsoDate;
  status: 'draft' | 'validated' | 'archived';
  budgetCents: number | null;
  estimatedCostCents: number | null;
  actualCostCents: number | null;
  mealCount: number;
  cookedCount: number;
  skippedCount: number;
}

export interface WeekDetail extends WeekSummary {
  notes: string | null;
  generatedBy: 'gemini' | 'heuristic' | 'manual' | null;
  generationNotes: string | null;
  days: WeekDayDto[];
  absences: AbsenceDto[];
  /** Ingrédients du placard proches de la DLC utilisés par le menu. */
  usesExpiringItems: { pantryItemId: Uuid; label: string; expiryDate: IsoDate | null }[];
}

export interface GenerateWeekRequest {
  budgetCents?: number | null;
  /** Consignes ponctuelles (« plus de légumes », « raclette samedi »…). */
  instructions?: string;
  /** Conserver les repas verrouillés (défaut true). */
  keepLocked?: boolean;
  /** Ne régénérer que ces repas (sinon toute la semaine non verrouillée). */
  mealIds?: Uuid[];
  /** Nombre max de nouvelles recettes (défaut : réglage du foyer, sinon 1). */
  newRecipesMax?: number;
}

export interface UpdateWeekRequest {
  budgetCents?: number | null;
  notes?: string | null;
  status?: 'draft' | 'validated' | 'archived';
}

export interface UpdateMealRequest {
  kind?: MealKind;
  recipeId?: Uuid | null;
  titleOverride?: string | null;
  guests?: number;
  servingsOverride?: number | null;
  locked?: boolean;
  note?: string | null;
}

export type SwapMode = 'other' | 'cheaper' | 'faster' | 'healthier' | 'use_expiring';

export interface SwapMealRequest {
  mode: SwapMode;
  instructions?: string;
}

export interface SwapProposal {
  /** Recette existante du foyer, ou brouillon nouvelle recette (Gemini). */
  recipe: RecipeSummary | null;
  draft: RecipeDraft | null;
  reason: string;
  estimatedCostCents: number | null;
}

export interface SkipMealRequest {
  reason?: string;
  /** postpone : la recette est déplacée vers targetDate/targetSlot (échange si occupé) ;
   *  cancel : le repas est annulé et ses ingrédients frais vont au placard. */
  action: 'postpone' | 'cancel';
  targetDate?: IsoDate;
  targetSlot?: MealSlot;
}

export interface SkipMealResponse {
  meal: MealDto;
  movedTo: MealDto | null;
  pantryItemsCreated: PantryItemDto[];
}

export interface MoveMealRequest {
  fromMealId: Uuid;
  toDate: IsoDate;
  toSlot: MealSlot;
}

export interface FeedbackInput {
  rating: 1 | 2 | 3 | 4;
  comment?: string | null;
  personId?: Uuid | null;
}

export interface FeedbackDto {
  id: Uuid;
  rating: 1 | 2 | 3 | 4;
  comment: string | null;
  personId: Uuid | null;
  createdAt: IsoDateTime;
}

export interface AbsenceInput {
  personIds: Uuid[];
  startDate: IsoDate;
  endDate: IsoDate;
  slots?: MealSlot[]; // défaut : tous
  note?: string | null;
}

export interface AbsenceDto {
  id: Uuid;
  personId: Uuid;
  startDate: IsoDate;
  endDate: IsoDate;
  slots: MealSlot[];
  note: string | null;
}

// =============================================================================
// Courses
// =============================================================================

export type ShoppingItemSource = 'menu' | 'manual' | 'recurring' | 'missing' | 'voice';

export interface ShoppingItemDto {
  id: Uuid;
  product: ProductSummary | null;
  label: string;
  ingredientKey: string | null;
  neededQty: number | null;
  baseUnit: BaseUnit | null;
  quantityText: string | null;
  packages: number;
  priceCents: number | null;
  estimatedCents: number | null;
  rayon: RayonCode;
  isFood: boolean;
  source: ShoppingItemSource;
  /** Repas qui utilisent cet article (pour l'info « pour : lasagnes, quiche »). */
  usedFor: { mealId: Uuid; date: IsoDate; slot: MealSlot; title: string }[];
  checked: boolean;
  note: string | null;
}

export interface ShoppingListSummary {
  id: Uuid;
  title: string;
  status: 'active' | 'done' | 'archived';
  weekStartDate: IsoDate | null;
  itemCount: number;
  checkedCount: number;
  estimatedCents: number;
  createdAt: IsoDateTime;
  completedAt: IsoDateTime | null;
}

export interface ShoppingListDetail extends ShoppingListSummary {
  items: ShoppingItemDto[];
  /** Totaux par rayon (centimes). */
  byRayon: { rayon: RayonCode; count: number; estimatedCents: number }[];
  budgetCents: number | null;
  foodEstimatedCents: number;
  nonFoodEstimatedCents: number;
}

export interface AddShoppingItemRequest {
  productId?: number | null;
  label?: string; // obligatoire si pas de productId
  quantityText?: string | null;
  packages?: number;
  note?: string | null;
  source?: ShoppingItemSource;
  rayon?: RayonCode;
  isFood?: boolean;
}

export interface UpdateShoppingItemRequest {
  checked?: boolean;
  packages?: number;
  label?: string;
  quantityText?: string | null;
  note?: string | null;
  productId?: number | null;
}

export interface GenerateListRequest {
  /** Remplacer les articles « menu » existants (défaut true). Les articles manuels sont conservés. */
  replaceMenuItems?: boolean;
  /** Retirer ce qui est déjà au placard (défaut true). */
  subtractPantry?: boolean;
  /** Ajouter les articles récurrents dus (défaut true). */
  includeRecurring?: boolean;
}

export interface CompleteListRequest {
  /** Montant réel du ticket (crée une dépense). */
  actualTotalCents?: number | null;
  /** Mettre les articles alimentaires cochés au placard (défaut false). */
  moveToPantry?: boolean;
}

export interface RecurringItemInput {
  productId?: number | null;
  label: string;
  packages?: number;
  everyNWeeks?: number;
  rayon?: RayonCode;
  isFood?: boolean;
  active?: boolean;
}

export interface RecurringItemDto extends Required<Omit<RecurringItemInput, 'productId'>> {
  id: Uuid;
  product: ProductSummary | null;
  lastAddedWeek: IsoDate | null;
  /** Semaine (lundi) à laquelle il sera de nouveau ajouté. */
  nextDueWeek: IsoDate | null;
}

export interface ReportMissingRequest {
  label?: string;
  productId?: number | null;
  /** Repas en cours de préparation (pour proposer un remplacement). */
  mealId?: Uuid | null;
  note?: string | null;
}

export interface ReportMissingResponse {
  item: ShoppingItemDto;
  /** Si mealId fourni : suggestions de remplacement (Gemini ou heuristique). */
  suggestions: { kind: 'substitute' | 'other_recipe'; text: string; recipeId?: Uuid }[];
}

// =============================================================================
// Placard / DLC
// =============================================================================

export type PantryLocation = 'frigo' | 'congelateur' | 'placard';

export interface PantryItemInput {
  label: string;
  productId?: number | null;
  quantity?: number | null;
  unit?: UnitCode | null;
  location?: PantryLocation;
  expiryDate?: IsoDate | null;
  expiryKind?: 'dlc' | 'ddm' | null;
  addedVia?: 'manual' | 'voice' | 'skipped_meal' | 'shopping';
}

export interface PantryItemDto {
  id: Uuid;
  label: string;
  product: ProductSummary | null;
  ingredientKey: string | null;
  quantity: number | null;
  unit: UnitCode | null;
  location: PantryLocation;
  expiryDate: IsoDate | null;
  expiryKind: 'dlc' | 'ddm' | null;
  /** Jours restants avant la date (négatif = dépassée), null si pas de date. */
  daysLeft: number | null;
  addedVia: 'manual' | 'voice' | 'skipped_meal' | 'shopping';
  status: 'available' | 'used' | 'thrown';
  createdAt: IsoDateTime;
}

export interface UpdatePantryItemRequest extends Partial<PantryItemInput> {
  status?: 'available' | 'used' | 'thrown';
}

export interface PantryParseRequest {
  text?: string; // ou fichier audio multipart, champ "audio"
}

export interface PantryParseResponse {
  transcript: string;
  items: PantryItemInput[];
}

// =============================================================================
// Mémoire, historique, statistiques, dépenses
// =============================================================================

export type MemoryCategory = 'preference' | 'habit' | 'constraint' | 'health' | 'kitchen' | 'other';

export interface MemoryFactInput {
  text: string;
  personId?: Uuid | null;
  category?: MemoryCategory;
  active?: boolean;
}

export interface MemoryFactDto {
  id: Uuid;
  text: string;
  personId: Uuid | null;
  category: MemoryCategory;
  source: 'user' | 'voice' | 'feedback' | 'gemini' | 'system';
  active: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export type EventType =
  | 'menu_generated'
  | 'meal_cooked'
  | 'meal_skipped'
  | 'meal_moved'
  | 'meal_feedback'
  | 'recipe_created'
  | 'recipe_updated'
  | 'list_generated'
  | 'list_completed'
  | 'item_missing'
  | 'pantry_added'
  | 'pantry_used'
  | 'pantry_thrown'
  | 'absence_added'
  | 'voice_command'
  | 'memory_added'
  | 'expense_added'
  | 'catalog_imported';

export interface EventDto {
  id: number;
  type: EventType;
  payload: Record<string, unknown>;
  userId: Uuid | null;
  userName: string | null;
  /** Phrase lisible en français (« Lasagnes cuisinées mardi soir »). */
  summary: string;
  createdAt: IsoDateTime;
}

export interface HistoryQuery {
  from?: IsoDate;
  to?: IsoDate;
  type?: EventType;
  limit?: number; // défaut 50
  before?: number; // pagination par id
}

export interface StatsResponse {
  weeks: {
    weekStart: IsoDate;
    budgetCents: number | null;
    estimatedCents: number | null;
    actualCents: number | null;
    mealsPlanned: number;
    mealsCooked: number;
    mealsSkipped: number;
  }[];
  topRecipes: { recipe: RecipeSummary; count: number }[];
  avgCostPerMealCents: number | null;
  avgCostPerPortionCents: number | null;
  /** Taux de repas non cuisinés par jour de la semaine (1 = lundi). */
  skipRateByWeekday: { isoWeekday: number; rate: number; planned: number }[];
  spendByRayon: { rayon: RayonCode; cents: number }[];
  pantryThrownCount: number;
  pantryUsedCount: number;
}

export interface ExpenseInput {
  date: IsoDate;
  amountCents: number;
  store?: string;
  note?: string | null;
  weekStart?: IsoDate | null;
}

export interface ExpenseDto {
  id: Uuid;
  date: IsoDate;
  amountCents: number;
  store: string;
  note: string | null;
  weekStart: IsoDate | null;
  createdAt: IsoDateTime;
}

// =============================================================================
// Voix / assistant
// =============================================================================

export interface VoiceContext {
  /** Page courante (« week », « shopping », « recipe », « pantry »…). */
  page?: string;
  weekStart?: IsoDate;
  mealId?: Uuid;
  recipeId?: Uuid;
  /** Date du jour côté client (Europe/Paris), pour résoudre « demain », « jeudi ». */
  today?: IsoDate;
}

export type VoiceAction =
  | { type: 'add_shopping_items'; items: { label: string; quantityText?: string | null; packages?: number; productId?: number | null }[] }
  | { type: 'report_missing'; items: { label: string; productId?: number | null }[]; mealId?: Uuid | null }
  | { type: 'set_absence'; personIds: Uuid[]; personNames: string[]; startDate: IsoDate; endDate: IsoDate; slots: MealSlot[]; note?: string | null }
  | { type: 'add_recipe'; draft: RecipeDraft }
  | { type: 'add_memory_fact'; text: string; personId?: Uuid | null; category: MemoryCategory }
  | { type: 'add_pantry_items'; items: PantryItemInput[] }
  | { type: 'skip_meal'; date: IsoDate; slot: MealSlot; mealId?: Uuid | null; reason?: string | null; action: 'postpone' | 'cancel'; targetDate?: IsoDate | null; targetSlot?: MealSlot | null }
  | { type: 'mark_cooked'; date: IsoDate; slot: MealSlot; mealId?: Uuid | null }
  | { type: 'swap_meal'; date: IsoDate; slot: MealSlot; mealId?: Uuid | null; mode: SwapMode; instructions?: string | null }
  | { type: 'set_budget'; weeklyBudgetCents: number }
  | { type: 'generate_week'; weekStart: IsoDate; instructions?: string | null }
  | { type: 'feedback'; date: IsoDate; slot: MealSlot; mealId?: Uuid | null; rating: 1 | 2 | 3 | 4; comment?: string | null }
  | { type: 'answer'; text: string };

export interface VoiceInterpretRequest {
  /** Texte tapé (sinon audio multipart, champ "audio", + champ "context" JSON). */
  text?: string;
  context?: VoiceContext;
}

export interface VoiceInterpretation {
  voiceLogId: Uuid;
  transcript: string;
  /** Réponse courte à afficher/lire (« J'ai compris : … »). */
  reply: string;
  /** Actions proposées, à confirmer par l'utilisateur avant exécution. */
  actions: VoiceAction[];
}

export interface VoiceConfirmRequest {
  voiceLogId: Uuid;
  status: 'confirmed' | 'rejected';
  /** Actions finalement exécutées (éventuellement modifiées). */
  actions?: VoiceAction[];
}

// =============================================================================
// IA / médias
// =============================================================================

export interface AiStatus {
  configured: boolean;
  model: string;
  imageModel: string;
  /** Résultat du dernier test de connexion (null si jamais testé). */
  lastCheck: { ok: boolean; at: IsoDateTime; message: string } | null;
}
