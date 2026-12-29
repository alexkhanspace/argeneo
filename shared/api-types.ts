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
  | 'sans_poisson'
  | 'sans_fruits_de_mer'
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
  /**
   * Invitation à créer SON PROPRE foyer (émise par l'administrateur, lien
   * /bienvenue?invitation=CODE) : crée un nouveau foyer séparé dont le compte est owner.
   * `householdName` est alors obligatoire. Incompatible avec `inviteCode` (400).
   */
  householdInviteCode?: string;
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
  /**
   * Administrateur de la plateforme (invitations à créer un foyer, import du catalogue
   * Leclerc partagé). Renseigné par /auth/me, /auth/login et /auth/register.
   */
  isAdmin?: boolean;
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
  /** Mode économies par défaut pour la génération du menu (GenerateWeekRequest.economy). */
  economyMode?: boolean;
  /**
   * Préférences de qualité des produits (bio, Label Rouge, premier prix, MDD) ; absent = équilibre.
   * Une mise à jour partielle est fusionnée avec les préférences existantes (null supprime une clé).
   */
  quality?: QualityPreferences;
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

// --- Invitations à créer un foyer (module `invites`, administrateur) ---------

/** pending = utilisable ; used = un foyer a été créé ; expired ; revoked = annulée par l'admin. */
export type HouseholdInviteStatus = 'pending' | 'used' | 'expired' | 'revoked';

export interface HouseholdInviteDto {
  id: Uuid;
  /** 10 caractères lisibles (sans 0/O/1/I). */
  code: string;
  /** Lien à partager : KOURSES_PUBLIC_URL + /bienvenue?invitation=CODE. */
  url: string;
  inviteeName: string | null;
  inviteeEmail: string | null;
  note: string | null;
  status: HouseholdInviteStatus;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  usedAt: IsoDateTime | null;
  revokedAt?: IsoDateTime | null;
  /** Nom du foyer créé avec l'invitation (si utilisée). */
  householdName: string | null;
}

/** POST /invites (admin). */
export interface CreateHouseholdInviteRequest {
  inviteeName?: string | null;
  inviteeEmail?: string | null;
  note?: string | null;
  /** Durée de validité en jours (1–90, défaut 30). */
  expiresInDays?: number;
}

/** GET /auth/invitation/:code (public) : n'en dit pas plus que nécessaire. */
export interface InvitationCheckResponse {
  valid: boolean;
  /** Prénom de la personne qui invite (null si code inconnu). */
  inviterName: string | null;
  /** Prénom du proche invité, s'il a été renseigné. */
  inviteeName: string | null;
  reason?: 'expired' | 'used' | 'revoked' | 'unknown';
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
  /** Origine de historyAvgCents : tickets réels (`expenses`) ou coût estimé des menus (`estimated`) ; null sans historique. */
  historySource?: 'expenses' | 'estimated' | null;
  /** Nombre de semaines prises en compte dans historyAvgCents (0 sans historique). */
  historyWeeks?: number;
  /** Paramètres de la méthode pour le niveau retenu (affichage du détail). */
  method?: {
    /** Repas planifiés par personne et par semaine (créneaux × 7). */
    mealsPerWeek: number;
    /** Coût d'une portion adulte pour un déjeuner ou un dîner (centimes). */
    mainPortionCents: number;
    /** Coût d'une portion adulte pour un petit-déjeuner (centimes). */
    breakfastPortionCents: number;
    /** Majoration pour le reste (goûters, condiments, produits de base), en %. */
    extrasPercent: number;
  };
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
  /** Colonne « statut » de l'export unifié (0–3, sens non documenté), null si absente. */
  statut?: number | null;
  /** Promotion de cette offre (export unifié), null si aucune. */
  promo?: ProductPromo | null;
}

/**
 * Mécanique principale d'une promotion Leclerc :
 *  - price_cut : BAISSE DE PRIX, le prix en rayon est déjà baissé (prix habituel = regularPriceCents) ;
 *  - instant_discount : REMISE IMMÉDIATE (BRI, bon de réduction immédiate) déduite en caisse ;
 *  - loyalty : TICKET E.LECLERC, avantage crédité sur la carte, le prix payé ne change pas ;
 *  - highlight : MISE EN AVANT, produit mis en avant (offre de lot éventuelle dans `benefit`), pas de remise ;
 *  - other : type inconnu.
 * Combinaisons : « BAISSE DE PRIX + REMISE IMMEDIATE » -> instant_discount (remise calculée depuis le prix
 * habituel) ; « BAISSE DE PRIX + TICKET E.LECLERC » -> l'avantage le plus fort des deux.
 */
export type PromoKind = 'price_cut' | 'instant_discount' | 'loyalty' | 'highlight' | 'other';

