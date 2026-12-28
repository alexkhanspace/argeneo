import { describe, expect, it } from 'vitest';
import {
  ADULT_KCAL_MAX,
  ADULT_KCAL_MIN,
  activityFactor,
  ageFromBirthYear,
  bmiOf,
  computePersonNeeds,
  mifflinStJeor,
  portionFactorFromKcal,
  type NeedsInput,
} from './needs';

const TODAY = '2026-12-28';

function person(p: Partial<NeedsInput>): NeedsInput {
  return { birthYear: null, sex: null, weightKg: null, heightCm: null, activityLevel: 'moderate', goal: 'maintain', ...p };
}

describe('briques de calcul', () => {
  it('calcule l’âge d’après l’année de naissance', () => {
    expect(ageFromBirthYear(1986, TODAY)).toBe(40);
    expect(ageFromBirthYear(2026, TODAY)).toBe(0);
    expect(ageFromBirthYear(null, TODAY)).toBeNull();
    expect(ageFromBirthYear(2030, TODAY)).toBeNull();
  });

  it('calcule l’IMC seulement avec poids et taille', () => {
    expect(bmiOf(80, 180)).toBe(24.7);
    expect(bmiOf(62, 165)).toBe(22.8);
    expect(bmiOf(80, null)).toBeNull();
    expect(bmiOf(null, 180)).toBeNull();
    expect(bmiOf(0, 180)).toBeNull();
  });

  it('applique la formule de Mifflin-St Jeor', () => {
    expect(mifflinStJeor(80, 180, 40, 'm')).toBe(1730);
    expect(mifflinStJeor(62, 165, 35, 'f')).toBe(1315.25);
    // « x » = moyenne des formules homme et femme
    const x = mifflinStJeor(70, 170, 30, 'x');
    expect(x).toBeCloseTo((mifflinStJeor(70, 170, 30, 'm') + mifflinStJeor(70, 170, 30, 'f')) / 2, 10);
  });

  it('reprend les facteurs d’activité du référentiel', () => {
    expect(activityFactor('sedentary')).toBe(1.2);
    expect(activityFactor('moderate')).toBe(1.55);
    expect(activityFactor('very_active')).toBe(1.9);
  });

  it('borne et arrondit le facteur de portion à 0,05', () => {
    expect(portionFactorFromKcal(2100)).toBe(1);
    expect(portionFactorFromKcal(2680)).toBe(1.3);
    expect(portionFactorFromKcal(1810)).toBe(0.85);
    expect(portionFactorFromKcal(500)).toBe(0.4);
    expect(portionFactorFromKcal(0)).toBe(0.4);
    expect(portionFactorFromKcal(9000)).toBe(1.6);
    expect(portionFactorFromKcal(Number.NaN)).toBe(1);
  });
});

describe('computePersonNeeds — adultes', () => {
  it('homme : Mifflin-St Jeor × activité', () => {
    const n = computePersonNeeds(person({ birthYear: 1986, sex: 'm', weightKg: 80, heightCm: 180 }), TODAY);
    // (800 + 1125 − 200 + 5) × 1,55 = 2681,5
    expect(n).toEqual({ age: 40, kcalPerDay: 2680, portionFactor: 1.3, bmi: 24.7 });
  });

  it('femme : Mifflin-St Jeor × activité légère', () => {
    const n = computePersonNeeds(person({ birthYear: 1991, sex: 'f', weightKg: 62, heightCm: 165, activityLevel: 'light' }), TODAY);
    // (620 + 1031,25 − 175 − 161) × 1,375 ≈ 1808,5
    expect(n).toEqual({ age: 35, kcalPerDay: 1810, portionFactor: 0.85, bmi: 22.8 });
  });

  it('sexe non précisé : moyenne des formules homme et femme', () => {
    const x = computePersonNeeds(person({ birthYear: 1996, sex: 'x', weightKg: 70, heightCm: 170 }), TODAY);
    const m = computePersonNeeds(person({ birthYear: 1996, sex: 'm', weightKg: 70, heightCm: 170 }), TODAY);
    const f = computePersonNeeds(person({ birthYear: 1996, sex: 'f', weightKg: 70, heightCm: 170 }), TODAY);
    expect(x.kcalPerDay).toBe(2380);
    expect(x.kcalPerDay).toBeGreaterThan(f.kcalPerDay);
    expect(x.kcalPerDay).toBeLessThan(m.kcalPerDay);
    // sexe inconnu (null) traité comme « x »
    expect(computePersonNeeds(person({ birthYear: 1996, weightKg: 70, heightCm: 170 }), TODAY).kcalPerDay).toBe(2380);
  });

  it('objectif : perte −15 %, prise +10 %', () => {
    const base = { birthYear: 1986, sex: 'm' as const, weightKg: 80, heightCm: 180 };
    expect(computePersonNeeds(person({ ...base, goal: 'lose' }), TODAY).kcalPerDay).toBe(2280); // 2681,5 × 0,85
    expect(computePersonNeeds(person({ ...base, goal: 'gain' }), TODAY).kcalPerDay).toBe(2950); // 2681,5 × 1,1
  });

  it('l’activité augmente les besoins de façon monotone', () => {
    const levels = ['sedentary', 'light', 'moderate', 'active', 'very_active'] as const;
    const kcals = levels.map(
      (activityLevel) => computePersonNeeds(person({ birthYear: 1980, sex: 'f', weightKg: 60, heightCm: 168, activityLevel }), TODAY).kcalPerDay,
    );
    for (let i = 1; i < kcals.length; i++) expect(kcals[i]).toBeGreaterThan(kcals[i - 1]);
  });
});

