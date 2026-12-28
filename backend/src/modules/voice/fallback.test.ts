import { describe, expect, it } from 'vitest';
import type { VoiceAction } from '@shared/api-types';
import { interpretFallback, normalizeFr, parseWhen, splitClauses, type FallbackEnv } from './fallback';

const LEA = '00000000-0000-4000-8000-000000000001';
const PAUL = '00000000-0000-4000-8000-000000000002';
const TOM = '00000000-0000-4000-8000-000000000003';
const LASAGNES = '10000000-0000-4000-8000-000000000001';
const GRATIN = '10000000-0000-4000-8000-000000000002';
const SOUPE = '10000000-0000-4000-8000-000000000003';

// Lundi 28 décembre 2026, 19 h.
const env: FallbackEnv = {
  today: '2026-12-28',
  hour: 19,
  persons: [
    { id: LEA, name: 'Léa' },
    { id: PAUL, name: 'Paul' },
    { id: TOM, name: 'Tom', isChild: true },
  ],
  meals: [
    { id: LASAGNES, date: '2026-12-28', slot: 'dinner', title: 'Lasagnes à la bolognaise', status: 'planned' },
    { id: GRATIN, date: '2026-12-29', slot: 'lunch', title: 'Gratin dauphinois', status: 'planned' },
    { id: SOUPE, date: '2026-12-29', slot: 'dinner', title: 'Soupe de légumes', status: 'planned' },
  ],
  mealSlots: ['lunch', 'dinner'],
};

const run = (text: string, e: FallbackEnv = env) => interpretFallback(text, e).actions;
const only = <T extends VoiceAction['type']>(actions: VoiceAction[], type: T) => {
  const found = actions.filter((a) => a.type === type);
  expect(found, `action ${type} attendue dans ${JSON.stringify(actions)}`).toHaveLength(1);
  return found[0] as Extract<VoiceAction, { type: T }>;
};

describe('normalizeFr / parseWhen', () => {
  it('normalise accents, apostrophes et ligatures', () => {
    expect(normalizeFr('Léa n’est pas là, œufs')).toBe("lea n'est pas la, oeufs");
  });

  it('résout les jours relatifs depuis aujourd’hui', () => {
    expect(parseWhen('demain soir', '2026-12-28').dates).toEqual(['2026-12-29']);
    expect(parseWhen('demain soir', '2026-12-28').slots).toEqual(['dinner']);
    expect(parseWhen('apres-demain', '2026-12-28').dates).toEqual(['2026-12-30']);
    expect(parseWhen('jeudi', '2026-12-28').dates).toEqual(['2026-12-31']);
    expect(parseWhen('lundi', '2026-12-28').dates).toEqual(['2026-12-28']);
    expect(parseWhen('lundi prochain', '2026-12-28').dates).toEqual(['2027-01-04']);
    expect(parseWhen('jeudi', '2026-12-28', 'past').dates).toEqual(['2026-12-24']);
    expect(parseWhen('hier soir', '2026-12-28').dates).toEqual(['2026-12-27']);
  });

  it('résout les jours du mois, les dates complètes et les périodes', () => {
    expect(parseWhen('le 5', '2026-12-28').dates).toEqual(['2027-01-05']);
    expect(parseWhen('le 30', '2026-12-28').dates).toEqual(['2026-12-30']);
    expect(parseWhen('le 3 janvier', '2026-12-28').dates).toEqual(['2027-01-03']);
    expect(parseWhen('le 1er fevrier', '2026-12-28').dates).toEqual(['2027-02-01']);
    expect(parseWhen('05/01', '2026-12-28').dates).toEqual(['2027-01-05']);
    expect(parseWhen('ce week-end', '2026-12-28').range).toEqual({ start: '2027-01-02', end: '2027-01-03' });
    expect(parseWhen('du 12 au 16', '2026-12-28').range).toEqual({ start: '2027-01-12', end: '2027-01-16' });
    expect(parseWhen('du 30 decembre au 2 janvier', '2026-12-28').range).toEqual({ start: '2026-12-30', end: '2027-01-02' });
    expect(parseWhen('la semaine prochaine', '2026-12-28').range).toEqual({ start: '2027-01-04', end: '2027-01-10' });
    expect(parseWhen('ce midi', '2026-12-28')).toMatchObject({ dates: ['2026-12-28'], slots: ['lunch'] });
    expect(parseWhen('au petit-dejeuner', '2026-12-28').slots).toEqual(['breakfast']);
  });
});