export interface ProductPromo {
  kind: PromoKind;
  /** Libellé Leclerc brut (« BAISSE DE PRIX + REMISE IMMEDIATE »). */
  type: string;
  /** Nom de l'opération commerciale (« DEPENSER MOINS 29 REVEILLON »), null si absent. */
  label: string | null;
  startsOn: IsoDate | null;
  endsOn: IsoDate | null;
  /** Prix habituel (hors promotion), en centimes. */
  regularPriceCents: number | null;
  /**
   * Remise en % (1 décimale) : price_cut / instant_discount = baisse du prix payé par rapport au prix
   * habituel ; loyalty = part du prix créditée sur la carte ; null pour highlight / other.
   */
  discountPct: number | null;
  /** Avantage lisible (« Remise immédiate de 34 % en caisse », « 20 % crédités sur la carte E.Leclerc »…). */
  benefit: string | null;
  /**
   * Prix payé en caisse par article quand la promotion s'applique (dès `minQuantity` articles) :
   * prix remisé pour instant_discount, prix en rayon pour price_cut / loyalty, null sinon.
   */
  effectivePriceCents: number | null;
  /** Promotion en cours aujourd'hui (Europe/Paris), bornes incluses. */
  active: boolean;
  /** Nombre d'articles à acheter pour bénéficier de la remise (ex. « BRI: 6.42 E / 2 UVC » -> 2). */
  minQuantity?: number | null;
  /** Montant crédité sur la carte E.Leclerc (« TEL: 1.20 Eur. »), en centimes. */
  ticketCents?: number | null;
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
  /** Produit personnel du foyer (créé à la main ou par le pack de produits frais), absent des exports Leclerc. */
  custom?: boolean;
  /** Prix indicatif (pack de produits frais) à ajuster par le foyer. */
  priceIsEstimate?: boolean;
  /** Promotion de l'offre retenue (même source que priceCents), active ou non ; null si aucune. */
  promo?: ProductPromo | null;
  /**
   * Prix payé pour un article : prix remisé si une remise immédiate est active dès 1 article,
   * sinon priceCents. priceCents reste le prix en rayon.
   */
  effectivePriceCents?: number | null;
  /** Gamme et labels de qualité, déduits de l'EAN, du libellé et du rayon (catalog/quality.ts). */
  quality?: ProductQuality;
}

/**
 * Gamme d'un produit : premier prix (Eco+) < marque distributeur (Marque Repère et ses gammes)
 * < marque (marque nationale ou produit standard sans marque, ex. fruits et légumes en vrac)
 * < haut de gamme (Nos Régions ont du Talent, Label Rouge, fermier, « Prestige »…).
 */
export type QualityTier = 'premier_prix' | 'mdd' | 'marque' | 'premium';

/** Labels reconnus (« msc » : pêche ou aquaculture durable, MSC ou ASC ; « aop_igp » : AOP, AOC, IGP). */
export type QualityLabel = 'bio' | 'label_rouge' | 'aop_igp' | 'fermier' | 'plein_air' | 'local' | 'msc';

export interface ProductQuality {
  tier: QualityTier;
  /** Labels du produit, dans l'ordre bio, label_rouge, aop_igp, fermier, plein_air, msc, local. */
  labels: QualityLabel[];
  /** Marque E.Leclerc reconnue (« Marque Repère », « Eco+ », « Bio Village », « Délisse »…), absente sinon. */
  brand?: string;
  /** Marque du distributeur E.Leclerc (Marque Repère et ses gammes, Eco+, Bio Village, NRT). */
  storeBrand?: boolean;
}

/** prix = le moins cher en caisse ; equilibre (défaut) = le moins cher sauf meilleure gamme à peine plus chère ; qualite = labels et haut de gamme favorisés (surcoût limité). */
export type QualityPriority = 'prix' | 'equilibre' | 'qualite';

/** Bio : jamais, pour les fruits et légumes, quand c'est possible (surcoût modéré), toujours (surcoût élevé accepté). */
export type BioPreference = 'jamais' | 'fruits_legumes' | 'quand_possible' | 'toujours';

/** Préférences de qualité du foyer pour le choix des produits (liens ingrédient → produit et courses). */
export interface QualityPreferences {
  priority: QualityPriority;
  /** Absent : pas de préférence (le bio n'est ni recherché ni écarté). */
  bio?: BioPreference;
  /** Écarter les premiers prix (Eco+) dès qu'une autre gamme existe à prix raisonnable. */
  avoidPremierPrix?: boolean;
  /** Viandes et volailles : Label Rouge (à défaut fermier) de préférence. */
  preferLabelRouge?: boolean;
  /** Marque distributeur (Marque Repère, Bio Village…) de préférence aux marques nationales. */
  preferMdd?: boolean;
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
  /** Dernière interrogation d'Open Food Facts (null si jamais). */
  offCheckedAt?: IsoDateTime | null;
  /** false : pas de code-barres public (EAN interne « 2… » ou produit personnel), Open Food Facts inutilisable. */
  offEligible?: boolean;
}

// --- Bons plans (GET /api/deals) -------------------------------------------------

/** Recette du foyer qui profite d'une promotion. */
export interface DealRecipeUse {
  recipeId: Uuid;
  title: string;
  emoji: string | null;
  /** Ingrédient de la recette remplacé par le produit en promotion (« crème fraîche »). */
  ingredientName: string;
  /** Économie si la recette est cuisinée une fois cette semaine (`DealsResponse.servings` portions), centimes. */
  savingsCents: number;
}

