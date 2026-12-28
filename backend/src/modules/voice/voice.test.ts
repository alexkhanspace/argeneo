import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PersonDto, VoiceAction, VoiceInterpretation } from '@shared/api-types';
import { addDays, mondayOf, todayParis } from '../../lib/dates';
import { hashPassword } from '../../lib/password';
import { FakeGemini, type GenerateJsonOptions } from '../../services/gemini';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';

const today = todayParis();
const tomorrow = addDays(today, 1);
const monday = mondayOf(today);

/** Réponse Gemini simulée, modifiable test par test. */
let nextOutput: unknown = { transcript: '', reply: '', actions: [] };
const gemini = new FakeGemini({ 'voice.interpret': () => nextOutput });

let ctx: TestContext;
let owner: TestClient;
let lea: PersonDto;
let paul: PersonDto;
let lasagnesMealId: string;
let gratinMealId: string;
let laitId: number;

async function insertRecipe(householdId: string, title: string, emoji: string): Promise<string> {
  const r = await ctx.db.one<{ id: string }>(
    `INSERT INTO recipes (household_id, title, emoji, servings) VALUES ($1, $2, $3, 4) RETURNING id`,
    [householdId, title, emoji],
  );
  return r.id;
}

async function insertMeal(householdId: string, date: string, slot: string, recipeId: string | null): Promise<string> {
  const ws = mondayOf(date);
  const week = await ctx.db.one<{ id: string }>(
    `INSERT INTO weeks (household_id, start_date) VALUES ($1, $2)
     ON CONFLICT (household_id, start_date) DO UPDATE SET updated_at = now() RETURNING id`,
    [householdId, ws],
  );
  const m = await ctx.db.one<{ id: string }>(
    `INSERT INTO meals (week_id, household_id, date, slot, recipe_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [week.id, householdId, date, slot, recipeId],
  );
  return m.id;
}

async function interpret(client: TestClient, text: string, context: Record<string, unknown> = {}): Promise<VoiceInterpretation> {
  const res = await client.post('/api/voice/interpret', { text, context: { today, ...context } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

/** Client authentifié d'un AUTRE foyer (l'inscription libre n'est possible que pour le premier compte). */
async function otherHousehold(name: string): Promise<TestClient> {
  const email = `${name.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
  const h = await ctx.db.one<{ id: string }>(`INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id`, [name, `INV${Math.random().toString(36).slice(2, 10)}`]);
  await ctx.db.exec(`INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, $2, $3, $4, 'owner')`, [h.id, email, name, await hashPassword('motdepasse123')]);
  const res = await ctx.anon.post('/api/auth/login', { email, password: 'motdepasse123' });
  const c = res.cookies.find((x) => x.name === 'kourses_session');
  if (!c) throw new Error(`connexion impossible : ${res.body}`);
  const cookie = `kourses_session=${c.value}`;
  const request: TestClient['request'] = (method, url, body, headers = {}) =>
    ctx.app.inject({ method, url, payload: body === undefined ? undefined : (body as never), headers: { cookie, ...headers } });
  return {
    cookie,
    me: res.json(),
    request,
    get: (url) => request('GET', url),
    post: (url, body) => request('POST', url, body ?? {}),
    put: (url, body) => request('PUT', url, body ?? {}),
    patch: (url, body) => request('PATCH', url, body ?? {}),
    del: (url) => request('DELETE', url),
    upload: () => {
      throw new Error('non utilisé');
    },
  };
}

function only<T extends VoiceAction['type']>(actions: VoiceAction[], type: T): Extract<VoiceAction, { type: T }> {
  const found = actions.filter((a) => a.type === type);
  expect(found, JSON.stringify(actions)).toHaveLength(1);
  return found[0] as Extract<VoiceAction, { type: T }>;
}

beforeAll(async () => {
  ctx = await createTestContext({ gemini });
  owner = await ctx.signupOwner();
  const hid = owner.me.household.id;
  lea = (await owner.post('/api/persons', { name: 'Léa', birthYear: 2015 })).json();
  paul = (await owner.post('/api/persons', { name: 'Paul' })).json();
  const lasagnes = await insertRecipe(hid, 'Lasagnes', '🍝');
  const gratin = await insertRecipe(hid, 'Gratin dauphinois', '🥔');
  lasagnesMealId = await insertMeal(hid, today, 'dinner', lasagnes);
  gratinMealId = await insertMeal(hid, tomorrow, 'lunch', gratin);
  [laitId] = await seedProducts(ctx.db, [
    { label: 'LAIT DEMI ECREME UHT 1L', rayon: 'cremerie', priceCents: 95, packQty: 1000, packUnit: 'ml' },
    { label: 'PAPIER TOILETTE 3 EPAISSEURS X12', rayon: 'hygiene_beaute', isFood: false, priceCents: 450, packQty: 12, packUnit: 'piece' },
    { label: 'OEUFS FRAIS PLEIN AIR X6', rayon: 'cremerie', priceCents: 210, packQty: 6, packUnit: 'piece', packCount: 6 },
  ]);
});

afterAll(async () => {
  await ctx?.close();
});

describe('POST /voice/interpret (Gemini simulé)', () => {
  it('transmet le contexte (personnes, calendrier, repas, page) et journalise la proposition', async () => {
    nextOutput = { transcript: 'ignoré pour un texte', reply: 'OK', actions: [{ type: 'answer', text: 'Ce soir : Lasagnes.' }] };
    const before = gemini.calls.length;
    const r = await interpret(owner, 'Qu’est-ce qu’on mange ce soir ?', { page: 'week', weekStart: monday });
    expect(r.source).toBe('gemini');
    expect(r.transcript).toBe('Qu’est-ce qu’on mange ce soir ?');
    expect(r.actions).toEqual([{ type: 'answer', text: 'Ce soir : Lasagnes.' }]);
    const call = gemini.calls[before].opts as GenerateJsonOptions<unknown>;
    expect(call.label).toBe('voice.interpret');
    const promptText = (call.parts as { text?: string }[]).map((p) => p.text ?? '').join('\n');
    expect(promptText).toContain(`Léa (id ${lea.id})`);
    expect(promptText).toContain(`${lasagnesMealId} | ${today} | dinner (soir) | Lasagnes | prévu`);
    expect(promptText).toContain(`= ${tomorrow} (demain)`);
    expect(promptText).toContain('planning de la semaine');
    expect(call.system).toContain('AAAA-MM-JJ');
    const log = await ctx.db.one<{ status: string; transcript: string }>('SELECT status, transcript FROM voice_logs WHERE id = $1', [r.voiceLogId]);
    expect(log).toEqual({ status: 'proposed', transcript: 'Qu’est-ce qu’on mange ce soir ?' });
  });

  it('normalise chaque type d’action et résout personnes, repas et produits', async () => {
    nextOutput = {
      transcript: '',
      reply: 'Compris.',
      actions: [
        { type: 'add_shopping_items', items: [{ label: 'lait', quantityText: '2 litres', packages: 2 }, { label: 'papier toilette' }, { label: 'œufs', quantityText: '6' }] },
        { type: 'report_missing', items: [{ label: 'beurre' }] },
        { type: 'set_absence', personIds: [], personNames: ['lea'], startDate: tomorrow, endDate: null, slots: ['dinner'] },
        { type: 'add_memory_fact', text: 'paul n’aime pas les champignons', personName: 'Paul', category: 'preference' },
        { type: 'add_pantry_items', items: [{ label: 'yaourts', expiryDate: addDays(today, 5), expiryKind: 'dlc' }, { label: 'poulet', location: 'congelateur' }] },
        { type: 'skip_meal', date: today, slot: 'dinner', skipAction: 'postpone', targetDate: tomorrow, targetSlot: 'lunch', reason: 'pas eu le temps' },
        { type: 'mark_cooked', mealId: gratinMealId },
        { type: 'swap_meal', date: tomorrow, slot: 'lunch', mode: 'faster' },
        { type: 'set_budget', weeklyBudgetEuros: 120.5 },
        { type: 'generate_week', weekStart: addDays(monday, 9), instructions: 'plus de légumes' },
        { type: 'feedback', date: today, slot: 'dinner', rating: 4, comment: 'les enfants ont adoré' },
        {
          type: 'add_recipe',
          draft: {
            title: 'gratin de mamie',
            servings: 4,
            ingredients: [
              { name: 'pommes de terre', quantity: 1, unit: 'kg' },
              { name: 'crème fraîche', quantity: 20, unit: 'cl' },
            ],
            steps: [{ text: 'Éplucher les pommes de terre.' }, { text: 'Cuire 1 h au four.' }],
          },
        },
      ],
    };
    const r = await interpret(owner, 'longue commande');
    expect(r.actions.map((a) => a.type)).toEqual([
      'add_shopping_items',
      'report_missing',
      'set_absence',
      'add_memory_fact',
      'add_pantry_items',
      'skip_meal',
      'mark_cooked',
      'swap_meal',
      'set_budget',
      'generate_week',
      'feedback',
      'add_recipe',
    ]);
    const shop = only(r.actions, 'add_shopping_items');
    expect(shop.items[0]).toMatchObject({ label: 'Lait', quantityText: '2 litres', packages: 2, productId: laitId });
    expect(shop.items[0].product?.label).toBe('LAIT DEMI ECREME UHT 1L');
    expect(shop.items[1].product?.label).toContain('PAPIER TOILETTE');
    expect(shop.items[2]).toMatchObject({ label: 'Œufs', packages: 1 });
    expect(shop.items[2].product?.label).toContain('OEUFS');
    expect(only(r.actions, 'report_missing').items[0]).toMatchObject({ label: 'Beurre', productId: null, product: null });
    expect(only(r.actions, 'set_absence')).toMatchObject({ personIds: [lea.id], personNames: ['Léa'], startDate: tomorrow, endDate: tomorrow, slots: ['dinner'] });
    expect(only(r.actions, 'add_memory_fact')).toMatchObject({ text: 'Paul n’aime pas les champignons', personId: paul.id, category: 'preference' });
    const pantry = only(r.actions, 'add_pantry_items');
    expect(pantry.items[0]).toMatchObject({ label: 'Yaourts', location: 'frigo', expiryDate: addDays(today, 5), expiryKind: 'dlc', addedVia: 'voice' });
    expect(pantry.items[1]).toMatchObject({ label: 'Poulet', location: 'congelateur', expiryDate: null });
    const skip = only(r.actions, 'skip_meal');
    expect(skip).toMatchObject({ mealId: lasagnesMealId, action: 'postpone', targetDate: tomorrow, targetSlot: 'lunch', reason: 'pas eu le temps' });
    expect(skip.meal).toMatchObject({ id: lasagnesMealId, title: 'Lasagnes', emoji: '🍝', status: 'planned' });
    expect(skip.targetMeal).toMatchObject({ id: gratinMealId, title: 'Gratin dauphinois' });
    expect(only(r.actions, 'mark_cooked')).toMatchObject({ mealId: gratinMealId, date: tomorrow, slot: 'lunch' });
    expect(only(r.actions, 'swap_meal')).toMatchObject({ mealId: gratinMealId, mode: 'faster' });
    expect(only(r.actions, 'set_budget').weeklyBudgetCents).toBe(12050);
    expect(only(r.actions, 'generate_week')).toMatchObject({ weekStart: addDays(monday, 7), instructions: 'plus de légumes' });
    expect(only(r.actions, 'feedback')).toMatchObject({ mealId: lasagnesMealId, rating: 4 });
    const recipe = only(r.actions, 'add_recipe');
    expect(recipe.draft.title).toBe('Gratin de mamie');
    expect(recipe.draft.ingredients).toHaveLength(2);
  });

  it('écarte les actions invalides sans faire échouer la commande', async () => {
    nextOutput = {
      transcript: '',
      reply: 'Compris.',
      actions: [
        { type: 'fly_to_moon' },
        { type: 'set_absence', personNames: ['Léa'], startDate: 'jeudi' },
        { type: 'add_shopping_items', items: [] },
        { type: 'skip_meal', slot: 'dinner' },
        { type: 'feedback', date: today, slot: 'dinner' },
        { type: 'set_budget' },
        { type: 'add_recipe', draft: { title: '' } },
        'texte',
        { type: 'add_shopping_items', items: [{ label: 'pain' }] },
      ],
    };
    const r = await interpret(owner, 'commande');
    expect(r.actions.map((a) => a.type)).toEqual(['add_shopping_items']);
    const log = await ctx.db.one<{ interpretation: { dropped: number } }>('SELECT interpretation FROM voice_logs WHERE id = $1', [r.voiceLogId]);
    expect(log.interpretation.dropped).toBe(8);
  });

  it('ignore les personnes et repas inconnus ou d’un autre foyer', async () => {
    const other = await otherHousehold('Voisins');
    const otherPerson: PersonDto = (await other.post('/api/persons', { name: 'Zoé' })).json();
    const otherMeal = await insertMeal(other.me.household.id, today, 'lunch', null);
    nextOutput = {
      transcript: '',
      reply: 'Compris.',
      actions: [
        { type: 'set_absence', personIds: [otherPerson.id], personNames: ['Zoé'], startDate: today, endDate: today, slots: ['lunch'] },
        { type: 'set_absence', personIds: [otherPerson.id, paul.id], personNames: [], startDate: today, endDate: today, slots: ['lunch'] },
        { type: 'mark_cooked', mealId: otherMeal, date: today, slot: 'lunch' },
      ],
    };
    const r = await interpret(owner, 'commande');
    expect(r.actions).toHaveLength(2);
    expect(r.actions[0]).toMatchObject({ type: 'set_absence', personIds: [paul.id], personNames: ['Paul'] });
    expect(r.actions[1]).toMatchObject({ type: 'mark_cooked', mealId: null, meal: null });
    expect(r.reply).toContain('Zoé');
    // L'autre foyer ne voit pas nos repas : sa propre interprétation ne résout que les siens.
    nextOutput = { transcript: '', reply: '', actions: [{ type: 'mark_cooked', date: today, slot: 'dinner', mealId: lasagnesMealId }] };
    const r2 = await interpret(other, 'commande');
    expect(r2.actions[0]).toMatchObject({ type: 'mark_cooked', mealId: null });
  });

  it('accepte un enregistrement audio (multipart) avec un contexte JSON', async () => {
    nextOutput = { transcript: 'Il manque du lait.', reply: 'J’ajoute le lait.', actions: [{ type: 'report_missing', items: [{ label: 'lait' }] }] };
    const before = gemini.calls.length;
    const wav = Buffer.alloc(3200, 1);
    const res = await owner.upload('/api/voice/interpret', {
      fields: { context: JSON.stringify({ page: 'shopping', today, mealId: lasagnesMealId }) },
      files: [{ field: 'audio', filename: 'commande.wav', mime: 'audio/wav', data: wav }],
    });
    expect(res.statusCode, res.body).toBe(200);
    const r: VoiceInterpretation = res.json();
    expect(r.transcript).toBe('Il manque du lait.');
    const missing = only(r.actions, 'report_missing');
    expect(missing).toMatchObject({ mealId: lasagnesMealId });
    expect(missing.items[0].productId).toBe(laitId);
    const call = gemini.calls[before].opts as GenerateJsonOptions<unknown>;
    const parts = call.parts as { text?: string; inlineData?: { mimeType: string; data: string } }[];
    expect(parts.some((p) => p.inlineData?.mimeType === 'audio/wav' && p.inlineData.data === wav.toString('base64'))).toBe(true);
    expect(parts.map((p) => p.text ?? '').join('\n')).toContain('Repas en cours');
  });

  it('rejette un multipart sans audio ni texte et un contexte illisible', async () => {
    const res = await owner.upload('/api/voice/interpret', { fields: { context: '{}' } });
    expect(res.statusCode).toBe(400);
    const bad = await owner.upload('/api/voice/interpret', { fields: { context: '{pas du json', text: 'ajoute du lait' } });
    expect(bad.statusCode).toBe(400);
    const empty = await owner.post('/api/voice/interpret', { text: '   ' });
    expect(empty.statusCode).toBe(400);
  });

  it('se replie sur l’analyse simplifiée si Gemini échoue sur un texte', async () => {
    const failing = new FakeGemini({});
    const failCtx = await createTestContext({ gemini: failing });
    try {
      const c = await failCtx.signupOwner();
      const res = await c.post('/api/voice/interpret', { text: 'ajoute du lait et des œufs', context: { today } });
      expect(res.statusCode, res.body).toBe(200);
      const r: VoiceInterpretation = res.json();
      expect(r.source).toBe('fallback');
      expect(r.reply).toContain('Assistant IA indisponible');
      expect(only(r.actions, 'add_shopping_items').items.map((i) => i.label)).toEqual(['Lait', 'Œufs']);
    } finally {
      await failCtx.close();
    }
  });
});

describe('Sans Gemini configuré', () => {
  let plain: TestContext;
  let c: TestClient;
  let lea2: PersonDto;
  beforeAll(async () => {
    plain = await createTestContext();
    c = await plain.signupOwner();
    lea2 = (await c.post('/api/persons', { name: 'Léa' })).json();
    await c.post('/api/persons', { name: 'Paul' });
  });
  afterAll(async () => {
    await plain?.close();
  });

  it('texte : règles françaises (manque, ajout, absence)', async () => {
    const res = await c.post('/api/voice/interpret', { text: 'il manque du beurre et ajoute du papier toilette, et Léa n’est pas là jeudi soir', context: { today } });
    expect(res.statusCode, res.body).toBe(200);
    const r: VoiceInterpretation = res.json();
    expect(r.source).toBe('fallback');
    expect(r.today).toBe(today);
    expect(r.actions.map((a) => a.type)).toEqual(['report_missing', 'add_shopping_items', 'set_absence']);
    const absence = only(r.actions, 'set_absence');
    expect(absence.personIds).toEqual([lea2.id]);
    expect(absence.slots).toEqual(['dinner']);
    // Prochain jeudi (aujourd'hui compris)
    const wd = ((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1;
    expect(absence.startDate).toBe(addDays(today, (4 - wd + 7) % 7));
  });

  it('audio : 503 gemini_unavailable (journalisé en échec)', async () => {
    const res = await c.upload('/api/voice/interpret', { files: [{ field: 'audio', filename: 'a.wav', mime: 'audio/wav', data: Buffer.alloc(2000, 1) }] });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('gemini_unavailable');
    const n = await plain.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM voice_logs WHERE household_id = $1 AND status = 'failed'`, [c.me.household.id]);
    expect(n.n).toBe(1);
  });

  it('phrase incomprise : réponse d’aide', async () => {
    const r: VoiceInterpretation = (await c.post('/api/voice/interpret', { text: 'blablabla', context: { today } })).json();
    expect(r.actions).toEqual([{ type: 'answer', text: r.reply }]);
  });

  // Dernier test de ce contexte : il épuise le quota de la route.
  it('un seul fichier par requête, 20 requêtes par minute au plus', async () => {
    const wav = Buffer.alloc(2000, 1);
    const two = await c.upload('/api/voice/interpret', {
      files: [
        { field: 'audio', filename: 'a.wav', mime: 'audio/wav', data: wav },
        { field: 'audio', filename: 'b.wav', mime: 'audio/wav', data: wav },
      ],
    });
    expect(two.statusCode, two.body).toBe(400);
    expect(two.json().error.message).toMatch(/Un seul fichier/);
    const codes: number[] = [];
    for (let i = 0; i < 25; i++) {
      codes.push((await c.post('/api/voice/interpret', { text: 'blablabla', context: { today } })).statusCode);
    }
    expect(codes.filter((s) => s === 200).length).toBeLessThanOrEqual(20);
    expect(codes.at(-1)).toBe(429);
    const limited = await c.post('/api/voice/interpret', { text: 'blablabla', context: { today } });
    expect(limited.json().error.code).toBe('rate_limited');
  });
});

describe('POST /voice/confirm', () => {
  it('enregistre la décision, les actions exécutées et un événement voice_command', async () => {
    nextOutput = { transcript: '', reply: 'OK', actions: [{ type: 'add_shopping_items', items: [{ label: 'pain' }] }] };
    const r = await interpret(owner, 'ajoute du pain');
    const res = await owner.post('/api/voice/confirm', { voiceLogId: r.voiceLogId, status: 'confirmed', actions: r.actions });
    expect(res.statusCode, res.body).toBe(204);
    const log = await ctx.db.one<{ status: string; interpretation: { executedActions: VoiceAction[]; decidedBy: string } }>(
      'SELECT status, interpretation FROM voice_logs WHERE id = $1',
      [r.voiceLogId],
    );
    expect(log.status).toBe('confirmed');
    expect(log.interpretation.executedActions[0].type).toBe('add_shopping_items');
    expect(log.interpretation.decidedBy).toBe(owner.me.user.id);
    const ev = await ctx.db.one<{ payload: Record<string, unknown> }>(
      `SELECT payload FROM events WHERE household_id = $1 AND type = 'voice_command' ORDER BY id DESC LIMIT 1`,
      [owner.me.household.id],
    );
    expect(ev.payload).toMatchObject({ voiceLogId: r.voiceLogId, status: 'confirmed', transcript: 'ajoute du pain', actionTypes: ['add_shopping_items'], actionCount: 1 });
    // Une seconde décision est refusée.
    const again = await owner.post('/api/voice/confirm', { voiceLogId: r.voiceLogId, status: 'rejected' });
    expect(again.statusCode).toBe(409);
  });

  it('rejet : aucune action exécutée enregistrée', async () => {
    nextOutput = { transcript: '', reply: 'OK', actions: [{ type: 'set_budget', weeklyBudgetEuros: 80 }] };
    const r = await interpret(owner, 'budget 80');
    expect((await owner.post('/api/voice/confirm', { voiceLogId: r.voiceLogId, status: 'rejected', actions: r.actions })).statusCode).toBe(204);
    const log = await ctx.db.one<{ status: string; interpretation: { executedActions: unknown[] } }>('SELECT status, interpretation FROM voice_logs WHERE id = $1', [r.voiceLogId]);
    expect(log).toMatchObject({ status: 'rejected', interpretation: { executedActions: [] } });
  });

  it('isolation et validation : 404 pour un autre foyer, 400 pour un corps invalide', async () => {
    nextOutput = { transcript: '', reply: 'OK', actions: [] };
    const r = await interpret(owner, 'rien');
    const stranger = await otherHousehold('Autres');
    expect((await stranger.post('/api/voice/confirm', { voiceLogId: r.voiceLogId, status: 'confirmed' })).statusCode).toBe(404);
    expect((await owner.post('/api/voice/confirm', { voiceLogId: 'pas-un-uuid', status: 'confirmed' })).statusCode).toBe(400);
    expect((await owner.post('/api/voice/confirm', { voiceLogId: r.voiceLogId, status: 'peut-être' })).statusCode).toBe(400);
    expect((await ctx.anon.post('/api/voice/confirm', { voiceLogId: r.voiceLogId, status: 'confirmed' })).statusCode).toBe(401);
  });
});