describe('splitClauses', () => {
  it('garde les listes d’articles et sépare les intentions', () => {
    const c = splitClauses('il manque du beurre et ajoute du papier toilette, et Léa n’est pas là jeudi soir');
    expect(c.map((x) => x.intent)).toEqual(['missing', 'add', 'absence']);
    expect(splitClauses('ajoute du lait, des œufs et 1,5 kg de farine')).toHaveLength(1);
  });
});

describe('interpretFallback', () => {
  it('« ajoute du lait et des œufs »', () => {
    const a = only(run('Ajoute du lait et des œufs'), 'add_shopping_items');
    expect(a.items.map((i) => i.label)).toEqual(['Lait', 'Œufs']);
  });

  it('quantités : « ajoute 2 litres de lait, une douzaine d’œufs et 3 paquets de pâtes »', () => {
    const a = only(run('ajoute 2 litres de lait, une douzaine d’œufs et 3 paquets de pâtes'), 'add_shopping_items');
    expect(a.items).toEqual([
      { label: 'Lait', quantityText: '2 litres' },
      { label: 'Œufs', quantityText: 'une douzaine' },
      { label: 'Pâtes', quantityText: '3 paquets', packages: 3 },
    ]);
  });

  it('« il manque du beurre » et « il n’y a plus de lait »', () => {
    expect(only(run('il manque du beurre'), 'report_missing').items).toEqual([{ label: 'Beurre' }]);
    expect(only(run("Il n'y a plus de lait"), 'report_missing').items).toEqual([{ label: 'Lait' }]);
    expect(only(run('il manque de la crème fraîche'), 'report_missing').items).toEqual([{ label: 'Crème fraîche' }]);
  });

  it('phrase composée : manque + ajout + absence', () => {
    const actions = run('il manque du beurre et ajoute du papier toilette, et Léa n’est pas là jeudi soir');
    expect(actions.map((a) => a.type)).toEqual(['report_missing', 'add_shopping_items', 'set_absence']);
    expect(only(actions, 'add_shopping_items').items[0].label).toBe('Papier toilette');
    expect(only(actions, 'set_absence')).toMatchObject({ personIds: [LEA], personNames: ['Léa'], startDate: '2026-12-31', endDate: '2026-12-31', slots: ['dinner'] });
  });

  it('« on n’est pas là jeudi soir » : tout le foyer', () => {
    expect(only(run("On n'est pas là jeudi soir"), 'set_absence')).toMatchObject({ personIds: [LEA, PAUL, TOM], startDate: '2026-12-31', slots: ['dinner'] });
  });

  it('« Léa n’est pas là ce week-end » : samedi et dimanche, tous les repas', () => {
    expect(only(run('Léa n’est pas là ce week-end'), 'set_absence')).toMatchObject({
      personIds: [LEA],
      startDate: '2027-01-02',
      endDate: '2027-01-03',
      slots: ['breakfast', 'lunch', 'dinner'],
    });
  });

  it('absences : cantine, enfants, période, personne inconnue', () => {
    expect(only(run('Paul mange à la cantine mardi midi'), 'set_absence')).toMatchObject({ personIds: [PAUL], startDate: '2026-12-29', slots: ['lunch'], note: 'À la cantine' });
    expect(only(run('les enfants ne sont pas là demain'), 'set_absence').personIds).toEqual([TOM]);
    expect(only(run('Paul ne sera pas là du 12 au 16'), 'set_absence')).toMatchObject({ startDate: '2027-01-12', endDate: '2027-01-16' });
    const r = interpretFallback('Mamie n’est pas là jeudi', env);
    expect(r.actions).toEqual([]);
    expect(r.reply).toContain('Mamie');
  });

  it('« retiens que Paul n’aime pas les champignons »', () => {
    expect(only(run('retiens que Paul n’aime pas les champignons'), 'add_memory_fact')).toEqual({
      type: 'add_memory_fact',
      text: 'Paul n’aime pas les champignons',
      personId: PAUL,
      personName: 'Paul',
      category: 'preference',
    });
    expect(only(run('note que le vendredi c’est pizza maison'), 'add_memory_fact')).toMatchObject({ personId: null, category: 'habit' });
  });

  it('« budget 120 euros »', () => {
    expect(only(run('budget 120 euros'), 'set_budget').weeklyBudgetCents).toBe(12000);
    expect(only(run('mets le budget à 95,50 €'), 'set_budget').weeklyBudgetCents).toBe(9550);
  });

  it('« ce soir on a mangé les lasagnes » -> mark_cooked', () => {
    expect(only(run('ce soir on a mangé les lasagnes'), 'mark_cooked')).toEqual({ type: 'mark_cooked', date: '2026-12-28', slot: 'dinner', mealId: LASAGNES });
    // Plat cité sans date : retrouvé par son nom
    expect(only(run('on a fait le gratin', { ...env, today: '2026-12-29', hour: 14 }), 'mark_cooked')).toMatchObject({ mealId: GRATIN, date: '2026-12-29', slot: 'lunch' });
  });

  it('« on n’a pas fait le repas de ce soir » -> skip_meal cancel', () => {
    expect(only(run("on n'a pas fait le repas de ce soir"), 'skip_meal')).toMatchObject({ date: '2026-12-28', slot: 'dinner', mealId: LASAGNES, action: 'cancel', targetDate: null });
  });

  it('« ce soir on n’a pas fait les lasagnes, on les décale à demain » -> postpone', () => {
    expect(only(run("ce soir on n'a pas fait les lasagnes, on les décale à demain"), 'skip_meal')).toMatchObject({
      mealId: LASAGNES,
      action: 'postpone',
      targetDate: '2026-12-29',
      targetSlot: 'dinner',
    });
    expect(only(run('décale les lasagnes à demain midi'), 'skip_meal')).toMatchObject({ mealId: LASAGNES, action: 'postpone', targetDate: '2026-12-29', targetSlot: 'lunch' });
    expect(only(run("on n'a pas eu le temps ce soir"), 'skip_meal')).toMatchObject({ mealId: LASAGNES, reason: 'Pas eu le temps' });
  });

  it('« le yaourt périme le 5 » -> add_pantry_items', () => {
    expect(only(run('le yaourt périme le 5'), 'add_pantry_items').items).toEqual([
      { label: 'Yaourt', location: 'frigo', expiryDate: '2027-01-05', expiryKind: 'dlc', addedVia: 'voice' },
    ]);
    const multi = only(run('les yaourts périment le 5, le poulet à consommer avant mardi, le jambon jeudi'), 'add_pantry_items').items;
    expect(multi.map((i) => [i.label, i.expiryDate])).toEqual([
      ['Yaourts', '2027-01-05'],
      ['Poulet', '2026-12-29'],
      ['Jambon', '2026-12-31'],
    ]);
    expect(only(run('le lait expire le 3 janvier'), 'add_pantry_items').items[0]).toMatchObject({ label: 'Lait', expiryDate: '2027-01-03' });
  });

  it('changer un plat, générer la semaine, avis', () => {
    expect(only(run('trouve un plat plus rapide pour mardi soir'), 'swap_meal')).toMatchObject({ mode: 'faster', date: '2026-12-29', slot: 'dinner', mealId: SOUPE });
    expect(only(run('prépare les menus de la semaine prochaine avec plus de légumes'), 'generate_week')).toMatchObject({ weekStart: '2027-01-04', instructions: 'Plus de légumes' });
    const fb = run('ce soir on a mangé les lasagnes, les enfants ont adoré');
    expect(only(fb, 'feedback')).toMatchObject({ mealId: LASAGNES, rating: 4 });
  });

  it('question sur le repas du soir', () => {
    const r = interpretFallback('Qu’est-ce qu’on mange ce soir ?', env);
    expect(only(r.actions, 'answer').text).toBe('Ce soir : Lasagnes à la bolognaise.');
  });

  it('recette dictée', () => {
    const a = only(run('Voilà comment on fait le gratin de mamie : pommes de terre, crème, lardons, une heure au four'), 'add_recipe');
    expect(a.draft.title.toLowerCase()).toContain('gratin');
    expect(a.draft.ingredients.length).toBeGreaterThanOrEqual(3);
  });

  it('phrase incomprise -> réponse d’aide', () => {
    const r = interpretFallback('blablabla', env);
    expect(r.actions).toEqual([{ type: 'answer', text: r.reply }]);
    expect(r.reply).toContain('Ajoute du lait');
  });
});