/** Promotion alimentaire active utile en cuisine. */
export interface DealPromo {
  /** Produit en promotion (`promo` renseigné, offre retenue du foyer). */
  product: ProductSummary;
  /** Prix habituel du produit (hors promotion), centimes. */
  regularPriceCents: number;
  /** Prix payé avec la promotion (net du montant crédité sur la carte pour `loyalty`), centimes. */
  dealPriceCents: number;
  /** Remise effective en % (arrondie à l'unité). */
  discountPct: number;
  /** Ingrédient de base de la cuisine (beurre, œufs, crème, pâtes, viande…). */
  staple: boolean;
  /** Clés d'ingrédients du foyer auxquelles ce produit correspond (produit équivalent). */
  ingredientKeys: string[];
  /** Recettes du foyer qui l'utilisent, meilleure économie d'abord (5 au plus). */
  recipes: DealRecipeUse[];
  /** Meilleure économie sur une recette de la semaine (0 si aucune recette ne l'utilise), centimes. */
  savingsCents: number;
  /** Intérêt (tri décroissant) : remise, usage dans les recettes du foyer, ingrédient de base. */
  score: number;
  /** Explication en français (« −30 % jusqu'au 10 janvier · pour Lasagnes bolognaise (−0,85 €) »). */
  reason: string;
}

/** Ingrédient d'une recette en promotion cette semaine. */
export interface DealIngredient {
  ingredientKey: string;
  name: string;
  productId: number;
  productLabel: string;
  discountPct: number;
  endsOn: IsoDate | null;
  savingsCents: number;
}

/** Recette du foyer classée par économie grâce aux promotions de la semaine. */
export interface DealRecipe {
  recipe: RecipeSummary;
  /** Portions chiffrées (`DealsResponse.servings`). */
  servings: number;
  /** Coût au prix habituel (sans promotion) pour `servings` portions, null si non chiffrable. */
  normalCostCents: number | null;
  /** Coût en profitant des promotions de la semaine. */
  dealCostCents: number | null;
  /** normalCostCents − dealCostCents (≥ 0). */
  savingsCents: number;
  normalCostPerServingCents: number | null;
  dealCostPerServingCents: number | null;
  /** Ingrédients en promotion (meilleure économie d'abord). */
  promoIngredients: DealIngredient[];
}

export interface DealsResponse {
  today: IsoDate;
  /** Portions retenues pour chiffrer (portions habituelles d'un repas : Σ des facteurs des personnes actives). */
  servings: number;
  /** Promotions alimentaires actives retenues (avant la limite). */
  totalPromos: number;
  /** Bons plans, plus intéressants d'abord (`limit` au plus). */
  promos: DealPromo[];
  /** Recettes du foyer compatibles (allergies, régimes) : économie décroissante, puis coût par portion. */
  recipes: DealRecipe[];
}

export interface UpdateProductRequest {
  packQty?: number | null;
  packUnit?: BaseUnit | null;
  packCount?: number | null;
  rayon?: RayonCode;
  isFood?: boolean;
  /** Produit personnel uniquement : nouveau libellé. */
  label?: string;
  /** Produit personnel uniquement : prix (centimes), null pour l'effacer. Lève le statut « prix indicatif ». */
  priceCents?: number | null;
}

/** POST /api/catalog/products : produit personnel du foyer (fruits et légumes en vrac, boucherie à la coupe…). */
export interface CreateProductRequest {
  label: string;
  rayon?: RayonCode; // défaut 'autre'
  /** Défaut : celui du rayon. */
  isFood?: boolean;
  priceCents?: number | null;
  /** Contenance ; si absente, elle est lue dans le libellé quand c'est possible (« 1 kg », « x6 »). */
  packQty?: number | null;
  packUnit?: BaseUnit | null;
  packCount?: number | null;
}

/** POST /api/catalog/fresh-pack : produits frais courants à prix indicatifs (idempotent). */
export interface FreshPackResponse {
  created: number;
  /** Déjà présents dans le foyer (non modifiés). */
  skipped: number;
  products: ProductSummary[];
}

export interface CatalogImportDto {
  id: Uuid;
  /** 'unified' : export unifié (colonne « site ») contenant les deux sources. */
  source: PriceSource | 'unified';
  /** Sources effectivement présentes dans le fichier (renseigné en fin d'import). */
  sources?: PriceSource[];
  filename: string | null;
  status: 'running' | 'done' | 'failed';
  rowsTotal: number;
  rowsImported: number;
  rowsSkipped: number;
  priceChanges: number;
  error: string | null;
  startedAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
  /** Produits créés (nouveaux EAN). */
  newProducts?: number;
  /** Lignes importées mais non disponibles (nivactif hors 1, 2, 3). */
  unavailableRows?: number;
  /** Offres de cette source absentes du fichier, passées indisponibles. */
  retiredOffers?: number;
}

export interface CatalogStats {
  totalProducts: number;
  availableProducts: number;
  bySource: { source: PriceSource; offers: number; available: number; lastImportAt: IsoDateTime | null }[];
  byRayon: { rayon: RayonCode; count: number }[];
  withPackSize: number;
  withNutrition: number;
  /** Produits personnels du foyer. */
  customProducts?: number;
  /** Produits ayant une offre disponible en promotion active aujourd'hui. */
  activePromos?: number;
}

export interface ProductSearchQuery {
  q?: string;
  rayon?: RayonCode;
  food?: boolean;
  /** true (défaut) : seulement les produits disponibles (nivactif 1, 2 ou 3). */
  availableOnly?: boolean;
  /** true : seulement les produits personnels du foyer ; false : seulement le catalogue Leclerc. */
  custom?: boolean;
  /** true : seulement les produits dont l'offre retenue est en promotion active. */
  promo?: boolean;
  page?: number;
  pageSize?: number; // défaut 30, max 100
}

