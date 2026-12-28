import type {
  ActivityLevel,
  AllergenCode,
  BaseUnit,
  DietCode,
  DietFlag,
  Goal,
  MealSlot,
  RayonCode,
  RayonRef,
  RecipeCourse,
  RefItem,
  ReferenceData,
  UnitCode,
} from '@shared/api-types';

/** Référentiels métier (libellés FR). Source unique côté serveur, exposée par GET /api/reference. */

export const ALLERGENS: RefItem<AllergenCode>[] = [
  { code: 'gluten', label: 'Gluten', emoji: '🌾' },
  { code: 'crustaces', label: 'Crustacés', emoji: '🦐' },
  { code: 'oeufs', label: 'Œufs', emoji: '🥚' },
  { code: 'poissons', label: 'Poissons', emoji: '🐟' },
  { code: 'arachides', label: 'Arachides', emoji: '🥜' },
  { code: 'soja', label: 'Soja', emoji: '🫘' },
  { code: 'lait', label: 'Lait', emoji: '🥛' },
  { code: 'fruits_a_coque', label: 'Fruits à coque', emoji: '🌰' },
  { code: 'celeri', label: 'Céleri', emoji: '🥬' },
  { code: 'moutarde', label: 'Moutarde', emoji: '🟡' },
  { code: 'sesame', label: 'Sésame', emoji: '⚪' },
  { code: 'sulfites', label: 'Sulfites', emoji: '🍷' },
  { code: 'lupin', label: 'Lupin', emoji: '🌼' },
  { code: 'mollusques', label: 'Mollusques', emoji: '🦪' },
];
export const ALLERGEN_CODES = ALLERGENS.map((a) => a.code) as [AllergenCode, ...AllergenCode[]];

export const DIET_FLAGS: RefItem<DietFlag>[] = [
  { code: 'porc', label: 'Porc', emoji: '🐖' },
  { code: 'boeuf', label: 'Bœuf', emoji: '🐄' },
  { code: 'volaille', label: 'Volaille', emoji: '🐔' },
  { code: 'agneau', label: 'Agneau', emoji: '🐑' },
  { code: 'viande', label: 'Viande', emoji: '🥩' },
  { code: 'poisson', label: 'Poisson', emoji: '🐟' },
  { code: 'fruits_de_mer', label: 'Fruits de mer', emoji: '🦐' },
  { code: 'oeuf', label: 'Œuf', emoji: '🥚' },
  { code: 'laitier', label: 'Produit laitier', emoji: '🧀' },
  { code: 'gluten', label: 'Gluten', emoji: '🌾' },
  { code: 'alcool', label: 'Alcool', emoji: '🍷' },
  { code: 'miel', label: 'Miel', emoji: '🍯' },
];
export const DIET_FLAG_CODES = DIET_FLAGS.map((d) => d.code) as [DietFlag, ...DietFlag[]];

export const DIETS: (RefItem<DietCode> & { excludes: DietFlag[] })[] = [
  { code: 'vegetarien', label: 'Végétarien', emoji: '🥗', excludes: ['viande', 'porc', 'boeuf', 'volaille', 'agneau', 'poisson', 'fruits_de_mer'] },
  { code: 'vegan', label: 'Végan', emoji: '🌱', excludes: ['viande', 'porc', 'boeuf', 'volaille', 'agneau', 'poisson', 'fruits_de_mer', 'oeuf', 'laitier', 'miel'] },
  { code: 'pescetarien', label: 'Pescétarien', emoji: '🐠', excludes: ['viande', 'porc', 'boeuf', 'volaille', 'agneau'] },
  { code: 'sans_porc', label: 'Sans porc', emoji: '🚫🐖', excludes: ['porc'] },
  { code: 'sans_poisson', label: 'Sans poisson', emoji: '🚫🐟', excludes: ['poisson'] },
  { code: 'sans_fruits_de_mer', label: 'Sans fruits de mer', emoji: '🚫🦐', excludes: ['fruits_de_mer'] },
  { code: 'halal', label: 'Halal', emoji: '☪️', excludes: ['porc', 'alcool'] },
  { code: 'sans_gluten', label: 'Sans gluten', emoji: '🚫🌾', excludes: ['gluten'] },
  { code: 'sans_lactose', label: 'Sans lactose', emoji: '🚫🥛', excludes: ['laitier'] },
  { code: 'sans_alcool', label: 'Sans alcool', emoji: '🚫🍷', excludes: ['alcool'] },
];
export const DIET_CODES = DIETS.map((d) => d.code) as [DietCode, ...DietCode[]];

