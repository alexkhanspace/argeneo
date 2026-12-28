import type { AllergenCode, DietFlag, MealSlot, RecipeCourse, RecipeFrequency, RecipeListQuery, RecipeOrigin, UnitCode } from '@shared/api-types';
import type { BrandTone } from '@/lib/visual';

/** Types de plat (ordre d'affichage, libellés FR) — repli si le référentiel n'est pas encore chargé. */
export const COURSE_OPTIONS: { code: RecipeCourse; label: string; plural: string; emoji: string }[] = [
  { code: 'main', label: 'Plat', plural: 'Plats', emoji: '🍲' },
  { code: 'starter', label: 'Entrée', plural: 'Entrées', emoji: '🥗' },
  { code: 'soup', label: 'Soupe', plural: 'Soupes', emoji: '🍜' },
  { code: 'salad', label: 'Salade', plural: 'Salades', emoji: '🥙' },
  { code: 'side', label: 'Accompagnement', plural: 'Accompagnements', emoji: '🍚' },
  { code: 'dessert', label: 'Dessert', plural: 'Desserts', emoji: '🍰' },
  { code: 'breakfast', label: 'Petit-déjeuner', plural: 'Petits-déjeuners', emoji: '🥞' },
  { code: 'snack', label: 'Goûter', plural: 'Goûters', emoji: '🍪' },
];

export const COURSE_BY_CODE = Object.fromEntries(COURSE_OPTIONS.map((c) => [c.code, c])) as Record<RecipeCourse, (typeof COURSE_OPTIONS)[number]>;

/** Ton de marque d'un type de plat (pastilles, dégradés). */
export const COURSE_TONE: Record<RecipeCourse, BrandTone> = {
  main: 'tomato',
  starter: 'basil',
  soup: 'saffron',
  salad: 'basil',
  side: 'saffron',
  dessert: 'aubergine',
  breakfast: 'saffron',
  snack: 'blueberry',
};

export const ORIGIN_LABEL: Record<RecipeOrigin, { label: string; emoji: string; tone: BrandTone }> = {
  family: { label: 'Recette de famille', emoji: '🏡', tone: 'tomato' },
  gemini: { label: 'Idée de Gemini', emoji: '✨', tone: 'aubergine' },
  import: { label: 'Grand classique', emoji: '📚', tone: 'blueberry' },
};

export const FREQUENCY_OPTIONS: { value: RecipeFrequency; label: string; hint: string; emoji: string }[] = [
  { value: 'often', label: 'Souvent', hint: 'Un incontournable de la maison', emoji: '🔁' },
  { value: 'sometimes', label: 'De temps en temps', hint: 'Revient quand on y pense', emoji: '🙂' },
  { value: 'rarely', label: 'Rarement', hint: 'Pour les grandes occasions', emoji: '🎉' },
];

export const FREQUENCY_LABEL: Record<RecipeFrequency, string> = { often: 'Souvent', sometimes: 'De temps en temps', rarely: 'Rarement' };

export const DIFFICULTY_OPTIONS: { value: 1 | 2 | 3; label: string; hint: string }[] = [
  { value: 1, label: 'Facile', hint: 'À la portée de tous' },
  { value: 2, label: 'Moyen', hint: 'Un peu de technique' },
  { value: 3, label: 'Difficile', hint: 'Pour les jours où l’on a le temps' },
];

export const DIFFICULTY_LABEL: Record<1 | 2 | 3, string> = { 1: 'Facile', 2: 'Moyen', 3: 'Difficile' };

export const SLOT_OPTIONS: { value: MealSlot; label: string; emoji: string }[] = [
  { value: 'breakfast', label: 'Petit-déjeuner', emoji: '🥐' },
  { value: 'lunch', label: 'Midi', emoji: '☀️' },
  { value: 'dinner', label: 'Soir', emoji: '🌙' },
];

export type RecipeSort = NonNullable<RecipeListQuery['sort']>;

export const SORT_OPTIONS: { value: RecipeSort; label: string }[] = [
  { value: 'title', label: 'Ordre alphabétique' },
  { value: 'recent', label: 'Modifiées récemment' },
  { value: 'cooked', label: 'Les plus cuisinées' },
  { value: 'rating', label: 'Les mieux notées' },
  { value: 'cost', label: 'Les moins chères' },
  { value: 'time', label: 'Les plus rapides' },
];