/** GET /api/catalog/promos : promotions actives (remise décroissante, alimentaire d'abord). */
export interface PromoListQuery {
  food?: boolean;
  rayon?: RayonCode;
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
  /** Ne s'achète pas (eau du robinet) : coût nul, jamais ajouté aux courses. */
  notPurchased?: boolean;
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
  /** Part des ingrédients chiffrée (0–1) pour costCents. */
  costCoverage?: number;
  /** Recette archivée (supprimée de la liste, encore référencée par d'anciens repas). */
  archived?: boolean;
  /** Origine de la photo : générée par Gemini ou envoyée par le foyer. */
  imageSource?: 'generated' | 'upload' | null;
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
  /**
   * Couverture du calcul nutritionnel (0–1) : part du poids des ingrédients (hors eau et
   * facultatifs) dont les valeurs sont connues ; 1 pour une valeur saisie sur la recette.
   */
  nutritionCoverage?: number;
  /** Origine de `nutritionPerServing` : calcul d'après les ingrédients ou valeur saisie (Gemini, à la main). */
  nutritionSource?: NutritionSource | null;
}

/** Brouillon produit par Gemini (dictée, texte libre, suggestion). Non enregistré. */
export interface RecipeDraft extends RecipeInput {
  /** Ce que Gemini a compris / hypothèses faites, à relire. */
  assumptions?: string[];
  /** Transcription de la dictée (envoi audio). */
  transcript?: string;
}

/** PATCH /api/recipes/:id */
export interface UpdateRecipeRequest {
  isFavorite?: boolean;
  frequency?: RecipeFrequency | null;
  /** false : restaure une recette archivée (annuler une suppression). */
  archived?: boolean;
}

/** POST /api/recipes/starter-pack : grands classiques familiaux (idempotent, sans doublon de titre). */
export interface StarterPackResponse {
  created: number;
  /** Déjà présents dans le foyer (même titre), non modifiés. */
  skipped: number;
  recipes: RecipeSummary[];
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
  /** Idées qui utilisent les promotions alimentaires de la semaine (dites dans `assumptions`). */
  usePromos?: boolean;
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
  /** Origine du lien : choisi par le foyer, par Gemini ou automatiquement ; null sans lien. */
  source?: 'auto' | 'gemini' | 'user' | null;
  /** Ne s'achète pas (eau du robinet) : aucun produit nécessaire. */
  notPurchased?: boolean;
}

/** PUT /api/ingredients/links/:ingredientKey — null oublie le lien (retour au rapprochement automatique). */
export interface SetIngredientLinkRequest {
  productId: number | null;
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
  /** Titre affichable : titleOverride, sinon titre de la recette, « Restes : … », « Repas à l'extérieur », « Repas libre » ou « À planifier ». */
  title?: string;
  /** Lundi de la semaine du repas. */
  weekStart?: IsoDate;
  /** Portions calculées (présents × facteur + invités), avant forçage et restes. */
  computedServings?: number;
  /** Portions cuisinées en plus pour des repas « restes » prévus (déjà incluses dans `servings`). */
  leftoverServings?: number;
  /** Repas « restes » : repas d'origine (même semaine), null si inconnu. */
  leftoversOf?: { mealId: Uuid; date: IsoDate; slot: MealSlot; recipe: RecipeSummary | null } | null;
  /**
   * Apports estimés d'une portion « adulte » (facteur 1) de la recette du repas (recette d'origine
   * pour des restes) ; null sans recette ou si moins de 70 % du poids des ingrédients est chiffré.
   */
  nutrition?: MealNutrition | null;
}

/** Origine des valeurs nutritionnelles : calcul d'après les ingrédients, ou valeur saisie sur la recette. */
export type NutritionSource = 'computed' | 'recipe';

export interface MealNutrition {
  /** Apports d'une portion adulte (kcal, protéines, glucides dont sucres, lipides dont saturés, fibres, sel en g). */
  perPortion: Nutrition;
  /** Part du poids des ingrédients dont les valeurs sont connues (0–1) ; 1 pour une valeur saisie. */
  coverage: number;
  source?: NutritionSource;
}

/** Apports estimés du jour pour une personne présente (repas chiffrés seulement). */
export interface PersonDayNutrition {
  personId: Uuid;
  name: string;
  /** Σ apports d'une portion × facteur de portion de la personne, sur les repas chiffrés du jour. */
  kcal: number;
  /** Besoins rapportés aux repas comptés : kcalPerDay × targetShare (arrondi à 10 kcal). */
  kcalTarget: number;
  proteins: number;
  carbs: number;
  sugars?: number;
  fat: number;
  saturatedFat?: number;
  fiber: number;
  salt: number;
  /** Besoins estimés de la journée (profil de la personne). */
  kcalPerDay?: number;
  /** Part des besoins du jour couverte par les repas comptés (petit-déjeuner 0,25, midi 0,35, soir 0,30). */
  targetShare?: number;
  portionFactor?: number;
  /** Repas chiffrés comptés. */
  mealCount?: number;
  /** Repas où la personne est présente sans valeurs connues (extérieur, libre, à planifier, recette non chiffrée). */
  missingMeals?: number;
}

