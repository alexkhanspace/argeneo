import { describe, expect, it } from 'vitest';
import {
  computeServings,
  dietHits,
  dislikeHits,
  formatMinutesFr,
  isAbsent,
  maxMinutesFor,
  mealWarnings,
  presentPersons,
  resolveServings,
  roundToQuarter,
  type AbsenceSpan,
  type AttendancePerson,
} from './attendance';
import { ingredientRayon, pantryPlacement, pantryQuantity } from './meals';

const lea: AttendancePerson = { id: 'p-lea', name: 'Léa Martin', portionFactor: 0.75, allergens: ['arachides'], diets: [], dislikes: ['champignons'] };
const paul: AttendancePerson = { id: 'p-paul', name: 'Paul', portionFactor: 1.2, allergens: [], diets: ['vegetarien'], dislikes: [] };
const zoe: AttendancePerson = { id: 'p-zoe', name: 'Zoé', portionFactor: 0.55, allergens: ['lait'], diets: ['sans_gluten'], dislikes: [] };

describe('présence', () => {
  const absences: AbsenceSpan[] = [
    { personId: 'p-paul', startDate: '2026-12-29', endDate: '2026-12-30', slots: ['lunch'] },
    { personId: 'p-lea', startDate: '2027-01-01', endDate: '2027-01-03', slots: ['breakfast', 'lunch', 'dinner'] },
  ];

  it("une absence couvre la période (bornes incluses) et uniquement ses créneaux", () => {
    expect(isAbsent('p-paul', absences, '2026-12-29', 'lunch')).toBe(true);
    expect(isAbsent('p-paul', absences, '2026-12-30', 'lunch')).toBe(true);
    expect(isAbsent('p-paul', absences, '2026-12-30', 'dinner')).toBe(false);
    expect(isAbsent('p-paul', absences, '2026-12-31', 'lunch')).toBe(false);
    expect(isAbsent('p-lea', absences, '2027-01-03', 'dinner')).toBe(true);
    expect(isAbsent('p-lea', absences, '2026-12-31', 'dinner')).toBe(false);
  });

  it('liste les présents dans l’ordre du foyer', () => {
    expect(presentPersons([lea, paul, zoe], absences, '2026-12-29', 'lunch').map((p) => p.id)).toEqual(['p-lea', 'p-zoe']);
    expect(presentPersons([lea, paul, zoe], absences, '2026-12-29', 'dinner').map((p) => p.id)).toEqual(['p-lea', 'p-paul', 'p-zoe']);
  });
});

describe('portions', () => {
  it('somme des facteurs + invités, arrondie au quart', () => {
    expect(computeServings([lea, paul, zoe], 0)).toBe(2.5); // 0,75 + 1,2 + 0,55 = 2,5
    expect(computeServings([lea, paul], 2)).toBe(4); // 1,95 + 2 = 3,95 -> 4
    expect(computeServings([paul], 0)).toBe(1.25); // 1,2 -> 1,25
    expect(roundToQuarter(2.12)).toBe(2);
    expect(roundToQuarter(2.13)).toBe(2.25);
  });

  it('au moins 1 portion dès qu’il y a quelqu’un, 0 sinon', () => {
    expect(computeServings([{ portionFactor: 0.4 }], 0)).toBe(1);
    expect(computeServings([], 0)).toBe(0);
    expect(computeServings([], 1)).toBe(1);
    expect(computeServings([], 3)).toBe(3);
  });

  it('le forçage est prioritaire, les restes s’ajoutent', () => {
    expect(resolveServings({ computed: 2.5, override: null })).toBe(2.5);
    expect(resolveServings({ computed: 2.5, override: 6 })).toBe(6);
    expect(resolveServings({ computed: 2.5, override: null, leftoverServings: 2.5 })).toBe(5);
    expect(resolveServings({ computed: 2.5, override: 4, leftoverServings: 1.25 })).toBe(5.25);
  });
});

