import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import type { EventDto, MemoryFactDto, MemoryFactSuggestion } from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { createUnconfiguredGemini, FakeGemini, setGemini, type GenerateJsonOptions } from '../../services/gemini';
import { geminiUnavailable } from '../../lib/errors';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { NBSP } from './format';
import { createOtherHousehold, seedAbsence, seedEvent, seedFeedback, seedMeal, seedPerson, seedRecipe, type OtherHousehold } from './testutil';

let ctx: TestContext;
let owner: TestClient;
let member: TestClient;
let other: OtherHousehold;
let leaId: string;
let paulId: string;
let otherPersonId: string;

const fr = (s: string) => s.replace(/ ([:;!?])/g, `${NBSP}$1`).replace(/« /g, `«${NBSP}`).replace(/ »/g, `${NBSP}»`);

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  member = await ctx.signupMember(owner);
  other = await createOtherHousehold(ctx);
  leaId = (await owner.post('/api/persons', { name: 'Léa Martin' })).json().id;
  paulId = (await owner.post('/api/persons', { name: 'Paul' })).json().id;
  otherPersonId = await seedPerson(ctx.db, other.householdId, 'Voisin');
});
afterAll(async () => {
  await ctx.close();
});
afterEach(() => {
  setGemini(createUnconfiguredGemini('m', 'i'));
});

function expectValidation(res: LightMyRequestResponse, field: string) {
  expect(res.statusCode, res.body).toBe(400);
  expect(res.json().error.code).toBe('validation');
  expect(res.json().error.message).toContain(field);
}

