import type { MealNutrition, MealSlot, Nutrition, PersonDayNutrition } from '@shared/api-types';

/**
 * Modèle « nutrition » (fonctions pures, sans React) partagé par NutritionBadge, NutritionPanel
 * et DayNutritionBar. Les valeurs viennent du backend (module nutrition) : apports d'une
 * portion « adulte » (facteur de portion 1 ≈ 2 100 kcal par jour).
 */

export type NutrientKey = keyof Nutrition;

/**
 * Apports de référence d'un adulte (règlement UE 1169/2011, base 2 000 kcal) ; fibres : repère
 * ANSES de 30 g par jour (le règlement n'en fixe pas).
 */
export const REFERENCE_INTAKES: Record<NutrientKey, number> = {
  kcal: 2000,
  fat: 70,
  saturatedFat: 20,
  carbs: 260,
  sugars: 90,
  proteins: 50,
  fiber: 30,
  salt: 6,
};

/** Besoins d'une portion « adulte » (facteur 1) sur une journée, comme le backend. */
export const ADULT_PORTION_KCAL_PER_DAY = 2100;

/** Part des besoins du jour couverte par chaque créneau (backend : SLOT_SHARE). */
export const SLOT_SHARE: Record<MealSlot, number> = { breakfast: 0.25, lunch: 0.35, dinner: 0.3 };

/** Énergie apportée par gramme de macronutriment (kcal/g). */
const KCAL_PER_GRAM = { proteins: 4, carbs: 4, fat: 9 } as const;

/** Repère d'énergie d'une portion adulte pour un créneau (repas principal par défaut). */
export function mealKcalReference(slot?: MealSlot | null): number {
  const share = slot ? SLOT_SHARE[slot] : (SLOT_SHARE.lunch + SLOT_SHARE.dinner) / 2;
  return Math.round((ADULT_PORTION_KCAL_PER_DAY * share) / 5) * 5;
}

/** Libellé du repas pour les phrases (« un dîner », « un repas principal »). */
export function mealKindText(slot?: MealSlot | null): string {
  if (slot === 'breakfast') return 'un petit-déjeuner';
  if (slot === 'lunch') return 'un déjeuner';
  if (slot === 'dinner') return 'un dîner';
  return 'un repas principal';
}

/** Tons utilisés par la nutrition (sous-ensemble des tons du design system). */
export type NutritionTone = 'basil' | 'saffron' | 'tomato' | 'blueberry';

// ---------------------------------------------------------------------------
// Niveau d'énergie d'une portion (pastille « 620 kcal »)
// ---------------------------------------------------------------------------

export type MealEnergyLevel = 'light' | 'balanced' | 'rich' | 'heavy';

export interface LevelMeta {
  label: string;
  tone: NutritionTone;
}

export const MEAL_ENERGY_LEVELS: Record<MealEnergyLevel, LevelMeta> = {
  light: { label: 'Léger', tone: 'blueberry' },
  balanced: { label: 'Équilibré', tone: 'basil' },
  rich: { label: 'Copieux', tone: 'saffron' },
  heavy: { label: 'Très copieux', tone: 'tomato' },
};

/**
 * Niveau d'une portion adulte par rapport au repère du créneau (2 100 kcal × part du créneau) :
 * < 55 % léger · ≤ 115 % équilibré · ≤ 140 % copieux · au-delà très copieux.
 */
export function mealEnergyLevel(kcal: number, slot?: MealSlot | null): MealEnergyLevel {
  const ratio = kcal / mealKcalReference(slot);
  if (ratio < 0.55) return 'light';
  if (ratio <= 1.15) return 'balanced';
  if (ratio <= 1.4) return 'rich';
  return 'heavy';
}

// ---------------------------------------------------------------------------
// Lecture des valeurs
// ---------------------------------------------------------------------------

