import { describe, expect, it } from 'vitest';
import { computeBudgetAdvice, formatEurosFr, personWeeklyCents, roundToEuro, type BudgetAdviceInput } from './budget';

const NBSP = '\u00a0';

const FAMILY: BudgetAdviceInput['persons'] = [
  { id: 'p1', name: 'Alex', portionFactor: 1.3 },
  { id: 'p2', name: 'Camille', portionFactor: 0.95 },
  { id: 'p3', name: 'Léa', portionFactor: 0.65 },
  { id: 'p4', name: 'Tom', portionFactor: 0.5 },
];

describe('formatEurosFr et arrondis', () => {
  it('formate en typographie française', () => {
    expect(formatEurosFr(260)).toBe(`2,60${NBSP}€`);
    expect(formatEurosFr(4000)).toBe(`40${NBSP}€`);
    expect(formatEurosFr(5)).toBe(`0,05${NBSP}€`);
    expect(formatEurosFr(0)).toBe(`0${NBSP}€`);
    expect(formatEurosFr(123456)).toBe(`1\u202f234,56${NBSP}€`);
  });

  it('arrondit à l’euro', () => {
    expect(roundToEuro(4004)).toBe(4000);
    expect(roundToEuro(2772)).toBe(2800);
    expect(roundToEuro(2549)).toBe(2500);
    expect(roundToEuro(2550)).toBe(2600);
    expect(roundToEuro(0)).toBe(0);
  });
});

describe('personWeeklyCents', () => {
  it('applique le coût de référence par niveau (midi + soir, portion adulte)', () => {
    // (2 × 1,80 €) × 7 × 1,10 = 27,72 €
    expect(personWeeklyCents('economique', ['lunch', 'dinner'], 1)).toBe(2800);
    // (2 × 2,60 €) × 7 × 1,10 = 40,04 €
    expect(personWeeklyCents('equilibre', ['lunch', 'dinner'], 1)).toBe(4000);
    // (2 × 3,80 €) × 7 × 1,10 = 58,52 €
    expect(personWeeklyCents('confort', ['lunch', 'dinner'], 1)).toBe(5900);
  });

  it('tient compte des créneaux planifiés', () => {
    // (1,20 + 2 × 2,60) × 7 × 1,10 = 49,28 €
    expect(personWeeklyCents('equilibre', ['breakfast', 'lunch', 'dinner'], 1)).toBe(4900);
    // 2,60 × 7 × 1,10 = 20,02 €
    expect(personWeeklyCents('equilibre', ['dinner'], 1)).toBe(2000);
    // 0,90 × 7 × 1,10 = 6,93 €
    expect(personWeeklyCents('economique', ['breakfast'], 1)).toBe(700);
    // créneaux en double ignorés
    expect(personWeeklyCents('equilibre', ['dinner', 'lunch', 'dinner'], 1)).toBe(4000);
    expect(personWeeklyCents('equilibre', [], 1)).toBe(0);
  });

  it('proportionnel au facteur de portion', () => {
    // 2,60 × 7 × 0,4 × 1,10 = 8,008 €
    expect(personWeeklyCents('equilibre', ['dinner'], 0.4)).toBe(800);
    // 5,20 × 7 × 1,6 × 1,10 = 64,064 €
    expect(personWeeklyCents('equilibre', ['lunch', 'dinner'], 1.6)).toBe(6400);
    expect(personWeeklyCents('equilibre', ['lunch', 'dinner'], 0)).toBe(0);
    expect(personWeeklyCents('equilibre', ['lunch', 'dinner'], Number.NaN)).toBe(0);
  });
});