describe('mémoire — faits (CRUD)', () => {
  let fridayId: string;

  it('liste vide au départ', async () => {
    const res = await owner.get('/api/memory/facts');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });

  it('crée un fait : texte nettoyé, catégorie devinée, origine « user », événement memory_added', async () => {
    const res = await owner.post('/api/memory/facts', { text: "  Le vendredi   c'est pizza maison  " });
    expect(res.statusCode, res.body).toBe(200);
    const f: MemoryFactDto = res.json();
    expect(f).toMatchObject({ text: "Le vendredi c'est pizza maison", personId: null, category: 'habit', source: 'user', active: true });
    expect(f.createdAt).toBe(f.updatedAt);
    fridayId = f.id;

    const hist: EventDto[] = (await owner.get('/api/history?type=memory_added')).json();
    expect(hist[0].summary).toBe(fr("Retenu : « Le vendredi c'est pizza maison »"));
    expect(hist[0].userName).toBe('Alex');
    expect(hist[0].payload).toMatchObject({ factId: f.id, category: 'habit', source: 'user' });
  });

  it('devine les autres catégories et respecte celle fournie', async () => {
    const health = (await owner.post('/api/memory/facts', { text: 'Paul est allergique aux arachides', personId: paulId })).json();
    expect(health).toMatchObject({ category: 'health', personId: paulId });
    const kitchen = (await member.post('/api/memory/facts', { text: "On n'a pas de four à micro-ondes" })).json();
    expect(kitchen.category).toBe('kitchen');
    const constraint = (await owner.post('/api/memory/facts', { text: 'Le soir en semaine, 30 minutes maximum' })).json();
    expect(constraint.category).toBe('constraint');
    const pref = (await owner.post('/api/memory/facts', { text: 'Léa ne mange pas de champignons', personId: leaId, category: 'preference', source: 'voice' })).json();
    expect(pref).toMatchObject({ category: 'preference', source: 'voice', personId: leaId });
    const other = (await owner.post('/api/memory/facts', { text: 'Paul adore le poisson pané', category: 'other' })).json();
    expect(other.category).toBe('other');
  });

  it('valide le texte, la catégorie, la personne et refuse les clés inconnues', async () => {
    expectValidation(await owner.post('/api/memory/facts', {}), 'text');
    expectValidation(await owner.post('/api/memory/facts', { text: ' ab ' }), '3 caractères minimum');
    expectValidation(await owner.post('/api/memory/facts', { text: 'x'.repeat(301) }), '300 caractères maximum');
    expectValidation(await owner.post('/api/memory/facts', { text: 'Un fait valide', category: 'divers' }), 'catégorie inconnue');
    expectValidation(await owner.post('/api/memory/facts', { text: 'Un fait valide', source: 'robot' }), 'origine inconnue');
    expectValidation(await owner.post('/api/memory/facts', { text: 'Un fait valide', personId: 'pas-un-uuid' }), 'personId');
    expectValidation(await owner.post('/api/memory/facts', { text: 'Un fait valide', personId: otherPersonId }), 'personne inconnue');
    expectValidation(await owner.post('/api/memory/facts', { text: 'Un fait valide', couleur: 'bleu' }), 'champ inconnu');
    expectValidation(await owner.post('/api/memory/facts', { text: 42 }), 'texte attendu');
  });

  it('refuse un doublon (casse, accents et ponctuation ignorés)', async () => {
    const res = await member.post('/api/memory/facts', { text: "le VENDREDI, c'est pizza maison !" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe('Ce fait est déjà enregistré.');
    // Même texte pour une personne précise : autorisé.
    const forLea = await owner.post('/api/memory/facts', { text: "Le vendredi c'est pizza maison", personId: leaId });
    expect(forLea.statusCode).toBe(200);
  });

  it('modifie partiellement un fait (texte, catégorie, activation, personne)', async () => {
    const empty = await owner.patch(`/api/memory/facts/${fridayId}`, {});
    expect(empty.statusCode).toBe(200);
    expect(empty.json().text).toBe("Le vendredi c'est pizza maison");

    const res = await member.patch(`/api/memory/facts/${fridayId}`, { text: 'Le vendredi soir, pizza maison', active: false, category: 'habit' });
    expect(res.statusCode, res.body).toBe(200);
    const f: MemoryFactDto = res.json();
    expect(f).toMatchObject({ text: 'Le vendredi soir, pizza maison', active: false });
    expect(new Date(f.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(f.createdAt).getTime());

    const withPerson = await owner.patch(`/api/memory/facts/${fridayId}`, { personId: paulId });
    expect(withPerson.json().personId).toBe(paulId);
    const cleared = await owner.patch(`/api/memory/facts/${fridayId}`, { personId: null });
    expect(cleared.json().personId).toBeNull();

    expectValidation(await owner.patch(`/api/memory/facts/${fridayId}`, { text: 'no' }), 'text');
    expectValidation(await owner.patch(`/api/memory/facts/${fridayId}`, { personId: otherPersonId }), 'personne inconnue');
    expectValidation(await owner.patch(`/api/memory/facts/${fridayId}`, { inconnu: true }), 'champ inconnu');
    const dup = await owner.patch(`/api/memory/facts/${fridayId}`, { text: 'Léa ne mange pas de champignons', personId: leaId });
    expect(dup.statusCode).toBe(409);
  });

  it('filtre la liste et trie les faits actifs en premier', async () => {
    const all: MemoryFactDto[] = (await owner.get('/api/memory/facts')).json();
    expect(all.length).toBe(7);
    expect(all[all.length - 1].active).toBe(false);
    const inactive: MemoryFactDto[] = (await owner.get('/api/memory/facts?active=false')).json();
    expect(inactive.map((f) => f.id)).toEqual([fridayId]);
    const lea: MemoryFactDto[] = (await owner.get(`/api/memory/facts?personId=${leaId}`)).json();
    expect(lea.every((f) => f.personId === leaId)).toBe(true);
    expect(lea.length).toBe(2);
    const health: MemoryFactDto[] = (await owner.get('/api/memory/facts?category=health')).json();
    expect(health.map((f) => f.text)).toEqual(['Paul est allergique aux arachides']);
    expectValidation(await owner.get('/api/memory/facts?category=nope'), 'catégorie inconnue');
  });

  it('isole les foyers (404 sur le fait d’un autre foyer)', async () => {
    const theirs = await other.post('/api/memory/facts', { text: 'Chez nous, raclette le dimanche' });
    expect(theirs.statusCode).toBe(200);
    const theirId = theirs.json().id;
    expect((await other.get('/api/memory/facts')).json().map((f: MemoryFactDto) => f.text)).toEqual(['Chez nous, raclette le dimanche']);
    expect((await owner.get('/api/memory/facts')).json().some((f: MemoryFactDto) => f.id === theirId)).toBe(false);
    expect((await owner.patch(`/api/memory/facts/${theirId}`, { active: false })).statusCode).toBe(404);
    expect((await owner.del(`/api/memory/facts/${theirId}`)).statusCode).toBe(404);
    expect((await other.patch(`/api/memory/facts/${fridayId}`, { active: true })).statusCode).toBe(404);
    expect((await owner.patch('/api/memory/facts/pas-un-uuid', {})).statusCode).toBe(400);
  });

  it('supprime un fait (204 puis 404)', async () => {
    const created = (await owner.post('/api/memory/facts', { text: 'Fait temporaire à supprimer' })).json();
    expect((await owner.del(`/api/memory/facts/${created.id}`)).statusCode).toBe(204);
    expect((await owner.del(`/api/memory/facts/${created.id}`)).statusCode).toBe(404);
    expect((await owner.get('/api/memory/facts')).json().some((f: MemoryFactDto) => f.id === created.id)).toBe(false);
  });

  it('supprimer une personne supprime ses faits', async () => {
    const tmp = (await owner.post('/api/persons', { name: 'Invité' })).json();
    await owner.post('/api/memory/facts', { text: 'Invité ne mange pas de porc', personId: tmp.id });
    expect((await owner.del(`/api/persons/${tmp.id}`)).statusCode).toBe(204);
    expect((await owner.get('/api/memory/facts')).json().some((f: MemoryFactDto) => f.personId === tmp.id)).toBe(false);
  });
});

describe('mémoire — propositions (POST /memory/suggest)', () => {
  let ctx2: TestContext;
  let o2: TestClient;
  let lea2: string;
  let paul2: string;
  let hid: string;
  const today = todayParis();
  const monday = mondayOf(today);

  beforeAll(async () => {
    ctx2 = await createTestContext();
    o2 = await ctx2.signupOwner({ email: 'suggest@test.local' });
    hid = o2.me.household.id;
    lea2 = (await o2.post('/api/persons', { name: 'Léa' })).json().id;
    paul2 = (await o2.post('/api/persons', { name: 'Paul' })).json().id;
    const lasagnes = await seedRecipe(ctx2.db, hid, 'Lasagnes');
    const soupe = await seedRecipe(ctx2.db, hid, 'Soupe de potiron');
    const quiche = await seedRecipe(ctx2.db, hid, 'Quiche lorraine');
    // Deux mardis soir non cuisinés (manque de temps).
    for (const w of [1, 2]) {
      await seedMeal(ctx2.db, hid, {
        date: addDays(monday, -7 * w + 1),
        slot: 'dinner',
        recipeId: lasagnes,
        status: 'skipped',
        skippedReason: w === 1 ? 'Pas eu le temps' : 'rentrés trop tard',
        skippedAction: 'postponed',
      });
    }
    // Quiche cuisinée trois fois en trois semaines.
    for (const w of [1, 2, 3]) await seedMeal(ctx2.db, hid, { date: addDays(monday, -7 * w + 3), slot: 'dinner', recipeId: quiche, status: 'cooked' });
    // Avis : Lasagnes adorées deux fois, soupe pas aimée par Léa.
    await seedFeedback(ctx2.db, hid, { recipeId: lasagnes, rating: 4, personId: paul2 });
    await seedFeedback(ctx2.db, hid, { recipeId: lasagnes, rating: 4, personId: lea2 });
    await seedFeedback(ctx2.db, hid, { recipeId: soupe, rating: 1, personId: lea2, comment: 'Trop fade' });
    // Paul a changé d'avis sur la soupe : son dernier avis est positif.
    await seedFeedback(ctx2.db, hid, { recipeId: soupe, rating: 1, personId: paul2, createdAt: new Date(Date.now() - 86_400_000 * 10).toISOString() });
    await seedFeedback(ctx2.db, hid, { recipeId: soupe, rating: 3, personId: paul2 });
    // Beurre manquant signalé deux jours différents.
    await seedEvent(ctx2.db, hid, { type: 'item_missing', payload: { label: 'Beurre' }, createdAt: new Date(Date.now() - 86_400_000 * 2).toISOString() });
    await seedEvent(ctx2.db, hid, { type: 'item_missing', payload: { items: [{ label: 'beurre' }] }, createdAt: new Date(Date.now() - 86_400_000 * 9).toISOString() });
    await seedEvent(ctx2.db, hid, { type: 'item_missing', payload: { label: 'Farine' } });
    // Paul absent deux mercredis midi.
    for (const w of [1, 3]) {
      const wed = addDays(monday, -7 * w + 2);
      await seedAbsence(ctx2.db, hid, paul2, wed, wed, ['lunch']);
    }
    // Absence longue (vacances) : ignorée pour les habitudes.
    await seedAbsence(ctx2.db, hid, lea2, addDays(monday, -21), addDays(monday, -8));
  });
  afterAll(async () => {
    await ctx2.close();
  });

  async function suggest(client: TestClient = o2): Promise<MemoryFactSuggestion[]> {
    const res = await client.post('/api/memory/suggest');
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  }

  it('sans Gemini : règles simples (non cuisinés, avis, absences, manques, recettes refaites)', async () => {
    const s = await suggest();
    expect(s.length).toBeLessThanOrEqual(6);
    expect(s.every((x) => x.source === 'system' && x.reason.length > 0)).toBe(true);
    const texts = s.map((x) => x.text);
    expect(texts).toContain('Le mardi soir, souvent pas le temps de cuisiner');
    expect(texts).toContain(fr('La recette « Lasagnes » plaît beaucoup'));
    expect(texts).toContain(fr("Léa n'aime pas la recette « Soupe de potiron »"));
    expect(texts).toContain("Paul n'est souvent pas là le mercredi midi");
    expect(texts).toContain(fr("On manque souvent de beurre : en garder d'avance"));
    expect(texts).toContain(fr('On refait souvent la recette « Quiche lorraine »'));
    expect(texts.some((t) => t.includes('Paul') && t.includes('Soupe'))).toBe(false);
    expect(texts.some((t) => /farine/i.test(t))).toBe(false);
    expect(texts.some((t) => t.startsWith('Léa n\'est souvent'))).toBe(false);
    const dislike = s.find((x) => x.text.includes('Soupe'))!;
    expect(dislike).toMatchObject({ personId: lea2, category: 'preference' });
    const tuesday = s.find((x) => x.text.startsWith('Le mardi soir'))!;
    expect(tuesday).toMatchObject({ personId: null, category: 'constraint' });
    expect(tuesday.reason).toContain('2 repas du mardi soir non cuisinés');
    expect(s.find((x) => x.text.startsWith('Paul'))!.personId).toBe(paul2);
  });

  it('ne repropose pas un fait déjà connu, une proposition refusée ni un fait supprimé', async () => {
    const before = await suggest();
    // Fait existant reformulé sur le mardi soir.
    expect((await o2.post('/api/memory/facts', { text: "Le mardi soir on n'a jamais le temps" })).statusCode).toBe(200);
    // Proposition acceptée telle quelle (origine reprise).
    const lea = before.find((x) => x.text.includes('Soupe'))!;
    const accepted = await o2.post('/api/memory/facts', { text: lea.text, personId: lea.personId, category: lea.category, source: lea.source });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().source).toBe('system');
    // Proposition refusée.
    const loved = before.find((x) => x.text.includes('Lasagnes'))!;
    expect((await o2.post('/api/memory/suggest/dismiss', { texts: [loved.text] })).statusCode).toBe(204);

    const after = (await suggest()).map((x) => x.text);
    expect(after.some((t) => t.startsWith('Le mardi soir'))).toBe(false);
    expect(after).not.toContain(lea.text);
    expect(after).not.toContain(loved.text);
    expect(after).toContain("Paul n'est souvent pas là le mercredi midi");

    // Supprimer le fait accepté ne le fait pas revenir dans les propositions.
    expect((await o2.del(`/api/memory/facts/${accepted.json().id}`)).statusCode).toBe(204);
    expect((await suggest()).map((x) => x.text)).not.toContain(lea.text);

    expectValidation(await o2.post('/api/memory/suggest/dismiss', { texts: [] }), 'au moins un texte');
    expectValidation(await o2.post('/api/memory/suggest/dismiss', { texts: 'texte' }), 'liste attendue');
  });

  it('avec Gemini (memory.suggest) : contexte sans données sensibles, sorties nettoyées et filtrées', async () => {
    await o2.post('/api/persons', { name: 'Zoé Bernard' });
    await seedEvent(ctx2.db, hid, { type: 'meal_feedback', payload: { title: 'Gratin', rating: 3, personName: 'Inès Dupont' } });
    await seedEvent(ctx2.db, hid, { type: 'absence_added', payload: { personNames: ['Hugo Durand'], startDate: today, endDate: today } });
    let captured: GenerateJsonOptions<unknown> | null = null;
    const fake = new FakeGemini().on('memory.suggest', (opts) => {
      captured = opts;
      return {
        facts: [
          { text: 'Paul adore le poisson pané', personId: paul2, category: 'preference', reason: 'Deux avis enthousiastes' },
          { text: '  Le dimanche midi, repas en famille chez les grands-parents ', personId: 'inconnu', category: 'bizarre', reason: '' },
          { text: "Le mardi soir on n'a jamais le temps", personId: null, category: 'constraint', reason: 'doublon' },
          { text: 'ok', personId: null, category: 'other', reason: 'trop court' },
          { text: 'Le dimanche midi, repas en famille chez les grands parents', personId: null, category: 'habit', reason: 'doublon interne' },
        ],
      };
    });
    setGemini(fake);
    const s = await suggest();
    expect(fake.calls.map((c) => c.label)).toEqual(['memory.suggest']);
    expect(s).toEqual([
      { text: 'Paul adore le poisson pané', personId: paul2, category: 'preference', source: 'gemini', reason: 'Deux avis enthousiastes' },
      {
        text: 'Le dimanche midi, repas en famille chez les grands-parents',
        personId: null,
        category: 'habit',
        source: 'gemini',
        reason: "Déduit de l'activité récente du foyer",
      },
    ]);
    const prompt = String((captured as unknown as GenerateJsonOptions<unknown>).parts);
    expect(prompt).toContain('Léa');
    expect(prompt).toContain("Le mardi soir on n'a jamais le temps");
    expect(prompt).toContain('Indices calculés');
    expect(prompt).toContain('repas non cuisinés le mardi soir');
    expect(prompt).toContain('Manque signalé');
    expect(prompt).toContain('Propositions refusées');
    expect(prompt).toContain('Zoé');
    expect(prompt).toContain("Avis d'Inès sur Gratin");
    expect(prompt).toContain("Absence d'Hugo");
    for (const surname of ['Bernard', 'Dupont', 'Durand', 'Alex']) expect(prompt).not.toContain(surname);
    expect(prompt).not.toContain('suggest@test.local');
    expect(prompt).not.toContain(o2.me.user.id);
  });

  it('Gemini en échec : repli sur les règles', async () => {
    setGemini(
      new FakeGemini().on('memory.suggest', () => {
        throw geminiUnavailable('Quota dépassé.');
      }),
    );
    const s = await suggest();
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((x) => x.source === 'system')).toBe(true);
  });

  it('foyer sans activité : aucune proposition', async () => {
    const lonely = await createOtherHousehold(ctx2, 'seul@test.local');
    const res = await lonely.post('/api/memory/suggest', {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });
});
