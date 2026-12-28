import type { ActivityLevel, Goal, IsoDate, Sex } from '@shared/api-types';
import { ACTIVITY_LEVELS } from './reference';
import { todayParis } from '../lib/dates';

/**
 * Besoins énergétiques estimés d'une personne et facteur de portion.
 *
 * Fonctions PURES (aucun accès base) : utilisées par le module persons (PersonDto),
 * par le budget conseillé et par le planificateur pour calculer les portions d'un repas
 * (somme des facteurs des présents + invités).
 *
 * Méthode :
 *  - Adultes (18 ans et plus) : métabolisme de base Mifflin-St Jeor
 *      homme : 10 × poids (kg) + 6,25 × taille (cm) − 5 × âge + 5
 *      femme : 10 × poids (kg) + 6,25 × taille (cm) − 5 × âge − 161
 *      non précisé : moyenne des deux (… − 78)
 *    × facteur d'activité (ACTIVITY_LEVELS), puis objectif : perte −15 %, prise +10 %.
 *    Si le poids ou la taille manquent : repères par défaut (femme 2000, homme 2500,
 *    non précisé 2200 kcal pour une activité modérée) ajustés par l'activité.
 *    Si seul l'âge manque, on suppose un adulte de 35 ans.
 *  - Moins de 18 ans : repères par tranche d'âge (activité modérée) ajustés par le
 *    rapport facteur d'activité / 1,55. L'objectif n'est pas appliqué : on ne
 *    restreint pas les apports d'un enfant.
 *  - Facteur de portion = kcal / 2100 (une portion « adulte »), borné [0,4 ; 1,6],
 *    arrondi à 0,05.
 */

export interface NeedsInput {
  birthYear: number | null;
  sex: Sex | null;
  weightKg: number | null;
  heightCm: number | null;
  activityLevel: ActivityLevel;
  goal: Goal;
}

export interface PersonNeeds {
  /** Âge (en années, d'après l'année de naissance), null si inconnu. */
  age: number | null;
  /** Besoins énergétiques estimés, arrondis à 10 kcal. */
  kcalPerDay: number;
  /** Facteur de portion (1 = portion adulte de référence). */
  portionFactor: number;
  /** Indice de masse corporelle (1 décimale), null si poids ou taille inconnus. */
  bmi: number | null;
}

/** Apport de référence d'une portion « adulte » (facteur 1). */
export const REFERENCE_KCAL = 2100;
export const PORTION_FACTOR_MIN = 0.4;
export const PORTION_FACTOR_MAX = 1.6;
/** Facteur d'activité « modéré » sur lequel reposent les repères par défaut et la table enfants. */
export const MODERATE_ACTIVITY_FACTOR = 1.55;
/** Âge supposé d'un adulte dont l'année de naissance est inconnue. */
export const DEFAULT_ADULT_AGE = 35;
export const ADULT_AGE = 18;
/** Garde-fous des besoins d'un adulte (données extrêmes ou incohérentes). */
export const ADULT_KCAL_MIN = 1200;
export const ADULT_KCAL_MAX = 5000;

/** Repères adultes par défaut (activité modérée) quand le poids ou la taille manquent. */
export const DEFAULT_ADULT_KCAL: Record<Sex, number> = { f: 2000, m: 2500, x: 2200 };

/** Repères enfants/adolescents (activité modérée), par tranche d'âge. */
const CHILD_KCAL: { maxAge: number; kcal: Record<Sex, number> }[] = [
  { maxAge: 3, kcal: { f: 1000, m: 1000, x: 1000 } }, // 0–3 ans
  { maxAge: 6, kcal: { f: 1400, m: 1400, x: 1400 } }, // 4–6 ans
  { maxAge: 10, kcal: { f: 1800, m: 1800, x: 1800 } }, // 7–10 ans
  { maxAge: 14, kcal: { f: 2100, m: 2400, x: 2250 } }, // 11–14 ans
  { maxAge: 17, kcal: { f: 2200, m: 2800, x: 2500 } }, // 15–17 ans
];

const GOAL_MULTIPLIER: Record<Goal, number> = { maintain: 1, lose: 0.85, gain: 1.1 };

/** Constante sexe de Mifflin-St Jeor. */
const MIFFLIN_SEX_CONSTANT: Record<Sex, number> = { m: 5, f: -161, x: (5 - 161) / 2 };

export function activityFactor(level: ActivityLevel): number {
  return ACTIVITY_LEVELS.find((a) => a.code === level)?.factor ?? MODERATE_ACTIVITY_FACTOR;
}

/** Âge d'après l'année de naissance ; null si inconnue ou postérieure à l'année en cours. */
export function ageFromBirthYear(birthYear: number | null, today: IsoDate = todayParis()): number | null {
  if (birthYear == null || !Number.isFinite(birthYear)) return null;
  const age = Number(today.slice(0, 4)) - Math.trunc(birthYear);
  return age >= 0 ? age : null;
}

/** IMC = poids / taille² (m), arrondi à 0,1 ; null si une donnée manque. */
export function bmiOf(weightKg: number | null, heightCm: number | null): number | null {
  if (weightKg == null || heightCm == null || !(weightKg > 0) || !(heightCm > 0)) return null;
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

/** Métabolisme de base (Mifflin-St Jeor), en kcal/jour, non arrondi. */
export function mifflinStJeor(weightKg: number, heightCm: number, age: number, sex: Sex): number {
  return 10 * weightKg + 6.25 * heightCm - 5 * age + MIFFLIN_SEX_CONSTANT[sex];
}

/** Facteur de portion pour un besoin donné : kcal / 2100, borné [0,4 ; 1,6], arrondi à 0,05. */
export function portionFactorFromKcal(kcal: number): number {
  const raw = kcal / REFERENCE_KCAL;
  const bounded = Math.min(PORTION_FACTOR_MAX, Math.max(PORTION_FACTOR_MIN, Number.isFinite(raw) ? raw : 1));
  return Math.round(bounded * 20) / 20;
}

function childKcal(age: number, sex: Sex): number {
  const bracket = CHILD_KCAL.find((b) => age <= b.maxAge) ?? CHILD_KCAL[CHILD_KCAL.length - 1];
  return bracket.kcal[sex];
}

export function computePersonNeeds(p: NeedsInput, today: IsoDate = todayParis()): PersonNeeds {
  const sex: Sex = p.sex ?? 'x';
  const age = ageFromBirthYear(p.birthYear, today);
  const factor = activityFactor(p.activityLevel);
  const weight = p.weightKg != null && p.weightKg > 0 ? p.weightKg : null;
  const height = p.heightCm != null && p.heightCm > 0 ? p.heightCm : null;

  let kcal: number;
  if (age != null && age < ADULT_AGE) {
    kcal = childKcal(age, sex) * (factor / MODERATE_ACTIVITY_FACTOR);
  } else {
    const base =
      weight != null && height != null
        ? mifflinStJeor(weight, height, age ?? DEFAULT_ADULT_AGE, sex) * factor
        : DEFAULT_ADULT_KCAL[sex] * (factor / MODERATE_ACTIVITY_FACTOR);
    kcal = Math.min(ADULT_KCAL_MAX, Math.max(ADULT_KCAL_MIN, base * GOAL_MULTIPLIER[p.goal]));
  }

  const kcalPerDay = Math.round(kcal / 10) * 10;
  return {
    age,
    kcalPerDay,
    portionFactor: portionFactorFromKcal(kcalPerDay),
    bmi: bmiOf(weight, height),
  };
}
