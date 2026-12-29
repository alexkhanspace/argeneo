import type { MacroKey, NutrientKey, NutritionTone } from './model';

/**
 * Couleurs des marques (barres, pastilles) de la nutrition. Palette catégorielle protéines /
 * glucides / lipides vérifiée (bande de luminosité, séparation daltonisme, contraste) en clair
 * sur #ffffff et en sombre sur #221b17 : le safran du design system étant trop clair pour une
 * marque, les glucides prennent un safran foncé (#c98a10 / #c99230). Le texte reste en encre.
 */
export const MACRO_FILL: Record<MacroKey, string> = {
  proteins: 'bg-blueberry',
  carbs: 'bg-[#c98a10] dark:bg-[#c99230]',
  fat: 'bg-aubergine',
};

/** Piste d'une jauge : un cran plus clair de la même teinte. */
const TRACK: Record<'proteins' | 'carbs' | 'fat' | 'fiber' | 'salt', string> = {
  proteins: 'bg-blueberry-soft',
  carbs: 'bg-saffron-soft',
  fat: 'bg-aubergine-soft',
  fiber: 'bg-basil-soft',
  salt: 'bg-surface-3',
};

const FILL: Record<'proteins' | 'carbs' | 'fat' | 'fiber' | 'salt', string> = {
  ...MACRO_FILL,
  fiber: 'bg-basil',
  salt: 'bg-ink-faint',
};

/** Famille de couleur d'un nutriment (« dont sucres » suit les glucides, « dont saturés » les lipides). */
function family(key: NutrientKey): keyof typeof FILL {
  if (key === 'sugars') return 'carbs';
  if (key === 'saturatedFat') return 'fat';
  if (key === 'kcal') return 'salt';
  return key;
}

export function nutrientFill(key: NutrientKey): string {
  return FILL[family(key)];
}

export function nutrientTrack(key: NutrientKey): string {
  return TRACK[family(key)];
}

/** Aplat d'une barre d'état (jauge du jour) et piste du même ton. */
export const STATUS_FILL: Record<NutritionTone, string> = {
  basil: 'bg-basil',
  saffron: 'bg-saffron',
  tomato: 'bg-tomato',
  blueberry: 'bg-blueberry',
};

export const STATUS_TRACK: Record<NutritionTone, string> = {
  basil: 'bg-basil-soft',
  saffron: 'bg-saffron-soft',
  tomato: 'bg-tomato-soft',
  blueberry: 'bg-blueberry-soft',
};

/** Pastille teintée (fond doux + texte AA). */
export const STATUS_SOFT: Record<NutritionTone, string> = {
  basil: 'bg-basil-soft text-basil-ink',
  saffron: 'bg-saffron-soft text-saffron-ink',
  tomato: 'bg-tomato-soft text-tomato-ink',
  blueberry: 'bg-blueberry-soft text-blueberry-ink',
};

/** Texte/icône teinté seul. */
export const STATUS_TEXT: Record<NutritionTone, string> = {
  basil: 'text-basil-ink',
  saffron: 'text-saffron-ink',
  tomato: 'text-tomato-ink',
  blueberry: 'text-blueberry-ink',
};