/** Seuil du filtre « Rapide » (minutes, préparation + cuisson). */
export const FAST_MINUTES = 30;

/** Allergènes UE (repli si le référentiel n'est pas chargé). */
export const ALLERGEN_FALLBACK: { code: AllergenCode; label: string; emoji: string }[] = [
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

/** Marqueurs de régime (repli si le référentiel n'est pas chargé). */
export const DIET_FLAG_FALLBACK: { code: DietFlag; label: string; emoji: string }[] = [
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

/** Unités proposées dans l'éditeur (libellés courts, ordre d'usage). */
export const UNIT_OPTIONS: { value: UnitCode | ''; label: string }[] = [
  { value: '', label: 'pièce(s)' },
  { value: 'g', label: 'g' },
  { value: 'kg', label: 'kg' },
  { value: 'ml', label: 'ml' },
  { value: 'cl', label: 'cl' },
  { value: 'l', label: 'L' },
  { value: 'cas', label: 'c. à soupe' },
  { value: 'cac', label: 'c. à café' },
  { value: 'pincee', label: 'pincée' },
  { value: 'gousse', label: 'gousse' },
  { value: 'tranche', label: 'tranche' },
  { value: 'botte', label: 'botte' },
  { value: 'sachet', label: 'sachet' },
  { value: 'boite', label: 'boîte' },
  { value: 'pot', label: 'pot' },
  { value: 'verre', label: 'verre' },
  { value: 'bol', label: 'bol' },
  { value: 'brin', label: 'brin' },
  { value: 'feuille', label: 'feuille' },
  { value: 'filet', label: 'filet' },
  { value: 'noix', label: 'noix' },
  { value: 'poignee', label: 'poignée' },
  { value: 'dl', label: 'dl' },
  { value: 'mg', label: 'mg' },
];

/** Emojis culinaires du sélecteur, par famille. */
export const FOOD_EMOJI_GROUPS: { label: string; emojis: string[] }[] = [
  { label: 'Plats', emojis: ['🍲', '🍝', '🍛', '🥘', '🍜', '🍕', '🥧', '🫕', '🍔', '🌮', '🌯', '🥙', '🥪', '🍱', '🍣', '🥟', '🍤', '🍚', '🥗', '🍳'] },
  { label: 'Viandes et poissons', emojis: ['🍗', '🍖', '🥩', '🥓', '🌭', '🐟', '🐠', '🦐', '🦞', '🦀', '🦪', '🐔', '🥚'] },
  { label: 'Légumes', emojis: ['🥕', '🥔', '🍅', '🥦', '🥬', '🥒', '🌽', '🧅', '🧄', '🍆', '🫑', '🌶️', '🍄', '🥑', '🫛', '🫘', '🎃', '🥗'] },
  { label: 'Fruits', emojis: ['🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐', '🍒', '🍑', '🥭', '🍍', '🥥', '🥝'] },
  { label: 'Crèmerie et boulangerie', emojis: ['🧀', '🧈', '🥛', '🍞', '🥖', '🥐', '🥨', '🥯', '🧇', '🥞'] },
  { label: 'Desserts', emojis: ['🍰', '🎂', '🧁', '🍮', '🍩', '🍪', '🍫', '🍦', '🍨', '🥮', '🍯'] },
  { label: 'Boissons', emojis: ['☕', '🍵', '🧃', '🥤', '🍷', '🍺', '🧋'] },
];

/** Exemples de dictée (fenêtre « Dicter une recette »). */
export const DICTATION_EXAMPLES = [
  'Le gratin de mamie\u00A0: un kilo de pommes de terre, 50 cl de crème, deux gousses d’ail, une heure au four à 180 degrés.',
  'Pâtes au thon pour 4\u00A0: 400 g de penne, une boîte de thon, une brique de coulis de tomate, du basilic. 15 minutes.',
  'Crumble aux pommes\u00A0: 6 pommes, 100 g de beurre, 150 g de farine, 100 g de sucre. 40 minutes au four.',
];

/** Suggestions de mots-clés pour l'éditeur. */
export const TAG_SUGGESTIONS = ['rapide', 'enfants', 'batch cooking', 'hiver', 'été', 'végétarien', 'économique', 'four', 'sans four', 'réconfort', 'apéro', 'fête', 'léger', 'restes'];