describe('avertissements', () => {
  const recipe = { title: 'Poulet satay aux champignons', allergens: ['arachides', 'gluten'], dietFlags: ['volaille', 'viande'], totalMinutes: 55, ingredientKeys: ['blanc de poulet', 'beurre de cacahuete', 'champignon de paris'] };

  it('allergie, régime, n’aime pas, temps au-delà de la limite du soir en semaine', () => {
    const w = mealWarnings({ recipe, present: [lea, paul], guests: 0, date: '2026-12-29', slot: 'dinner', settings: { weekdayMaxMinutes: 40 } });
    expect(w).toContain('Léa est allergique aux arachides.');
    expect(w).toContain('Ne convient pas au régime de Paul (végétarien)\u00a0: contient de la volaille.');
    expect(w).toContain('Léa n’aime pas\u00a0: champignons.');
    expect(w).toContain('55\u00a0min\u00a0: au-delà de votre limite du soir en semaine (40\u00a0min).');
  });

  it('pas d’avertissement de temps sans limite réglée ; limite du week-end le samedi', () => {
    expect(mealWarnings({ recipe, present: [], guests: 2, date: '2026-12-29', slot: 'dinner', settings: {} })).toEqual([]);
    const w = mealWarnings({ recipe: { ...recipe, totalMinutes: 135 }, present: [], guests: 2, date: '2027-01-02', slot: 'lunch', settings: { weekendMaxMinutes: 90 } });
    expect(w).toEqual(['2\u00a0h\u00a015\u00a0: au-delà de votre limite du week-end (1\u00a0h\u00a030).']);
  });

  it('allergie déduite d’un marqueur (laitier → lait) et régime sans gluten sans doublon', () => {
    const w = mealWarnings({
      recipe: { title: 'Gratin', allergens: ['gluten'], dietFlags: ['laitier'], totalMinutes: 30 },
      present: [zoe],
      guests: 0,
      date: '2026-12-29',
      slot: 'lunch',
      settings: {},
    });
    expect(w).toEqual(['Zoé est allergique au lait.', 'Ne convient pas au régime de Zoé (sans gluten)\u00a0: contient du gluten.']);
  });

  it('personne présente', () => {
    expect(mealWarnings({ recipe, present: [], guests: 0, date: '2026-12-29', slot: 'lunch', settings: {} })).toEqual(['Personne n’est présent à ce repas.']);
  });

  it('régime : « viande » est omis quand une viande précise est citée', () => {
    expect(dietHits(paul, { allergens: [], dietFlags: ['viande', 'boeuf'] })).toEqual([{ diet: 'vegetarien', flags: ['boeuf'] }]);
    expect(dietHits(paul, { allergens: [], dietFlags: ['viande'] })).toEqual([{ diet: 'vegetarien', flags: ['viande'] }]);
  });

  it('n’aime pas : clé d’ingrédient ou titre, sans faux positif', () => {
    expect(dislikeHits(['Champignons'], { title: 'Risotto', ingredientKeys: ['champignon de paris'] })).toEqual(['Champignons']);
    expect(dislikeHits(['poivrons'], { title: 'Poulet aux poivrons' })).toEqual(['poivrons']);
    expect(dislikeHits(['ail'], { title: 'Salade', ingredientKeys: ['caille'] })).toEqual([]);
  });
});

describe('formats', () => {
  it('minutes en français', () => {
    expect(formatMinutesFr(25)).toBe('25\u00a0min');
    expect(formatMinutesFr(60)).toBe('1\u00a0h');
    expect(formatMinutesFr(75)).toBe('1\u00a0h\u00a015');
  });

  it('limite de temps : réglage sinon défaut', () => {
    expect(maxMinutesFor('2026-12-29', { weekdayMaxMinutes: 30 })).toBe(30);
    expect(maxMinutesFor('2026-12-29', {})).toBe(45);
    expect(maxMinutesFor('2027-01-03', {})).toBe(120);
    expect(maxMinutesFor('2027-01-03', {}, false)).toBeNull();
  });
});

describe('placard (repas annulé)', () => {
  it('quantités lisibles', () => {
    expect(pantryQuantity(0.8125, null)).toBe(1);
    expect(pantryQuantity(3.25, 'piece')).toBe(3.5);
    expect(pantryQuantity(0.2, 'boite')).toBe(0.5);
    expect(pantryQuantity(40.625, 'g')).toBe(41);
    expect(pantryQuantity(16.25, 'cl')).toBe(16.3);
    expect(pantryQuantity(0.8125, 'kg')).toBe(0.81);
    expect(pantryQuantity(null, 'g')).toBeNull();
  });

  it('emplacement et DLC estimée selon le rayon', () => {
    expect(pantryPlacement('cremerie', '2026-12-28')).toEqual({ location: 'frigo', expiryDate: '2026-12-31', expiryKind: 'dlc' });
    expect(pantryPlacement('fruits_legumes', '2026-12-30')).toEqual({ location: 'frigo', expiryDate: '2027-01-02', expiryKind: 'dlc' });
    expect(pantryPlacement('fromage', '2026-12-28')).toEqual({ location: 'frigo', expiryDate: null, expiryKind: null });
    expect(pantryPlacement('surgeles', '2026-12-28')).toEqual({ location: 'congelateur', expiryDate: null, expiryKind: null });
    expect(pantryPlacement('epicerie_salee', '2026-12-28')).toEqual({ location: 'placard', expiryDate: null, expiryKind: null });
  });

  it('rayon : produit, sinon indication, sinon mots-clés', () => {
    expect(ingredientRayon({ name: 'x', rayonHint: 'boucherie', product: null })).toBe('boucherie');
    expect(ingredientRayon({ name: 'lait demi-écrémé', rayonHint: null, product: null })).toBe('cremerie');
  });
});