describe('computePersonNeeds — données manquantes', () => {
  it('repères par défaut sans poids ni taille (activité modérée)', () => {
    expect(computePersonNeeds(person({ birthYear: 1990, sex: 'f' }), TODAY)).toEqual({ age: 36, kcalPerDay: 2000, portionFactor: 0.95, bmi: null });
    expect(computePersonNeeds(person({ birthYear: 1990, sex: 'm' }), TODAY).kcalPerDay).toBe(2500);
    expect(computePersonNeeds(person({ birthYear: 1990, sex: 'x' }), TODAY).kcalPerDay).toBe(2200);
  });

  it('repères par défaut ajustés par l’activité et l’objectif', () => {
    // 2500 × 1,2 / 1,55 = 1935,5
    expect(computePersonNeeds(person({ sex: 'm', activityLevel: 'sedentary' }), TODAY).kcalPerDay).toBe(1940);
    // 2200 × 1,9 / 1,55 = 2696,8
    expect(computePersonNeeds(person({ activityLevel: 'very_active' }), TODAY).kcalPerDay).toBe(2700);
    // 2000 × 0,85
    expect(computePersonNeeds(person({ sex: 'f', goal: 'lose' }), TODAY).kcalPerDay).toBe(1700);
  });

  it('poids sans taille : repère par défaut mais pas d’IMC', () => {
    const n = computePersonNeeds(person({ birthYear: 1990, sex: 'm', weightKg: 90 }), TODAY);
    expect(n.kcalPerDay).toBe(2500);
    expect(n.bmi).toBeNull();
  });

  it('année de naissance inconnue : adulte de 35 ans supposé', () => {
    const n = computePersonNeeds(person({ sex: 'm', weightKg: 80, heightCm: 180 }), TODAY);
    // (800 + 1125 − 175 + 5) × 1,55 = 2720,25
    expect(n).toEqual({ age: null, kcalPerDay: 2720, portionFactor: 1.3, bmi: 24.7 });
  });

  it('personne sans aucune donnée : repère « x » modéré', () => {
    expect(computePersonNeeds(person({}), TODAY)).toEqual({ age: null, kcalPerDay: 2200, portionFactor: 1.05, bmi: null });
  });

  it('année de naissance future ignorée (adulte par défaut)', () => {
    const n = computePersonNeeds(person({ birthYear: 2031, sex: 'f' }), TODAY);
    expect(n.age).toBeNull();
    expect(n.kcalPerDay).toBe(2000);
  });
});