/** Rayons, dans l'ordre de parcours conseillé en magasin. */
export const RAYONS: RayonRef[] = [
  { code: 'fruits_legumes', label: 'Fruits & légumes', emoji: '🥕', isFood: true, order: 1, color: '#3FA34D' },
  { code: 'boulangerie', label: 'Boulangerie', emoji: '🥖', isFood: true, order: 2, color: '#C8913A' },
  { code: 'cremerie', label: 'Crèmerie & œufs', emoji: '🥛', isFood: true, order: 3, color: '#5B9BD5' },
  { code: 'fromage', label: 'Fromages', emoji: '🧀', isFood: true, order: 4, color: '#E8B923' },
  { code: 'boucherie', label: 'Boucherie & volaille', emoji: '🥩', isFood: true, order: 5, color: '#C0392B' },
  { code: 'poissonnerie', label: 'Poissonnerie', emoji: '🐟', isFood: true, order: 6, color: '#2E86C1' },
  { code: 'charcuterie_traiteur', label: 'Charcuterie & traiteur', emoji: '🍖', isFood: true, order: 7, color: '#D35454' },
  { code: 'surgeles', label: 'Surgelés', emoji: '🧊', isFood: true, order: 8, color: '#48C9B0' },
  { code: 'epicerie_salee', label: 'Épicerie salée', emoji: '🍝', isFood: true, order: 9, color: '#E67E22' },
  { code: 'conserves', label: 'Conserves', emoji: '🥫', isFood: true, order: 10, color: '#A04000' },
  { code: 'condiments_sauces', label: 'Condiments & sauces', emoji: '🧂', isFood: true, order: 11, color: '#B9770E' },
  { code: 'monde', label: 'Cuisine du monde', emoji: '🌮', isFood: true, order: 12, color: '#AF7AC5' },
  { code: 'aperitif', label: 'Apéritif', emoji: '🥨', isFood: true, order: 13, color: '#F0B27A' },
  { code: 'epicerie_sucree', label: 'Épicerie sucrée', emoji: '🍫', isFood: true, order: 14, color: '#8E5A3C' },
  { code: 'petit_dejeuner', label: 'Petit-déjeuner', emoji: '☕', isFood: true, order: 15, color: '#7B4B2A' },
  { code: 'boissons', label: 'Boissons', emoji: '🧃', isFood: true, order: 16, color: '#F39C12' },
  { code: 'alcools', label: 'Vins & alcools', emoji: '🍷', isFood: true, order: 17, color: '#7D3C98' },
  { code: 'bebe', label: 'Bébé', emoji: '🍼', isFood: true, order: 18, color: '#F5B7B1' },
  { code: 'animaux', label: 'Animaux', emoji: '🐾', isFood: false, order: 19, color: '#A0826D' },
  { code: 'hygiene_beaute', label: 'Hygiène & beauté', emoji: '🧴', isFood: false, order: 20, color: '#EC7FA9' },
  { code: 'parapharmacie', label: 'Parapharmacie', emoji: '💊', isFood: false, order: 21, color: '#58D68D' },
  { code: 'entretien', label: 'Entretien', emoji: '🧽', isFood: false, order: 22, color: '#5DADE2' },
  { code: 'maison_bazar', label: 'Maison & bazar', emoji: '🏠', isFood: false, order: 23, color: '#85929E' },
  { code: 'papeterie_multimedia', label: 'Papeterie & multimédia', emoji: '🎮', isFood: false, order: 24, color: '#5D6D7E' },
  { code: 'textile', label: 'Textile', emoji: '👕', isFood: false, order: 25, color: '#BB8FCE' },
  { code: 'autre', label: 'Autre', emoji: '🛒', isFood: false, order: 26, color: '#99A3A4' },
];
export const RAYON_CODES = RAYONS.map((r) => r.code) as [RayonCode, ...RayonCode[]];
export const RAYON_BY_CODE = new Map(RAYONS.map((r) => [r.code, r]));

export const ACTIVITY_LEVELS: (RefItem<ActivityLevel> & { factor: number; description: string })[] = [
  { code: 'sedentary', label: 'Sédentaire', emoji: '🛋️', factor: 1.2, description: 'Peu ou pas de sport, travail assis' },
  { code: 'light', label: 'Peu actif', emoji: '🚶', factor: 1.375, description: 'Sport léger 1 à 3 fois par semaine' },
  { code: 'moderate', label: 'Actif', emoji: '🚴', factor: 1.55, description: 'Sport modéré 3 à 5 fois par semaine' },
  { code: 'active', label: 'Sportif', emoji: '🏃', factor: 1.725, description: 'Sport soutenu 6 à 7 fois par semaine' },
  { code: 'very_active', label: 'Très sportif', emoji: '🏋️', factor: 1.9, description: 'Entraînement intense ou travail physique' },
];