export interface DayNutrition {
  /** Personnes actives présentes à au moins un repas chiffré du jour (ordre du foyer). */
  perPerson: PersonDayNutrition[];
}

export interface WeekDayDto {
  date: IsoDate;
  meals: MealDto[]; // triés breakfast, lunch, dinner (uniquement les créneaux planifiés)
  /** Apports du jour par personne (null si aucun repas chiffré ce jour-là). */
  nutrition?: DayNutrition | null;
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
  /** Créneaux planifiés par le foyer (affichage de la grille). */
  slots?: MealSlot[];
  /** Repas encore « à planifier » (créneau de recette sans recette). */
  toPlanCount?: number;
  /**
   * Réponse de POST /weeks/:start/generate uniquement : consignes comprises (résumés lisibles,
   * ex. « viande à chaque repas », « poisson le vendredi ») et morceaux non compris (texte saisi).
   * Aussi résumées dans `generationNotes` (« Consignes comprises : … »).
   */
  understoodInstructions?: string[];
  ignoredInstructions?: string[];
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
  /** false : planification heuristique sans Gemini (défaut true). */
  useAi?: boolean;
  /**
   * Mode économies : coût par portion bas et recettes profitant des promotions de la semaine
   * (défaut : réglage du foyer `settings.economyMode`, sinon false).
   */
  economy?: boolean;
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
  /** Repas « restes » : repas d'origine (même semaine, plus tôt) ; absent = repas précédent deviné, null = aucun. */
  leftoversOfMealId?: Uuid | null;
  /**
   * « Replanifier ce repas » : 'planned' rouvre un repas cuisiné ou non cuisiné (statut remis à
   * « prévu », date de cuisson / raison effacées). Avec `recipeId: null`, il redevient « à planifier ».
   */
  status?: 'planned';
}

export type SwapMode = 'other' | 'cheaper' | 'faster' | 'healthier' | 'use_expiring';

export interface SwapMealRequest {
  mode: SwapMode;
  /** Consigne du moment (« végétarien ») : prioritaire sur celles de la semaine et du foyer. */
  instructions?: string;
  /** false : pas d'idée nouvelle de l'assistant IA (préchargement). Défaut : true. */
  useAi?: boolean;
  /** Recettes déjà proposées à ne plus proposer (« d'autres idées »). */
  excludeRecipeIds?: Uuid[];
}

export interface SwapProposal {
  /** Recette existante du foyer, ou brouillon nouvelle recette (Gemini). */
  recipe: RecipeSummary | null;
  draft: RecipeDraft | null;
  reason: string;
  estimatedCostCents: number | null;
  /**
   * Apports d'une portion adulte de la recette proposée (même forme que `MealDto.nutrition`) ;
   * absent si le serveur ne le calcule pas encore (le front se replie alors sur
   * `RecipeDetail.nutritionPerServing` ou `draft.nutritionPerServing`).
   */
  nutrition?: MealNutrition | null;
}

export interface SkipMealRequest {
  reason?: string;
  /** postpone : la recette est déplacée vers targetDate/targetSlot (échange si occupé) ;
   *  cancel : le repas est annulé et ses ingrédients frais vont au placard. */
  action: 'postpone' | 'cancel';
  targetDate?: IsoDate;
  targetSlot?: MealSlot;
  /** cancel : mettre les ingrédients au placard (défaut true ; false si les courses n'ont pas été faites). */
  addToPantry?: boolean;
}

export interface SkipMealResponse {
  meal: MealDto;
  movedTo: MealDto | null;
  pantryItemsCreated: PantryItemDto[];
  /** postpone vers un créneau occupé : repas libre qui a reçu la recette décalée. */
  displaced?: MealDto | null;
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
  /** Prénom de la personne. */
  personName?: string;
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
  /** Besoin restant à acheter (lignes « menu », après déduction du placard), en unité de base. */
  neededQty: number | null;
  baseUnit: BaseUnit | null;
  /** Quantité lisible (« 2 paquets · 750 g nécessaires (250 g au placard) », ou texte saisi). */
  quantityText: string | null;
  packages: number;
  /** Prix d'un conditionnement (remise immédiate active déduite), null si inconnu. */
  priceCents: number | null;
  /** packages × priceCents (remise par lot comprise), null si prix inconnu. */
  estimatedCents: number | null;
  rayon: RayonCode;
  isFood: boolean;
  source: ShoppingItemSource;
  /** Repas qui utilisent cet article (pour l'info « pour : lasagnes, quiche »). */
  usedFor: { mealId: Uuid; date: IsoDate; slot: MealSlot; title: string }[];
  checked: boolean;
  note: string | null;
  /** Coché à (null si non coché). */
  checkedAt?: IsoDateTime | null;
  /** Article récurrent à l'origine de la ligne (source 'recurring'). */
  recurringItemId?: Uuid | null;
  createdAt?: IsoDateTime;
  /**
   * Lignes « menu » : valeur (centimes) de ce qui restera après les repas de la semaine (paquets ×
   * contenance − besoin, au prix payé), rangé au placard à la fin des courses ; 0 s'il ne reste rien,
   * absent si l'achat ou le besoin n'est pas chiffrable.
   */
  leftoverCents?: number;
  /** Reste lisible (« 1,9 kg restera au placard »), absent s'il ne reste rien. */
  leftoverText?: string;
  /**
   * Liste active, ligne « menu » non cochée : produit ÉQUIVALENT en promotion active qui couvre le même
   * besoin pour moins cher en caisse (POST /shopping/items/:id/adopt-promo pour l'adopter) ; absent sinon.
   */
  promoAlternative?: ShoppingPromoAlternative | null;
  /**
   * Lignes « menu » : pourquoi ce produit a été choisi parmi les équivalents (« Bio, comme vous le
   * préférez pour les fruits et légumes (+0,40 €) », « Le moins cher pour 600 g », « Votre produit
   * pour cet ingrédient ») ; absent pour les lignes saisies ou générées avant ce champ.
   */
  choiceReason?: string;
}