/** Nombre fini ou undefined. */
export function num(v: number | null | undefined): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Valeurs exploitables (au moins l'énergie ou un macronutriment). */
export function hasNutrition(n: Nutrition | null | undefined): n is Nutrition {
  if (!n) return false;
  return num(n.kcal) !== undefined || num(n.proteins) !== undefined || num(n.carbs) !== undefined || num(n.fat) !== undefined;
}

/** Énergie d'une portion : kcal saisi, sinon recalculé d'après les macronutriments. */
export function kcalOf(n: Nutrition | null | undefined): number | undefined {
  if (!n) return undefined;
  const k = num(n.kcal);
  if (k !== undefined) return k;
  const p = num(n.proteins);
  const c = num(n.carbs);
  const f = num(n.fat);
  if (p === undefined && c === undefined && f === undefined) return undefined;
  return Math.round((p ?? 0) * KCAL_PER_GRAM.proteins + (c ?? 0) * KCAL_PER_GRAM.carbs + (f ?? 0) * KCAL_PER_GRAM.fat);
}

/** Accepte indifféremment des valeurs brutes ou un `MealNutrition` (repas). */
export function unwrapNutrition(value: Nutrition | MealNutrition | null | undefined): { values: Nutrition | null; coverage?: number } {
  if (!value) return { values: null };
  if ('perPortion' in value && value.perPortion && typeof value.perPortion === 'object') return { values: value.perPortion, coverage: value.coverage };
  return { values: value as Nutrition };
}

/** Libellé de la couverture : « Calcul complet », « Estimé à 85 % ». */
export function coverageLabel(coverage: number): string {
  const pct = Math.round(Math.max(0, Math.min(1, coverage)) * 100);
  return pct >= 99 ? 'Calcul complet' : `Estimé à ${pct}\u00A0%`;
}

// ---------------------------------------------------------------------------
// Répartition de l'énergie (protéines / glucides / lipides)
// ---------------------------------------------------------------------------

export type MacroKey = 'proteins' | 'carbs' | 'fat';

export interface MacroShare {
  key: MacroKey;
  label: string;
  grams: number;
  kcal: number;
  /** Part de l'énergie des macronutriments (0–1, somme = 1). */
  share: number;
  /** Fourchette conseillée (ANSES, part de l'énergie). */
  advised: [number, number];
}

const MACRO_META: { key: MacroKey; label: string; advised: [number, number] }[] = [
  { key: 'proteins', label: 'Protéines', advised: [0.1, 0.2] },
  { key: 'carbs', label: 'Glucides', advised: [0.4, 0.55] },
  { key: 'fat', label: 'Lipides', advised: [0.35, 0.4] },
];

/** Répartition de l'énergie entre macronutriments ; null s'il en manque un ou si tout est nul. */
export function macroShares(n: Nutrition | null | undefined): MacroShare[] | null {
  if (!n) return null;
  const rows = MACRO_META.map((m) => {
    const grams = num(n[m.key]);
    return { ...m, grams: grams ?? NaN, kcal: (grams ?? NaN) * KCAL_PER_GRAM[m.key] };
  });
  if (rows.some((r) => !Number.isFinite(r.grams) || r.grams < 0)) return null;
  const total = rows.reduce((s, r) => s + r.kcal, 0);
  if (total <= 0) return null;
  return rows.map((r) => ({ ...r, share: r.kcal / total }));
}

/** Parts arrondies dont la somme fait exactement 100 (méthode du plus fort reste). */
export function roundedPercents(shares: number[]): number[] {
  const raw = shares.map((s) => s * 100);
  const floors = raw.map(Math.floor);
  let rest = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac);
  for (const o of order) {
    if (rest <= 0) break;
    floors[o.i] += 1;
    rest -= 1;
  }
  return floors;
}

// ---------------------------------------------------------------------------
// Repères par nutriment (tableau du panneau)
// ---------------------------------------------------------------------------