export const GOALS: RefItem<Goal>[] = [
  { code: 'maintain', label: 'Garder la forme', emoji: '⚖️' },
  { code: 'lose', label: 'Perdre du poids', emoji: '📉' },
  { code: 'gain', label: 'Prendre du muscle', emoji: '💪' },
];

export const MEAL_SLOTS: RefItem<MealSlot>[] = [
  { code: 'breakfast', label: 'Petit-déjeuner', emoji: '🥐' },
  { code: 'lunch', label: 'Midi', emoji: '☀️' },
  { code: 'dinner', label: 'Soir', emoji: '🌙' },
];
export const MEAL_SLOT_ORDER: Record<MealSlot, number> = { breakfast: 0, lunch: 1, dinner: 2 };

export const COURSES: RefItem<RecipeCourse>[] = [
  { code: 'main', label: 'Plat', emoji: '🍲' },
  { code: 'starter', label: 'Entrée', emoji: '🥗' },
  { code: 'soup', label: 'Soupe', emoji: '🍜' },
  { code: 'salad', label: 'Salade', emoji: '🥙' },
  { code: 'side', label: 'Accompagnement', emoji: '🍚' },
  { code: 'dessert', label: 'Dessert', emoji: '🍰' },
  { code: 'breakfast', label: 'Petit-déjeuner', emoji: '🥞' },
  { code: 'snack', label: 'Goûter / en-cas', emoji: '🍪' },
];
export const COURSE_CODES = COURSES.map((c) => c.code) as [RecipeCourse, ...RecipeCourse[]];

/** Unités de recette : base et facteur de conversion vers la base (null = non convertible). */
export const UNITS: (RefItem<UnitCode> & { base: BaseUnit | null; toBase: number | null })[] = [
  { code: 'g', label: 'g', emoji: '⚖️', base: 'g', toBase: 1 },
  { code: 'kg', label: 'kg', emoji: '⚖️', base: 'g', toBase: 1000 },
  { code: 'mg', label: 'mg', emoji: '⚖️', base: 'g', toBase: 0.001 },
  { code: 'ml', label: 'ml', emoji: '💧', base: 'ml', toBase: 1 },
  { code: 'cl', label: 'cl', emoji: '💧', base: 'ml', toBase: 10 },
  { code: 'dl', label: 'dl', emoji: '💧', base: 'ml', toBase: 100 },
  { code: 'l', label: 'L', emoji: '💧', base: 'ml', toBase: 1000 },
  { code: 'piece', label: 'pièce', emoji: '🔢', base: 'piece', toBase: 1 },
  { code: 'cas', label: 'c. à soupe', emoji: '🥄', base: 'ml', toBase: 15 },
  { code: 'cac', label: 'c. à café', emoji: '🥄', base: 'ml', toBase: 5 },
  { code: 'pincee', label: 'pincée', emoji: '🤏', base: 'g', toBase: 0.5 },
  { code: 'gousse', label: 'gousse', emoji: '🧄', base: 'piece', toBase: 1 },
  { code: 'tranche', label: 'tranche', emoji: '🍞', base: 'piece', toBase: 1 },
  { code: 'botte', label: 'botte', emoji: '🌿', base: 'piece', toBase: 1 },
  { code: 'sachet', label: 'sachet', emoji: '🛍️', base: 'piece', toBase: 1 },
  { code: 'boite', label: 'boîte', emoji: '🥫', base: 'piece', toBase: 1 },
  { code: 'pot', label: 'pot', emoji: '🫙', base: 'piece', toBase: 1 },
  { code: 'verre', label: 'verre', emoji: '🥛', base: 'ml', toBase: 200 },
  { code: 'bol', label: 'bol', emoji: '🥣', base: 'ml', toBase: 350 },
  { code: 'brin', label: 'brin', emoji: '🌿', base: 'piece', toBase: 1 },
  { code: 'feuille', label: 'feuille', emoji: '🍃', base: 'piece', toBase: 1 },
  { code: 'filet', label: 'filet', emoji: '💧', base: 'ml', toBase: 10 },
  { code: 'noix', label: 'noix', emoji: '🧈', base: 'g', toBase: 10 },
  { code: 'poignee', label: 'poignée', emoji: '✋', base: 'g', toBase: 30 },
];
export const UNIT_CODES = UNITS.map((u) => u.code) as [UnitCode, ...UnitCode[]];

export function referenceData(): ReferenceData {
  return {
    allergens: ALLERGENS,
    diets: DIETS,
    dietFlags: DIET_FLAGS,
    rayons: RAYONS,
    activityLevels: ACTIVITY_LEVELS,
    goals: GOALS,
    units: UNITS,
    mealSlots: MEAL_SLOTS,
    courses: COURSES,
  };
}