describe('annuler ou décaler un repas passé ou à venir', () => {
  const PASSE = '20000000-0000-4000-8000-000000000001'; // jeudi 24 (passé, non coché)
  const TARTE = '20000000-0000-4000-8000-000000000002'; // samedi 26 (passé)
  const SOUPE2 = '20000000-0000-4000-8000-000000000003'; // ce soir
  const LASAGNES2 = '20000000-0000-4000-8000-000000000004'; // mercredi 30
  const POULET = '20000000-0000-4000-8000-000000000005'; // jeudi 31
  const e2: FallbackEnv = {
    ...env,
    meals: [
      { id: PASSE, date: '2026-12-24', slot: 'dinner', title: 'Gratin dauphinois', status: 'planned' },
      { id: TARTE, date: '2026-12-26', slot: 'dinner', title: 'Tarte aux poireaux', status: 'planned' },
      { id: SOUPE2, date: '2026-12-28', slot: 'dinner', title: 'Soupe de légumes', status: 'planned' },
      { id: LASAGNES2, date: '2026-12-30', slot: 'dinner', title: 'Lasagnes', status: 'planned' },
      { id: POULET, date: '2026-12-31', slot: 'dinner', title: 'Poulet rôti', status: 'planned' },
    ],
  };
  const skip = (text: string) => only(run(text, e2), 'skip_meal');

  it('« annule / on ne fera pas … jeudi » vise le repas à venir', () => {
    for (const t of ['Annule le poulet de jeudi', 'On ne fera pas le poulet jeudi', 'On ne va pas faire le poulet jeudi', 'on zappe le repas de jeudi', 'Jeudi soir on ne fera pas le poulet', 'annule le poulet']) {
      expect(skip(t), t).toMatchObject({ action: 'cancel', date: '2026-12-31', slot: 'dinner', mealId: POULET });
    }
    expect(skip('annule le repas de samedi soir')).toMatchObject({ date: '2027-01-02', mealId: null });
    expect(skip('on saute le repas de mercredi')).toMatchObject({ date: '2026-12-30', mealId: LASAGNES2 });
  });

  it('« on n’a pas fait … » vise toujours le repas passé', () => {
    expect(skip("on n'a pas fait le repas de jeudi")).toMatchObject({ date: '2026-12-24', mealId: PASSE });
    expect(skip("on n'a pas fait le gratin")).toMatchObject({ date: '2026-12-24', mealId: PASSE });
    expect(skip("on n'a pas eu le temps ce soir")).toMatchObject({ date: '2026-12-28', mealId: SOUPE2 });
  });

  it('« décale X de <jour A> à <jour B> » : repas d’origine et date cible', () => {
    expect(skip('Décale les lasagnes de mercredi à vendredi')).toMatchObject({ action: 'postpone', mealId: LASAGNES2, targetDate: '2027-01-01', targetSlot: 'dinner' });
    expect(skip('reporte le poulet de jeudi à samedi')).toMatchObject({ mealId: POULET, targetDate: '2027-01-02' });
    expect(skip('décale le repas de jeudi à samedi')).toMatchObject({ date: '2026-12-31', mealId: POULET, targetDate: '2027-01-02' });
    expect(skip('Jeudi on décale le poulet à samedi')).toMatchObject({ mealId: POULET, targetDate: '2027-01-02' });
    expect(skip('Le poulet de jeudi, on le décale à samedi')).toMatchObject({ mealId: POULET, targetDate: '2027-01-02' });
    expect(skip('décale le poulet à samedi à midi')).toMatchObject({ mealId: POULET, targetDate: '2027-01-02', targetSlot: 'lunch' });
    // « demain » se compte depuis aujourd'hui, pas depuis le repas d'origine.
    expect(skip('décale les lasagnes à demain midi')).toMatchObject({ mealId: LASAGNES2, targetDate: '2026-12-29', targetSlot: 'lunch' });
    expect(skip('on ne fera pas le poulet jeudi, on le décale à samedi')).toMatchObject({ mealId: POULET, action: 'postpone', targetDate: '2027-01-02' });
    expect(skip("on n'a pas fait la soupe ce soir, demain on la fera")).toMatchObject({ mealId: SOUPE2, action: 'postpone', targetDate: '2026-12-29' });
  });

  it('dates : année finale d’une période, « dans huit / quinze jours »', () => {
    expect(only(run('Léa n’est pas là du 28 décembre au 3 janvier 2027'), 'set_absence')).toMatchObject({ startDate: '2026-12-28', endDate: '2027-01-03' });
    expect(parseWhen('du 2 au 5 janvier 2027', '2026-12-28').range).toEqual({ start: '2027-01-02', end: '2027-01-05' });
    expect(parseWhen('dans huit jours', '2026-12-28').dates).toEqual(['2027-01-04']);
    expect(parseWhen('dans quinze jours', '2026-12-28').dates).toEqual(['2027-01-11']);
    expect(parseWhen('dans 3 jours', '2026-12-28').dates).toEqual(['2026-12-31']);
    expect(only(run('le yaourt périme dans huit jours'), 'add_pantry_items').items[0].expiryDate).toBe('2027-01-04');
  });
});