export interface NutrientFlag {
  label: string;
  tone: NutritionTone;
  /** true : point d'attention (à limiter) ; false : atout. */
  warning: boolean;
}

/**
 * Repère d'une portion par rapport aux apports journaliers : à limiter (lipides, saturés,
 * sucres, sel) au-delà de 40 % des apports de référence dans un seul repas (60 % : très élevé) ;
 * atout pour les fibres (≥ 25 %, soit 7,5 g) et les protéines (≥ 50 %, soit 25 g).
 */
export function nutrientFlag(key: NutrientKey, value: number | undefined): NutrientFlag | null {
  if (value === undefined) return null;
  const share = value / REFERENCE_INTAKES[key];
  if (key === 'fat' || key === 'saturatedFat' || key === 'sugars' || key === 'salt') {
    if (share >= 0.6) return { label: 'Très élevé', tone: 'tomato', warning: true };
    if (share >= 0.4) return { label: 'Élevé', tone: 'saffron', warning: true };
    return null;
  }
  if (key === 'fiber' && share >= 0.25) return { label: 'Riche', tone: 'basil', warning: false };
  if (key === 'proteins' && share >= 0.5) return { label: 'Riche', tone: 'basil', warning: false };
  return null;
}

// ---------------------------------------------------------------------------
// Apports du jour d'une personne (barre du jour)
// ---------------------------------------------------------------------------

export type DayIntakeStatus = 'low' | 'light' | 'ok' | 'rich' | 'high';

export const DAY_INTAKE_STATUS: Record<DayIntakeStatus, LevelMeta & { hint: string }> = {
  low: { label: 'Très léger', tone: 'tomato', hint: 'ajoutez un accompagnement, du pain ou un dessert' },
  light: { label: 'À compléter', tone: 'saffron', hint: 'pain, fromage ou fruit compléteront' },
  ok: { label: 'Équilibré', tone: 'basil', hint: 'proche du besoin estimé' },
  rich: { label: 'Copieux', tone: 'saffron', hint: 'un peu au-dessus du besoin estimé' },
  high: { label: 'Très copieux', tone: 'tomato', hint: 'nettement au-dessus du besoin estimé' },
};

/** Seuils (apports / besoin) : < 60 % · < 85 % · ≤ 115 % · ≤ 135 % · au-delà. */
export function dayIntakeStatus(ratio: number): DayIntakeStatus {
  if (ratio < 0.6) return 'low';
  if (ratio < 0.85) return 'light';
  if (ratio <= 1.15) return 'ok';
  if (ratio <= 1.35) return 'rich';
  return 'high';
}

/** Apports / besoin d'une personne (null si le besoin est inconnu). */
export function dayIntakeRatio(p: Pick<PersonDayNutrition, 'kcal' | 'kcalTarget'>): number | null {
  if (!(p.kcalTarget > 0) || !Number.isFinite(p.kcal)) return null;
  return p.kcal / p.kcalTarget;
}

/** Échelle de la barre du jour : le besoin est placé à 1 / DAY_BAR_MAX de la piste. */
export const DAY_BAR_MAX = 1.4;

/** Créneaux comptés d'après la part des besoins (0,65 → « midi et soir »). */
export function countedSlotsText(targetShare: number | undefined): string | null {
  if (targetShare === undefined) return null;
  const close = (a: number, b: number) => Math.abs(a - b) < 0.005;
  if (close(targetShare, 0.65)) return 'midi et soir';
  if (close(targetShare, 0.35)) return 'le midi';
  if (close(targetShare, 0.3)) return 'le soir';
  if (close(targetShare, 0.9)) return 'petit-déjeuner, midi et soir';
  if (close(targetShare, 0.25)) return 'le petit-déjeuner';
  if (close(targetShare, 0.6)) return 'petit-déjeuner et midi';
  if (close(targetShare, 0.55)) return 'petit-déjeuner et soir';
  return null;
}