describe('computeBudgetAdvice', () => {
  it('calcule les trois niveaux, le total et le détail par personne', () => {
    const advice = computeBudgetAdvice({ persons: FAMILY, mealSlots: ['lunch', 'dinner'], historyAvgCents: null });
    expect(advice.levels).toEqual({ economique: 9400, equilibre: 13600, confort: 19900 });
    expect(advice.recommendedLevel).toBe('equilibre');
    expect(advice.recommendedCents).toBe(13600);
    expect(advice.perPerson).toEqual([
      { personId: 'p1', name: 'Alex', weeklyCents: 5200, portionFactor: 1.3 },
      { personId: 'p2', name: 'Camille', weeklyCents: 3800, portionFactor: 0.95 },
      { personId: 'p3', name: 'Léa', weeklyCents: 2600, portionFactor: 0.65 },
      { personId: 'p4', name: 'Tom', weeklyCents: 2000, portionFactor: 0.5 },
    ]);
    // Le total est cohérent avec le détail affiché
    expect(advice.perPerson.reduce((s, p) => s + p.weeklyCents, 0)).toBe(advice.recommendedCents);
    expect(advice.historyAvgCents).toBeNull();
    expect(advice.historySource).toBeNull();
    expect(advice.historyWeeks).toBe(0);
    expect(advice.method).toEqual({ mealsPerWeek: 14, mainPortionCents: 260, breakfastPortionCents: 120, extrasPercent: 10 });
  });

  it('respecte le niveau demandé', () => {
    const eco = computeBudgetAdvice({ persons: FAMILY, mealSlots: ['lunch', 'dinner'], level: 'economique', historyAvgCents: null });
    expect(eco.recommendedLevel).toBe('economique');
    expect(eco.recommendedCents).toBe(9400);
    expect(eco.perPerson.map((p) => p.weeklyCents)).toEqual([3600, 2600, 1800, 1400]);
    expect(eco.method?.mainPortionCents).toBe(180);

    const confort = computeBudgetAdvice({ persons: FAMILY, mealSlots: ['lunch', 'dinner'], level: 'confort', historyAvgCents: null });
    expect(confort.recommendedCents).toBe(19900);
    expect(confort.explanation).toContain(`«${NBSP}confort${NBSP}»`);
  });

  it('les niveaux sont ordonnés', () => {
    const a = computeBudgetAdvice({ persons: FAMILY, mealSlots: ['breakfast', 'lunch', 'dinner'], historyAvgCents: null });
    expect(a.levels.economique).toBeLessThan(a.levels.equilibre);
    expect(a.levels.equilibre).toBeLessThan(a.levels.confort);
    expect(a.method?.mealsPerWeek).toBe(21);
  });

  it('ajoute le petit-déjeuner quand il est planifié', () => {
    const without = computeBudgetAdvice({ persons: FAMILY, mealSlots: ['lunch', 'dinner'], historyAvgCents: null });
    const withBreakfast = computeBudgetAdvice({ persons: FAMILY, mealSlots: ['dinner', 'breakfast', 'lunch'], historyAvgCents: null });
    expect(withBreakfast.recommendedCents).toBeGreaterThan(without.recommendedCents);
    expect(withBreakfast.explanation).toContain(`1,20${NBSP}€ pour un petit-déjeuner`);
    expect(withBreakfast.explanation).toContain('petit-déjeuner, midi et soir');
    expect(without.explanation).not.toContain('pour un petit-déjeuner');
  });

  it('explique la méthode en français et précise que c’est un repère', () => {
    const { explanation } = computeBudgetAdvice({ persons: FAMILY, mealSlots: ['lunch', 'dinner'], historyAvgCents: null });
    expect(explanation).toContain('Repère indicatif');
    expect(explanation).toContain(`«${NBSP}équilibré${NBSP}»`);
    expect(explanation).toContain(`2,60${NBSP}€ pour un déjeuner ou un dîner`);
    expect(explanation).toContain('facteur de portion');
    expect(explanation).toContain('14 repas planifiés');
    expect(explanation).toContain('midi et soir');
    expect(explanation).toContain(`10${NBSP}%`);
    expect(explanation).toContain("arrondit à l'euro");
    expect(explanation).toContain(`historique de dépenses${NBSP}:`);
  });

  it('compare à l’historique quand il existe', () => {
    const base = { persons: FAMILY, mealSlots: ['lunch', 'dinner'] as const };
    const above = computeBudgetAdvice({ ...base, mealSlots: [...base.mealSlots], historyAvgCents: 15000, historySource: 'expenses', historyWeeks: 3 });
    expect(above.historyAvgCents).toBe(15000);
    expect(above.historySource).toBe('expenses');
    expect(above.historyWeeks).toBe(3);
    expect(above.recommendedCents).toBe(13600); // l'historique n'altère pas le repère
    expect(above.explanation).toContain(`Vos dépenses réelles des dernières semaines${NBSP}: 150${NBSP}€ par semaine en moyenne (sur 3 semaines)`);
    expect(above.explanation).toContain(`soit 10${NBSP}% au-dessus de ce repère`);

    const below = computeBudgetAdvice({ ...base, mealSlots: [...base.mealSlots], historyAvgCents: 10000, historySource: 'estimated', historyWeeks: 1 });
    expect(below.explanation).toContain('Coût estimé de vos derniers menus');
    expect(below.explanation).toContain('(sur 1 semaine)');
    expect(below.explanation).toContain(`soit 26${NBSP}% en dessous de ce repère`);

    const close = computeBudgetAdvice({ ...base, mealSlots: [...base.mealSlots], historyAvgCents: 13250 });
    expect(close.explanation).toContain('proche de ce repère');
    expect(close.explanation).toContain(`132,50${NBSP}€`);
  });

  it('foyer sans personne active', () => {
    const a = computeBudgetAdvice({ persons: [], mealSlots: ['lunch', 'dinner'], historyAvgCents: 8000, historySource: 'expenses', historyWeeks: 2 });
    expect(a.levels).toEqual({ economique: 0, equilibre: 0, confort: 0 });
    expect(a.recommendedCents).toBe(0);
    expect(a.perPerson).toEqual([]);
    expect(a.historyAvgCents).toBe(8000);
    expect(a.explanation).toContain('Ajoutez les personnes du foyer');
  });

  it('aucun créneau planifié', () => {
    const a = computeBudgetAdvice({ persons: FAMILY, mealSlots: [], historyAvgCents: null });
    expect(a.recommendedCents).toBe(0);
    expect(a.perPerson.every((p) => p.weeklyCents === 0)).toBe(true);
    expect(a.explanation).toContain(`Aucun repas n'est planifié${NBSP}:`);
  });

  it('niveau inconnu : repli sur « équilibré »', () => {
    const a = computeBudgetAdvice({
      persons: FAMILY,
      mealSlots: ['lunch', 'dinner'],
      level: 'luxe' as unknown as 'confort',
      historyAvgCents: null,
    });
    expect(a.recommendedLevel).toBe('equilibre');
  });

  it('montants toujours arrondis à l’euro', () => {
    const odd = [
      { id: 'a', name: 'A', portionFactor: 0.85 },
      { id: 'b', name: 'B', portionFactor: 1.15 },
      { id: 'c', name: 'C', portionFactor: 0.45 },
    ];
    for (const level of ['economique', 'equilibre', 'confort'] as const) {
      for (const mealSlots of [['dinner'], ['lunch', 'dinner'], ['breakfast', 'lunch', 'dinner']] as const) {
        const a = computeBudgetAdvice({ persons: odd, mealSlots: [...mealSlots], level, historyAvgCents: null });
        expect(a.recommendedCents % 100).toBe(0);
        for (const p of a.perPerson) expect(p.weeklyCents % 100).toBe(0);
        expect(Object.values(a.levels).every((v) => v % 100 === 0)).toBe(true);
      }
    }
  });
});