/** Produit équivalent en promotion, moins cher en caisse pour le besoin de la ligne. */
export interface ShoppingPromoAlternative {
  product: ProductSummary;
  /** Économie en caisse pour le besoin de la ligne (centimes, > 0). */
  savingCents: number;
  /** « Remise immédiate de 34 % en caisse jusqu'au 3 janv. : 1 paquet pour 2,10 € au lieu de 3,29 €. » */
  reason: string;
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
  /** Dernière génération depuis le menu, null si jamais générée. */
  generatedAt?: IsoDateTime | null;
  /** Montant du ticket (dépense rattachée à la liste), null sinon. */
  actualCents?: number | null;
}

/** Bilan de la dernière génération depuis le menu (POST /shopping/lists/from-week/:start). */
export interface ShoppingGenerationInfo {
  weekStart: IsoDate;
  generatedAt: IsoDateTime;
  /** Repas pris en compte (prévus avec une recette, à venir sauf includePastMeals). */
  mealCount: number;
  /** Lignes « menu » de la liste après génération. */
  menuItemCount: number;
  /** Lignes « menu » cochées conservées (même clé). */
  keptCheckedCount: number;
  /** Articles récurrents ajoutés. */
  recurringAdded: string[];
  /** Produits de base non ajoutés (sel, poivre, huile…) : `includeStaples: true` pour les ajouter. */
  skippedStaples: string[];
  /** Ingrédients facultatifs non ajoutés : `includeOptional: true` pour les ajouter. */
  skippedOptional: string[];
  /** Besoins couverts par le placard : ligne retirée (`fully`) ou réduite. */
  pantry: { label: string; pantryLabel: string; fully: boolean }[];
}

export interface ShoppingListDetail extends ShoppingListSummary {
  items: ShoppingItemDto[];
  /** Totaux par rayon (centimes), dans l'ordre de parcours du magasin. */
  byRayon: { rayon: RayonCode; count: number; estimatedCents: number; checkedCount?: number }[];
  budgetCents: number | null;
  foodEstimatedCents: number;
  nonFoodEstimatedCents: number;
  /** Total estimé des articles cochés (« dans le caddie »). */
  checkedEstimatedCents?: number;
  /** Articles sans prix connu (non comptés dans les totaux). */
  unpricedCount?: number;
  /** Semaine de menu liée : coût estimé des repas (centimes), null si inconnu. */
  weekEstimatedCostCents?: number | null;
  lastGeneration?: ShoppingGenerationInfo | null;
  /** Valeur totale des restes après les repas (somme des `leftoverCents`), rangés au placard à la fin des courses. */
  leftoverEstimatedCents?: number;
  /** Liste active : économies déjà comprises dans le total grâce aux promotions (baisse de prix, remise immédiate). */
  promoSavingsCents?: number;
  /** Liste active : économies possibles en adoptant les alternatives en promotion (somme des `savingCents`). */
  possibleSavingsCents?: number;
  /** Réponse de POST /complete uniquement. */
  completion?: { expenseId: Uuid | null; pantryItemsCreated: number; carriedOver: number };
}

/** GET /shopping/lists */
export interface ShoppingListsQuery {
  status?: 'active' | 'done' | 'archived';
  limit?: number; // défaut 30, max 100
}

export interface AddShoppingItemRequest {
  productId?: number | null;
  label?: string; // obligatoire si pas de productId
  quantityText?: string | null;
  packages?: number;
  note?: string | null;
  /** manual (défaut), voice, missing ou recurring ; 'menu' est réservé à la génération. */
  source?: ShoppingItemSource;
  rayon?: RayonCode;
  isFood?: boolean;
  /**
   * Identifiant de l'opération côté client (file hors ligne, 1–100 caractères) : un second envoi avec
   * le même identifiant sur la même liste n'ajoute rien et renvoie l'article déjà ajouté (`200`).
   */
  clientOpId?: string;
}

/** POST /shopping/items/:id/adopt-promo (corps facultatif). */
export interface AdoptPromoRequest {
  /** Produit en promotion à adopter (celui de `promoAlternative` par défaut). */
  productId?: number;
}

export interface UpdateShoppingItemRequest {
  checked?: boolean;
  packages?: number;
  label?: string;
  quantityText?: string | null;
  note?: string | null;
  productId?: number | null;
  rayon?: RayonCode;
  isFood?: boolean;
  /**
   * Avec productId : mémoriser ce produit pour l'ingrédient (recettes, prochaines listes).
   * Défaut true pour une ligne « menu », false sinon.
   */
  rememberProduct?: boolean;
}

