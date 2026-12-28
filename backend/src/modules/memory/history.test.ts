import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EventDto } from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { NBSP } from './format';
import { EVENT_TYPES } from './schemas';
import { createOtherHousehold, seedEvent, seedList, seedMeal, seedPerson, seedRecipe, seedWeek, type OtherHousehold } from './testutil';

let ctx: TestContext;
let owner: TestClient;
let member: TestClient;
let other: OtherHousehold;
let hid: string;

const fr = (s: string) => s.replace(/ ([:;!?])/g, `${NBSP}$1`).replace(/« /g, `«${NBSP}`).replace(/ »/g, `${NBSP}»`);

/** Jeudi 31 décembre 2026, 20 h à Paris : date de référence des événements construits. */
const AT = '2026-12-31T19:00:00.000Z';

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner({ displayName: 'Alex' });
  member = await ctx.signupMember(owner, { displayName: 'Sam' });
  other = await createOtherHousehold(ctx);
  hid = owner.me.household.id;
});
afterAll(async () => {
  await ctx.close();
});

async function history(query = '', client: Pick<TestClient, 'get'> | OtherHousehold = owner): Promise<EventDto[]> {
  const res = await client.get(`/api/history${query}`);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

describe('historique — phrases françaises de chaque type d’événement', () => {
  it('résume chaque type, en complétant les charges utiles avec les données du foyer', async () => {
    const lea = await seedPerson(ctx.db, hid, 'Léa Martin');
    const lasagnes = await seedRecipe(ctx.db, hid, 'Lasagnes');
    const tuesdayMeal = await seedMeal(ctx.db, hid, { date: '2026-12-29', slot: 'dinner', recipeId: lasagnes, status: 'cooked' });
    const thursdayMeal = await seedMeal(ctx.db, hid, {
      date: '2026-12-31',
      slot: 'lunch',
      titleOverride: 'Croque-monsieur',
      status: 'skipped',
      skippedReason: 'Pas eu le temps',
      skippedAction: 'postponed',
    });
    const fridayMeal = await seedMeal(ctx.db, hid, { date: '2027-01-01', slot: 'lunch', titleOverride: 'Croque-monsieur' });
    const weekId = await seedWeek(ctx.db, hid, '2027-01-04');
    const listId = await seedList(ctx.db, hid, {
      weekId,
      status: 'done',
      items: [
        { label: 'Lait', rayon: 'cremerie', estimatedCents: 5000, checked: true },
        { label: 'Pâtes', rayon: 'epicerie_salee', estimatedCents: 3740, checked: true },
      ],
    });
    const uid = owner.me.user.id;
    const cases: { type: string; payload: Record<string, unknown>; expected: string; userId?: string }[] = [
      { type: 'menu_generated', payload: { weekId, generatedBy: 'gemini', mealCount: 12 }, expected: "Menu de la semaine du 4 au 10 janv. généré par l'IA (12 repas)" },
      { type: 'meal_cooked', payload: { mealId: tuesdayMeal, cooked: true }, expected: 'Lasagnes cuisinées mardi soir' },
      {
        type: 'meal_skipped',
        payload: { mealId: thursdayMeal, action: 'postpone', movedToMealId: fridayMeal },
        expected: 'Croque-monsieur de jeudi midi non cuisiné (pas eu le temps) — reporté à vendredi',
      },
      { type: 'meal_moved', payload: { fromMealId: tuesdayMeal, toDate: '2026-12-30', toSlot: 'dinner' }, expected: 'Lasagnes déplacées de mardi soir à mercredi soir' },
      { type: 'meal_feedback', payload: { mealId: tuesdayMeal, recipeId: lasagnes, rating: 3, personId: lea }, expected: 'Avis de Léa Martin sur Lasagnes : aimé' },
      { type: 'recipe_created', payload: { recipeId: lasagnes, origin: 'family' }, expected: 'Nouvelle recette : Lasagnes' },
      { type: 'recipe_updated', payload: { recipeId: lasagnes, isFavorite: true }, expected: 'Recette ajoutée aux favoris : Lasagnes' },
      { type: 'list_generated', payload: { listId }, expected: 'Liste de courses générée pour la semaine du 4 au 10 janv. : 2 articles, 87,40\u00a0€ estimés' },
      { type: 'list_completed', payload: { listId, actualTotalCents: 8740 }, expected: 'Liste de courses terminée : 87,40\u00a0€ (2 articles cochés)' },
      { type: 'item_missing', payload: { label: 'Crème fraîche', mealId: tuesdayMeal }, expected: 'Manque signalé : crème fraîche (pour Lasagnes)' },
      { type: 'pantry_added', payload: { count: 3, via: 'shopping' }, expected: '3 produits ajoutés au placard (retour de courses)' },
      { type: 'pantry_used', payload: { label: 'Yaourts' }, expected: 'Produit du placard utilisé : yaourts' },
      { type: 'pantry_thrown', payload: { label: 'Jambon', expiryDate: '2026-12-28' }, expected: 'Produit jeté : jambon (date dépassée)' },
      { type: 'absence_added', payload: { personIds: [lea], startDate: '2027-01-02', endDate: '2027-01-05' }, expected: 'Absence de Léa Martin du 2 au 5 janv.' },
      { type: 'voice_command', payload: { transcript: 'Il n’y a plus de lait', status: 'confirmed', actionCount: 2 }, expected: 'Commande vocale : « Il n’y a plus de lait » — 2 actions effectuées' },
      { type: 'memory_added', payload: { text: 'Léa ne mange pas de champignons' }, expected: 'Retenu : « Léa ne mange pas de champignons »' },
      { type: 'expense_added', payload: { amountCents: 8740, store: 'Leclerc', date: '2026-12-30' }, expected: 'Dépense de 87,40\u00a0€ chez Leclerc (ticket du 30 déc.)' },
      { type: 'catalog_imported', payload: { source: 'drive', rowsImported: 12900 }, expected: 'Catalogue drive importé : 12\u202f900 produits', userId: uid },
      { type: 'invite_created', payload: { inviteeName: 'Camille Durand' }, expected: 'Invitation à créer son foyer envoyée à Camille' },
      { type: 'invite_used', payload: { displayName: 'Camille', householdName: 'Les Camille' }, expected: 'Camille a créé son foyer «\u00a0Les Camille\u00a0» sur Kourses' },
    ];
    expect(new Set(cases.map((c) => c.type))).toEqual(new Set(EVENT_TYPES));
    for (const c of cases) await seedEvent(ctx.db, hid, { type: c.type, payload: c.payload, createdAt: AT, userId: c.userId ?? member.me.user.id });

    const events = await history('?limit=100');
    expect(events.length).toBe(cases.length);
    const byType = new Map(events.map((e) => [e.type, e]));
    for (const c of cases) expect(byType.get(c.type as EventDto['type'])?.summary, c.type).toBe(fr(c.expected));
    expect(byType.get('catalog_imported')).toMatchObject({ userId: uid, userName: 'Alex' });
    expect(byType.get('meal_cooked')).toMatchObject({ userName: 'Sam', createdAt: AT, payload: { mealId: tuesdayMeal, cooked: true } });
  });

  it('les données d’un autre foyer ne servent jamais à compléter une phrase', async () => {
    const theirRecipe = await seedRecipe(ctx.db, other.householdId, 'Recette secrète');
    const id = await seedEvent(ctx.db, hid, { type: 'recipe_updated', payload: { recipeId: theirRecipe } });
    const [e] = await history(`?before=${id + 1}&limit=1`);
    expect(e.id).toBe(id);
    expect(e.summary).toBe('Recette modifiée');
  });
});

describe('historique — pagination, filtres, isolation', () => {
  let ids: number[] = [];
  let pag: OtherHousehold;

  beforeAll(async () => {
    pag = await createOtherHousehold(ctx, 'pagination@test.local');
    const today = todayParis();
    const base = new Date(`${mondayOf(today)}T10:00:00.000Z`).getTime();
    ids = [];
    for (let i = 0; i < 6; i++) {
      ids.push(
        await seedEvent(ctx.db, pag.householdId, {
          type: i % 2 ? 'pantry_used' : 'pantry_thrown',
          payload: { label: `Produit ${i}` },
          createdAt: new Date(base - (6 - i) * 86_400_000).toISOString(),
        }),
      );
    }
    await seedEvent(ctx.db, other.householdId, { type: 'pantry_used', payload: { label: 'Chez les voisins' } });
  });

  it('trie du plus récent au plus ancien et pagine par id (before)', async () => {
    const page1 = await history('?limit=4', pag);
    expect(page1.map((e) => e.id)).toEqual([...ids].reverse().slice(0, 4));
    const page2 = await history(`?limit=4&before=${page1[3].id}`, pag);
    expect(page2.map((e) => e.id)).toEqual([ids[1], ids[0]]);
    expect(await history(`?before=${ids[0]}`, pag)).toEqual([]);
  });

  it('filtre par type (un ou plusieurs) et par dates (heure de Paris)', async () => {
    const used = await history('?type=pantry_used', pag);
    expect(used.every((e) => e.type === 'pantry_used')).toBe(true);
    expect(used.length).toBe(3);
    expect((await history('?type=pantry_used&type=pantry_thrown', pag)).length).toBe(6);
    const monday = mondayOf(todayParis());
    const day = addDays(monday, -3); // événement ids[3]
    const one = await history(`?from=${day}&to=${day}`, pag);
    expect(one.map((e) => e.id)).toEqual([ids[3]]);
    const range = await history(`?from=${addDays(monday, -4)}&to=${addDays(monday, -2)}&type=pantry_used,pantry_thrown`, pag);
    expect(range.map((e) => e.id)).toEqual([ids[4], ids[3], ids[2]]);
  });

  it('valide la requête', async () => {
    for (const q of ['?type=inconnu', '?limit=0', '?limit=500', '?before=abc', '?from=2026-02-30', '?from=2026-12-10&to=2026-12-01']) {
      const res = await owner.get(`/api/history${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(res.json().error.code).toBe('validation');
    }
  });

  it('isole les foyers', async () => {
    const mine = await history('?limit=200');
    expect(mine.some((e) => e.summary.includes('voisins'))).toBe(false);
    const theirs = await history('', other);
    expect(theirs.map((e) => e.summary)).toEqual([fr('Produit du placard utilisé : chez les voisins')]);
  });

  it('limite par défaut à 50 événements', async () => {
    for (let i = 0; i < 50; i++) await seedEvent(ctx.db, pag.householdId, { type: 'memory_added', payload: { text: `Fait ${i}` } });
    expect((await history('', pag)).length).toBe(50);
  });
});