describe('computePersonNeeds — enfants et adolescents', () => {
  it('repères par tranche d’âge (activité modérée)', () => {
    const kcal = (birthYear: number, sex: 'f' | 'm' | 'x' | null = null) =>
      computePersonNeeds(person({ birthYear, sex }), TODAY).kcalPerDay;
    expect(kcal(2026)).toBe(1000); // 0 an
    expect(kcal(2023)).toBe(1000); // 3 ans
    expect(kcal(2022)).toBe(1400); // 4 ans
    expect(kcal(2020)).toBe(1400); // 6 ans
    expect(kcal(2019)).toBe(1800); // 7 ans
    expect(kcal(2016)).toBe(1800); // 10 ans
    expect(kcal(2015, 'f')).toBe(2100); // 11 ans
    expect(kcal(2012, 'm')).toBe(2400); // 14 ans
    expect(kcal(2012, 'x')).toBe(2250);
    expect(kcal(2011, 'f')).toBe(2200); // 15 ans
    expect(kcal(2009, 'm')).toBe(2800); // 17 ans
    expect(kcal(2009)).toBe(2500);
  });

  it('bascule sur le calcul adulte à 18 ans', () => {
    expect(computePersonNeeds(person({ birthYear: 2009, sex: 'm' }), TODAY).kcalPerDay).toBe(2800); // 17 ans : table
    expect(computePersonNeeds(person({ birthYear: 2008, sex: 'm' }), TODAY).kcalPerDay).toBe(2500); // 18 ans : défaut adulte
  });

  it('ajuste par le rapport facteur d’activité / 1,55', () => {
    // 1400 × 1,725 / 1,55 = 1558,1
    expect(computePersonNeeds(person({ birthYear: 2021, activityLevel: 'active' }), TODAY).kcalPerDay).toBe(1560);
    // 1000 × 1,2 / 1,55 = 774,2
    expect(computePersonNeeds(person({ birthYear: 2024, activityLevel: 'sedentary' }), TODAY).kcalPerDay).toBe(770);
  });

  it('ignore l’objectif et le poids pour les besoins (mais calcule l’IMC)', () => {
    const n = computePersonNeeds(person({ birthYear: 2018, sex: 'f', weightKg: 26, heightCm: 128, goal: 'lose' }), TODAY);
    expect(n.kcalPerDay).toBe(1800);
    expect(n.age).toBe(8);
    expect(n.bmi).toBe(15.9);
  });

  it('facteurs de portion des enfants', () => {
    const pf = (birthYear: number, sex: 'f' | 'm' | null = null) => computePersonNeeds(person({ birthYear, sex }), TODAY).portionFactor;
    expect(pf(2023)).toBe(0.5); // 1000 / 2100
    expect(pf(2021)).toBe(0.65); // 1400 / 2100
    expect(pf(2018)).toBe(0.85); // 1800 / 2100
    expect(pf(2014, 'f')).toBe(1); // 2100 / 2100
    expect(pf(2014, 'm')).toBe(1.15); // 2400 / 2100
    expect(pf(2010, 'm')).toBe(1.35); // 2800 / 2100
  });
});

describe('computePersonNeeds — bornes', () => {
  it('borne le facteur de portion à 0,4 pour un tout-petit sédentaire', () => {
    expect(computePersonNeeds(person({ birthYear: 2025, activityLevel: 'sedentary' }), TODAY).portionFactor).toBe(0.4);
  });

  it('borne le facteur de portion à 1,6 pour un adolescent très sportif', () => {
    const n = computePersonNeeds(person({ birthYear: 2010, sex: 'm', activityLevel: 'very_active' }), TODAY);
    expect(n.kcalPerDay).toBe(3430);
    expect(n.portionFactor).toBe(1.6);
  });

  it('garde-fous adultes sur des données extrêmes', () => {
    const low = computePersonNeeds(
      person({ birthYear: 1930, sex: 'f', weightKg: 30, heightCm: 120, activityLevel: 'sedentary', goal: 'lose' }),
      TODAY,
    );
    expect(low.kcalPerDay).toBe(ADULT_KCAL_MIN);
    expect(low.portionFactor).toBe(0.55);

    const high = computePersonNeeds(
      person({ birthYear: 2006, sex: 'm', weightKg: 300, heightCm: 250, activityLevel: 'very_active', goal: 'gain' }),
      TODAY,
    );
    expect(high.kcalPerDay).toBe(ADULT_KCAL_MAX);
    expect(high.portionFactor).toBe(1.6);
  });

  it('renvoie toujours des valeurs finies et arrondies', () => {
    for (const sex of ['f', 'm', 'x', null] as const) {
      for (const birthYear of [null, 1940, 1990, 2010, 2020, 2026]) {
        for (const goal of ['maintain', 'lose', 'gain'] as const) {
          const n = computePersonNeeds(person({ sex, birthYear, goal, weightKg: 70, heightCm: 170 }), TODAY);
          expect(Number.isFinite(n.kcalPerDay)).toBe(true);
          expect(n.kcalPerDay % 10).toBe(0);
          expect(n.portionFactor).toBeGreaterThanOrEqual(0.4);
          expect(n.portionFactor).toBeLessThanOrEqual(1.6);
          expect(Math.round(n.portionFactor * 20)).toBeCloseTo(n.portionFactor * 20, 9);
        }
      }
    }
  });

  it('utilise la date du jour par défaut', () => {
    const n = computePersonNeeds(person({ birthYear: 1990 }));
    expect(n.age).toBeGreaterThanOrEqual(36);
  });
});