export interface GenerateListRequest {
  /** Remplacer les articles « menu » existants (défaut true). Les articles manuels sont conservés. */
  replaceMenuItems?: boolean;
  /** Retirer ce qui est déjà au placard (défaut true). */
  subtractPantry?: boolean;
  /** Ajouter les articles récurrents dus (défaut true). */
  includeRecurring?: boolean;
  /** Ajouter aussi les produits de base (sel, poivre, huile, épices…) (défaut false). */
  includeStaples?: boolean;
  /** Ajouter aussi les ingrédients facultatifs (défaut false). */
  includeOptional?: boolean;
  /** Compter aussi les repas déjà passés de la semaine (défaut false). */
  includePastMeals?: boolean;
}

export interface CompleteListRequest {
  /** Montant réel du ticket (crée une dépense). */
  actualTotalCents?: number | null;
  /** Mettre les articles alimentaires cochés au placard (défaut false). */
  moveToPantry?: boolean;
  /** Reporter les articles non cochés sur la nouvelle liste active (défaut false). */
  carryOverUnchecked?: boolean;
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
  /** true : l'article était déjà sur la liste (pas de doublon). */
  alreadyListed?: boolean;
  /** Articles du placard passés « utilisé » (il n'y en a plus). */
  pantryItemsUsed?: PantryItemDto[];
  /** Origine des remplacements proposés, null sans repas. */
  suggestionsSource?: 'gemini' | 'heuristic' | null;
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
  /** Renseigné par POST /pantry/parse : expression de date comprise (« le 5 », « mardi »). Ignoré à l'enregistrement. */
  dateText?: string | null;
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
  /** Quantité dans l'unité de base (g, ml, pièce), null si non convertible. */
  quantityBase?: number | null;
  baseUnit?: BaseUnit | null;
  /** Date de passage en « utilisé » ou « jeté », null sinon. */
  consumedAt?: IsoDateTime | null;
  updatedAt?: IsoDateTime;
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
  /** gemini : analyse par l'IA ; rules : analyse simplifiée de repli (texte uniquement). */
  source?: 'gemini' | 'rules';
  /** Avertissement à afficher (ex. analyse simplifiée), null sinon. */
  notice?: string | null;
}

export interface PantryListQuery {
  /** Défaut available ; all = tous les statuts. */
  status?: 'available' | 'used' | 'thrown' | 'all';
  location?: PantryLocation;
}

/** GET /pantry/stats : bilan anti-gaspillage d'une période (défaut : mois en cours). */
export interface PantryStats {
  from: IsoDate;
  to: IsoDate;
  /** Articles ajoutés pendant la période. */
  added: number;
  /** Articles marqués « utilisé » / « jeté » pendant la période. */
  used: number;
  thrown: number;
  /** État actuel du placard. */
  available: number;
  /** Disponibles dont la date est dépassée. */
  expired: number;
  /** Disponibles à consommer dans les 3 jours (aujourd'hui compris, dépassés exclus). */
  expiringSoon: number;
  /** Disponibles par emplacement. */
  byLocation: Record<PantryLocation, number>;
}

// =============================================================================
// Mémoire, historique, statistiques, dépenses
// =============================================================================

export type MemoryCategory = 'preference' | 'habit' | 'constraint' | 'health' | 'kitchen' | 'other';

/** Origine d'un fait : saisie, voix (« retiens que… »), avis, proposition de l'IA ou des règles de l'app. */
export type MemoryFactSource = 'user' | 'voice' | 'feedback' | 'gemini' | 'system';

export interface MemoryFactInput {
  text: string;
  personId?: Uuid | null;
  /** Défaut : deviné d'après le texte (habitude, contrainte, santé…), sinon « preference ». */
  category?: MemoryCategory;
  active?: boolean;
  /** Origine (défaut « user ») : renvoyer celle d'une proposition acceptée (POST /memory/suggest). */
  source?: MemoryFactSource;
}

export interface MemoryFactDto {
  id: Uuid;
  text: string;
  personId: Uuid | null;
  category: MemoryCategory;
  source: MemoryFactSource;
  active: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** GET /memory/facts : filtres facultatifs. */
export interface MemoryFactsQuery {
  active?: boolean;
  personId?: Uuid;
  category?: MemoryCategory;
}

/** Proposition de fait (POST /memory/suggest), à valider par l'utilisateur puis POST /memory/facts. */
export interface MemoryFactSuggestion extends MemoryFactInput {
  text: string;
  personId: Uuid | null;
  category: MemoryCategory;
  source: 'gemini' | 'system';
  /** Pourquoi ce fait est proposé (« 3 repas du mardi soir non cuisinés ces dernières semaines »). */
  reason: string;
}

/** POST /memory/suggest/dismiss : propositions refusées, à ne plus reproposer. */
export interface DismissMemorySuggestionsRequest {
  texts: string[];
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
  | 'catalog_imported'
  | 'invite_created'
  | 'invite_used';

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
  /** Un type, ou plusieurs (tableau, envoyé séparé par des virgules). */
  type?: EventType | EventType[];
  limit?: number; // défaut 50, max 200
  before?: number; // pagination par id : passer l'id du dernier événement reçu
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
  /** Période couverte (lundi de la première semaine → dimanche de la semaine en cours). */
  period?: { from: IsoDate; to: IsoDate; weeks: number };
  /** Totaux de la période (mêmes définitions que `weeks`). */
  totals?: {
    budgetCents: number | null;
    estimatedCents: number | null;
    actualCents: number | null;
    mealsPlanned: number;
    mealsCooked: number;
    mealsSkipped: number;
    /** Moyenne des dépenses réelles sur les semaines renseignées. */
    avgWeeklyActualCents: number | null;
  };
  /** Raisons les plus fréquentes des repas non cuisinés. */
  skipReasons?: { reason: string; count: number }[];
}

export interface ExpenseInput {
  date: IsoDate;
  amountCents: number;
  store?: string;
  note?: string | null;
  /** Semaine de menu concernée (ramenée au lundi) ; rattachée si cette semaine existe. */
  weekStart?: IsoDate | null;
  /** Liste de courses terminée correspondante (du foyer). */
  listId?: Uuid | null;
}

export interface ExpenseDto {
  id: Uuid;
  date: IsoDate;
  amountCents: number;
  store: string;
  note: string | null;
  /** Semaine de menu rattachée (null : comptée dans la semaine du ticket). */
  weekStart: IsoDate | null;
  createdAt: IsoDateTime;
  listId?: Uuid | null;
  /** Semaine dans laquelle la dépense est comptée (statistiques, budget). */
  countedWeekStart?: IsoDate;
  /** Prénom de l'utilisateur qui l'a saisie, si connu. */
  createdByName?: string | null;
}

/** GET /expenses : filtres facultatifs (dates du ticket, bornes incluses). */
export interface ExpensesQuery {
  from?: IsoDate;
  to?: IsoDate;
  limit?: number; // défaut 200, max 500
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

/** Repas visé par une action vocale (aperçu affiché sur la carte de confirmation). */
export interface VoiceMealRef {
  id: Uuid;
  date: IsoDate;
  slot: MealSlot;
  /** Titre affiché (titre forcé, recette, ou « Restes », « Repas dehors »…). */
  title: string;
  emoji: string | null;
  imageUrl: string | null;
  course: RecipeCourse | null;
  recipeId: Uuid | null;
  kind: MealKind;
  status: MealStatus;
}

/** Article dicté (courses ou manque). `product` : correspondance trouvée dans le catalogue (aperçu). */
export interface VoiceShoppingItem {
  label: string;
  quantityText?: string | null;
  packages?: number;
  productId?: number | null;
  product?: ProductSummary | null;
}

export type VoiceAction =
  | { type: 'add_shopping_items'; items: VoiceShoppingItem[] }
  | { type: 'report_missing'; items: VoiceShoppingItem[]; mealId?: Uuid | null; meal?: VoiceMealRef | null }
  | { type: 'set_absence'; personIds: Uuid[]; personNames: string[]; startDate: IsoDate; endDate: IsoDate; slots: MealSlot[]; note?: string | null }
  | { type: 'add_recipe'; draft: RecipeDraft }
  | { type: 'add_memory_fact'; text: string; personId?: Uuid | null; category: MemoryCategory; personName?: string | null }
  | { type: 'add_pantry_items'; items: PantryItemInput[] }
  | {
      type: 'skip_meal';
      date: IsoDate;
      slot: MealSlot;
      mealId?: Uuid | null;
      reason?: string | null;
      action: 'postpone' | 'cancel';
      targetDate?: IsoDate | null;
      targetSlot?: MealSlot | null;
      meal?: VoiceMealRef | null;
      /** Repas déjà prévu sur le créneau cible (il sera échangé). */
      targetMeal?: VoiceMealRef | null;
    }
  | { type: 'mark_cooked'; date: IsoDate; slot: MealSlot; mealId?: Uuid | null; meal?: VoiceMealRef | null }
  | { type: 'swap_meal'; date: IsoDate; slot: MealSlot; mealId?: Uuid | null; mode: SwapMode; instructions?: string | null; meal?: VoiceMealRef | null }
  | { type: 'set_budget'; weeklyBudgetCents: number }
  | { type: 'generate_week'; weekStart: IsoDate; instructions?: string | null }
  | { type: 'feedback'; date: IsoDate; slot: MealSlot; mealId?: Uuid | null; rating: 1 | 2 | 3 | 4; comment?: string | null; meal?: VoiceMealRef | null }
  | { type: 'answer'; text: string };

export type VoiceActionType = VoiceAction['type'];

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
  /** Origine : Gemini, ou analyse simplifiée du texte quand l'IA n'est pas disponible. */
  source?: 'gemini' | 'fallback';
  /** Date du jour retenue pour résoudre « demain », « jeudi »… */
  today?: IsoDate;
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

/**
 * Cause d'un échec Gemini, dans `error.details.reason` des réponses `503 gemini_unavailable`
 * (absente quand l'IA n'est pas configurée). Le message français reste la référence à afficher.
 */
export type AiFailureReason =
  | 'auth'
  | 'quota'
  | 'model_not_found'
  | 'precondition'
  | 'bad_request'
  | 'server'
  | 'network'
  | 'timeout'
  | 'blocked'
  | 'recitation'
  | 'empty'
  | 'invalid_output'
  | 'no_image';
