import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PantryItemDto, PantryParseResponse, PantryStats } from '@shared/api-types';
import { createTestContext, seedProducts, type TestClient, type TestContext } from '../../test/helpers';
import { FakeGemini, setGemini, createUnconfiguredGemini, type GenerateJsonOptions } from '../../services/gemini';
import { addDays, todayParis } from '../../lib/dates';
import { geminiUnavailable } from '../../lib/errors';
import { newInviteCode } from '../household/service';
import { availablePantryKeys, createPantryItems } from './service';

let ctx: TestContext;
let owner: TestClient;
let member: TestClient;
let other: Awaited<ReturnType<typeof createOtherHousehold>>;
let gemini: FakeGemini;
let yaourtId: number;

const TODAY = todayParis();
const day = (n: number) => addDays(TODAY, n);

/** Second foyer indépendant (création directe en base, l'inscription exige une invitation). */
async function createOtherHousehold(c: TestContext) {
  const h = await c.db.one<{ id: string }>('INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id', ['Les Voisins', newInviteCode()]);
  const u = await c.db.one<{ id: string }>(
    `INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, 'voisin-pantry@test.local', 'Zoé', 'x', 'owner') RETURNING id`,
    [h.id],
  );
  const cookie = `kourses_session=${c.app.jwt.sign({ sub: u.id, hid: h.id, role: 'owner', tv: 0 })}`;
  const inject = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => c.app.inject({ method, url, payload: payload as any, headers: { cookie } });
  return {
    householdId: h.id,
    get: (url: string) => inject('GET', url),
    post: (url: string, body: unknown) => inject('POST', url, body),
    patch: (url: string, body: unknown) => inject('PATCH', url, body),
    del: (url: string) => inject('DELETE', url),
  };
}

beforeAll(async () => {
  gemini = new FakeGemini();
  ctx = await createTestContext({ gemini });
  owner = await ctx.signupOwner();
  member = await ctx.signupMember(owner);
  other = await createOtherHousehold(ctx);
  [yaourtId] = await seedProducts(ctx.db, [
    { label: 'YAOURT NATURE X8 1KG', rayon: 'cremerie', priceCents: 189, packQty: 8, packUnit: 'piece' },
    { label: 'SPAGHETTI 500G', rayon: 'epicerie_salee', priceCents: 99, packQty: 500, packUnit: 'g' },
  ]);
});
afterAll(async () => {
  setGemini(createUnconfiguredGemini('m', 'i'));
  await ctx.close();
});

async function add(client: TestClient, body: Record<string, unknown>): Promise<PantryItemDto> {
  const res = await client.post('/api/pantry', body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

describe('pantry — création', () => {
  it('liste vide au départ', async () => {
    const res = await owner.get('/api/pantry');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });

  it('crée un article complet (clé d’ingrédient, quantité de base, jours restants)', async () => {
    const item = await add(owner, { label: '  Steak   haché ', quantity: 0.5, unit: 'kg', location: 'frigo', expiryDate: day(2), expiryKind: 'dlc' });
    expect(item).toMatchObject({
      label: 'Steak haché',
      ingredientKey: 'steak hache',
      quantity: 0.5,
      unit: 'kg',
      quantityBase: 500,
      baseUnit: 'g',
      location: 'frigo',
      expiryDate: day(2),
      expiryKind: 'dlc',
      daysLeft: 2,
      addedVia: 'manual',
      status: 'available',
      consumedAt: null,
    });
    expect(item.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('valeurs par défaut : emplacement deviné, DDM au placard, pas de type sans date', async () => {
    const pates = await add(owner, { label: 'Spaghetti', expiryDate: day(200) });
    expect(pates).toMatchObject({ location: 'placard', expiryKind: 'ddm', quantity: null, unit: null, quantityBase: null });
    const glace = await add(owner, { label: 'Glace vanille' });
    expect(glace).toMatchObject({ location: 'congelateur', expiryDate: null, expiryKind: null, daysLeft: null });
    const lait = await add(owner, { label: 'Lait', quantity: 2 });
    expect(lait).toMatchObject({ location: 'frigo', unit: 'piece', quantityBase: 2, baseUnit: 'piece' });
  });

  it('rapproche un produit du catalogue quand c’est sûr, sinon aucun', async () => {
    const y = await add(owner, { label: 'Yaourt nature', expiryDate: day(5) });
    expect(y.product?.id).toBe(yaourtId);
    expect(y.product?.label).toBe('YAOURT NATURE X8 1KG');
    const none = await add(owner, { label: 'Reste de blanquette', expiryDate: day(1) });
    expect(none.product).toBeNull();
    const forced = await add(owner, { label: 'Yaourt nature', productId: null });
    expect(forced.product).toBeNull();
    const chosen = await add(owner, { label: 'Pâtes', productId: yaourtId + 1 });
    expect(chosen.product?.label).toBe('SPAGHETTI 500G');
  });

  it('validation stricte', async () => {
    const bad = [
      {},
      { label: '   ' },
      { label: 'x'.repeat(121) },
      { label: 'Lait', quantity: -1 },
      { label: 'Lait', quantity: 'deux' },
      { label: 'Lait', unit: 'bidon' },
      { label: 'Lait', location: 'cave' },
      { label: 'Lait', expiryDate: '2027-02-30' },
      { label: 'Lait', expiryDate: '05/01/2027' },
      { label: 'Lait', expiryDate: '1990-01-01' },
      { label: 'Lait', expiryKind: 'dluo' },
      { label: 'Lait', status: 'used' },
      { label: 'Lait', inconnu: true },
    ];
    for (const body of bad) {
      const res = await owner.post('/api/pantry', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error.code).toBe('validation');
    }
  });

  it('produit d’un autre foyer : 404', async () => {
    const custom = await ctx.db.one<{ id: number }>(
      `INSERT INTO products (ean, label, rayon, is_food, household_id, pack_source) VALUES ('2999999999999', 'Confiture de mamie', 'epicerie_sucree', true, $1, 'manual') RETURNING id`,
      [other.householdId],
    );
    const res = await owner.post('/api/pantry', { label: 'Confiture', productId: Number(custom.id) });
    expect(res.statusCode).toBe(404);
  });
});

describe('pantry — ajout groupé', () => {
  it('ajoute plusieurs articles en une fois et journalise pantry_added', async () => {
    const before = await ctx.db.one<{ n: number }>(`SELECT count(*)::int AS n FROM events WHERE household_id = $1 AND type = 'pantry_added'`, [owner.me.household.id]);
    const res = await member.post('/api/pantry/bulk', {
      items: [
        { label: 'Yaourts', expiryDate: day(-1), addedVia: 'voice', dateText: 'hier' },
        { label: 'Poulet', expiryDate: day(0), addedVia: 'voice', location: 'frigo' },
        { label: 'Jambon', expiryDate: day(3), addedVia: 'voice' },
        { label: 'Crème fraîche', expiryDate: day(4), addedVia: 'voice' },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    const items: PantryItemDto[] = res.json();
    expect(items.map((i) => [i.label, i.daysLeft, i.addedVia])).toEqual([
      ['Yaourts', -1, 'voice'],
      ['Poulet', 0, 'voice'],
      ['Jambon', 3, 'voice'],
      ['Crème fraîche', 4, 'voice'],
    ]);
    const events = await ctx.db.many<{ payload: { count: number; via: string[]; items: { label: string }[] }; user_id: string }>(
      `SELECT payload, user_id FROM events WHERE household_id = $1 AND type = 'pantry_added' ORDER BY id DESC`,
      [owner.me.household.id],
    );
    expect(events.length).toBe(before.n + 1);
    expect(events[0].payload).toMatchObject({ count: 4, via: ['voice'] });
    expect(events[0].payload.items.map((i) => i.label)).toEqual(['Yaourts', 'Poulet', 'Jambon', 'Crème fraîche']);
    expect(events[0].user_id).toBe(member.me.user.id);
  });

  it('tout ou rien : une ligne invalide refuse l’envoi', async () => {
    const count = async () => (await owner.get('/api/pantry?status=all')).json().length;
    const n = await count();
    const res = await owner.post('/api/pantry/bulk', { items: [{ label: 'Beurre' }, { label: '' }] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain('items.1.label');
    expect(await count()).toBe(n);
    expect((await owner.post('/api/pantry/bulk', { items: [] })).statusCode).toBe(400);
    expect((await owner.post('/api/pantry/bulk', { items: Array.from({ length: 101 }, () => ({ label: 'Œuf' })) })).statusCode).toBe(400);
  });
});

describe('pantry — lecture', () => {
  it('tri par date limite croissante, sans date à la fin', async () => {
    const items: PantryItemDto[] = (await owner.get('/api/pantry')).json();
    const dates = items.map((i) => i.expiryDate);
    const dated = dates.filter((d): d is string => d !== null);
    expect(dated).toEqual([...dated].sort());
    const firstNull = dates.indexOf(null);
    expect(firstNull).toBeGreaterThan(0);
    expect(dates.slice(firstNull).every((d) => d === null)).toBe(true);
    expect(items[0]).toMatchObject({ label: 'Yaourts', daysLeft: -1 });
  });

  it('filtre par emplacement et statut', async () => {
    const freezer: PantryItemDto[] = (await owner.get('/api/pantry?location=congelateur')).json();
    expect(freezer.map((i) => i.label)).toEqual(['Glace vanille']);
    expect((await owner.get('/api/pantry?status=used')).json()).toEqual([]);
    expect((await owner.get('/api/pantry?status=perime')).statusCode).toBe(400);
    expect((await owner.get('/api/pantry?location=cave')).statusCode).toBe(400);
  });

  it('expiring : dépassés et à venir dans N jours, disponibles seulement', async () => {
    const res = await owner.get('/api/pantry/expiring');
    expect(res.statusCode).toBe(200);
    const labels = (res.json() as PantryItemDto[]).map((i) => [i.label, i.daysLeft]);
    expect(labels).toEqual([
      ['Yaourts', -1],
      ['Poulet', 0],
      ['Reste de blanquette', 1],
      ['Steak haché', 2],
      ['Jambon', 3],
    ]);
    const wider: PantryItemDto[] = (await owner.get('/api/pantry/expiring?days=5')).json();
    expect(wider.map((i) => i.label)).toEqual(expect.arrayContaining(['Crème fraîche', 'Yaourt nature']));
    const zero: PantryItemDto[] = (await owner.get('/api/pantry/expiring?days=0')).json();
    expect(zero.map((i) => i.label)).toEqual(['Yaourts', 'Poulet']);
    expect((await owner.get('/api/pantry/expiring?days=-1')).statusCode).toBe(400);
    expect((await owner.get('/api/pantry/expiring?days=99')).statusCode).toBe(400);
  });
});

describe('pantry — modification', () => {
  let item: PantryItemDto;

  beforeAll(async () => {
    item = await add(owner, { label: 'Crème liquide', quantity: 20, unit: 'cl', expiryDate: day(6) });
  });

  it('modifie quantité, unité, emplacement, date et type', async () => {
    const res = await member.patch(`/api/pantry/${item.id}`, { quantity: 1, unit: 'l', location: 'placard', expiryDate: day(30), expiryKind: 'ddm' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ quantity: 1, unit: 'l', quantityBase: 1000, baseUnit: 'ml', location: 'placard', expiryDate: day(30), expiryKind: 'ddm', daysLeft: 30 });
  });

  it('libellé : nouvelle clé ; date retirée : type retiré ; quantité retirée : unité retirée', async () => {
    const res = await owner.patch(`/api/pantry/${item.id}`, { label: 'Crème fraîche épaisse', expiryDate: null, quantity: null });
    expect(res.json()).toMatchObject({ label: 'Crème fraîche épaisse', ingredientKey: 'creme fraiche epaisse', expiryDate: null, expiryKind: null, daysLeft: null, quantity: null, unit: null, quantityBase: null });
  });

  it('corps vide : rien ne change ; clé inconnue ou id invalide : 400', async () => {
    const res = await owner.patch(`/api/pantry/${item.id}`, {});
    expect(res.statusCode).toBe(200);
    expect(res.json().label).toBe('Crème fraîche épaisse');
    expect((await owner.patch(`/api/pantry/${item.id}`, { couleur: 'bleu' })).statusCode).toBe(400);
    expect((await owner.patch('/api/pantry/pas-un-uuid', { label: 'x' })).statusCode).toBe(400);
    expect((await owner.patch('/api/pantry/00000000-0000-4000-8000-000000000000', { label: 'x' })).statusCode).toBe(404);
  });

  it('utilisé : date de consommation, événement pantry_used, sort de la liste disponible', async () => {
    const res = await owner.patch(`/api/pantry/${item.id}`, { status: 'used' });
    expect(res.statusCode).toBe(200);
    const used: PantryItemDto = res.json();
    expect(used.status).toBe('used');
    expect(used.consumedAt).toBeTruthy();
    const ev = await ctx.db.many<{ payload: Record<string, unknown> }>(`SELECT payload FROM events WHERE household_id = $1 AND type = 'pantry_used'`, [owner.me.household.id]);
    expect(ev).toHaveLength(1);
    expect(ev[0].payload).toMatchObject({ pantryItemId: item.id, label: 'Crème fraîche épaisse' });
    const available: PantryItemDto[] = (await owner.get('/api/pantry')).json();
    expect(available.some((i) => i.id === item.id)).toBe(false);
    const history: PantryItemDto[] = (await owner.get('/api/pantry?status=used')).json();
    expect(history.map((i) => i.id)).toEqual([item.id]);
  });

  it('annuler (retour à disponible) : date effacée, événement retiré', async () => {
    const res = await owner.patch(`/api/pantry/${item.id}`, { status: 'available' });
    expect(res.json()).toMatchObject({ status: 'available', consumedAt: null });
    const ev = await ctx.db.many(`SELECT 1 FROM events WHERE household_id = $1 AND type = 'pantry_used'`, [owner.me.household.id]);
    expect(ev).toHaveLength(0);
  });

  it('jeté : événement pantry_thrown', async () => {
    const res = await owner.patch(`/api/pantry/${item.id}`, { status: 'thrown' });
    expect(res.json()).toMatchObject({ status: 'thrown' });
    const ev = await ctx.db.many<{ payload: { pantryItemId: string } }>(`SELECT payload FROM events WHERE household_id = $1 AND type = 'pantry_thrown'`, [owner.me.household.id]);
    expect(ev.map((e) => e.payload.pantryItemId)).toEqual([item.id]);
  });

  it('associer / retirer un produit', async () => {
    const withProduct = await owner.patch(`/api/pantry/${item.id}`, { productId: yaourtId });
    expect(withProduct.json().product.id).toBe(yaourtId);
    const without = await owner.patch(`/api/pantry/${item.id}`, { productId: null });
    expect(without.json().product).toBeNull();
    expect((await owner.patch(`/api/pantry/${item.id}`, { productId: 999999 })).statusCode).toBe(404);
  });
});

describe('pantry — statistiques', () => {
  it('bilan du mois : ajoutés, utilisés, jetés, état du placard', async () => {
    const used = await add(owner, { label: 'Carottes', expiryDate: day(2) });
    await owner.patch(`/api/pantry/${used.id}`, { status: 'used' });
    const res = await owner.get('/api/pantry/stats');
    expect(res.statusCode).toBe(200);
    const s: PantryStats = res.json();
    expect(s.from).toBe(`${TODAY.slice(0, 7)}-01`);
    expect(s.to).toBe(TODAY);
    expect(s.used).toBe(1);
    expect(s.thrown).toBe(1);
    const all: PantryItemDto[] = (await owner.get('/api/pantry?status=all')).json();
    expect(s.added).toBe(all.length);
    const available = all.filter((i) => i.status === 'available');
    expect(s.available).toBe(available.length);
    expect(s.expired).toBe(available.filter((i) => (i.daysLeft ?? 0) < 0).length);
    expect(s.expiringSoon).toBe(available.filter((i) => i.daysLeft != null && i.daysLeft >= 0 && i.daysLeft <= 3).length);
    expect(s.byLocation.frigo + s.byLocation.congelateur + s.byLocation.placard).toBe(s.available);
    expect((await owner.get('/api/pantry/stats?from=2027-02-01&to=2027-01-01')).statusCode).toBe(400);
  });
});

describe('pantry — suppression et isolation', () => {
  it('un autre foyer ne voit ni ne modifie rien (404)', async () => {
    const item = await add(owner, { label: 'Tomates', expiryDate: day(4) });
    expect((await other.get('/api/pantry')).json()).toEqual([]);
    expect((await other.get('/api/pantry/expiring?days=60')).json()).toEqual([]);
    expect((await other.get('/api/pantry/stats')).json()).toMatchObject({ added: 0, available: 0 });
    expect((await other.patch(`/api/pantry/${item.id}`, { status: 'thrown' })).statusCode).toBe(404);
    expect((await other.del(`/api/pantry/${item.id}`)).statusCode).toBe(404);
    const still: PantryItemDto[] = (await owner.get('/api/pantry')).json();
    expect(still.find((i) => i.id === item.id)?.status).toBe('available');
  });

  it('supprime un article (204), puis 404', async () => {
    const item = await add(owner, { label: 'Erreur de saisie' });
    expect((await member.del(`/api/pantry/${item.id}`)).statusCode).toBe(204);
    expect((await member.del(`/api/pantry/${item.id}`)).statusCode).toBe(404);
  });

  it('exige une session', async () => {
    expect((await ctx.anon.get('/api/pantry')).statusCode).toBe(401);
    expect((await ctx.anon.post('/api/pantry/parse', { text: 'lait demain' })).statusCode).toBe(401);
  });
});

describe('pantry — saisie rapide (POST /pantry/parse)', () => {
  const geminiItems = () => ({
    transcript: 'Les yaourts périment le 5, le poulet à consommer avant mardi, le jambon jeudi',
    items: [
      { label: 'Yaourts', quantity: null, unit: null, location: 'frigo', expiryDate: '2000-01-01', dateText: 'le 5', expiryKind: 'dlc' },
      { label: 'Poulet', quantity: 1, unit: 'piece', location: 'frigo', expiryDate: day(1), dateText: 'avant mardi', expiryKind: 'dlc' },
      { label: 'Jambon', quantity: 4, unit: 'tranche', location: 'frigo', expiryDate: day(3), dateText: 'mi-semaine prochaine environ', expiryKind: null },
    ],
  });

  it('texte : Gemini avec la date du jour et 14 jours datés', async () => {
    let seen: GenerateJsonOptions<unknown> | null = null;
    gemini.on('pantry.parse', (opts) => {
      seen = opts;
      return geminiItems();
    });
    const res = await owner.post('/api/pantry/parse', { text: 'Les yaourts périment le 5, le poulet à consommer avant mardi, le jambon jeudi' });
    expect(res.statusCode, res.body).toBe(200);
    const body: PantryParseResponse = res.json();
    expect(body.source).toBe('gemini');
    expect(body.transcript).toBe('Les yaourts périment le 5, le poulet à consommer avant mardi, le jambon jeudi');
    expect(body.items).toHaveLength(3);
    // « le 5 » est résolu par l'application (la date erronée de Gemini est ignorée).
    expect(body.items[0].expiryDate).not.toBe('2000-01-01');
    expect(Number(body.items[0].expiryDate!.slice(8, 10))).toBe(5);
    expect(body.items[1]).toMatchObject({ label: 'Poulet', quantity: 1, unit: 'piece' });
    // Expression non comprise : date de Gemini gardée, type par défaut.
    expect(body.items[2]).toMatchObject({ label: 'Jambon', expiryDate: day(3), expiryKind: 'dlc', unit: 'tranche' });
    const prompt = String((seen as unknown as GenerateJsonOptions<unknown>).parts);
    expect(prompt).toContain(`(${TODAY})`);
    expect(prompt).toContain(`= ${day(14)}`);
    expect(prompt).not.toContain(`= ${day(15)}`);
  });

  it('audio (multipart) : transcription de Gemini, part audio/wav, origine voix', async () => {
    let parts: unknown = null;
    gemini.on('pantry.parse', (opts) => {
      parts = opts.parts;
      return geminiItems();
    });
    const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40, 1)]);
    const res = await owner.upload('/api/pantry/parse', { files: [{ field: 'audio', filename: 'dictee.wav', mime: 'audio/wav', data: wav }] });
    expect(res.statusCode, res.body).toBe(200);
    const body: PantryParseResponse = res.json();
    expect(body.transcript).toBe(geminiItems().transcript);
    expect(body.items.every((i) => i.addedVia === 'voice')).toBe(true);
    const list = parts as { text?: string; inlineData?: { mimeType: string; data: string } }[];
    expect(list[0].text).toContain(TODAY);
    expect(list[1].inlineData?.mimeType).toBe('audio/wav');
    expect(Buffer.from(list[1].inlineData!.data, 'base64').equals(wav)).toBe(true);
  });

  it('Gemini en échec sur du texte : repli à règles avec avertissement', async () => {
    gemini.on('pantry.parse', () => {
      throw geminiUnavailable('Gemini indisponible.');
    });
    const res = await owner.post('/api/pantry/parse', { text: 'les yaourts demain, le jambon dans 3 jours' });
    expect(res.statusCode).toBe(200);
    const body: PantryParseResponse = res.json();
    expect(body.source).toBe('rules');
    expect(body.notice).toMatch(/analyse simplifiée/);
    expect(body.items.map((i) => [i.label, i.expiryDate])).toEqual([
      ['Yaourts', day(1)],
      ['Jambon', day(3)],
    ]);
  });

  it('sans Gemini : texte analysé par les règles, audio refusé (503)', async () => {
    setGemini(createUnconfiguredGemini('m', 'i'));
    try {
      const text = await owner.post('/api/pantry/parse', { text: 'Les yaourts périment demain, le poulet après-demain' });
      expect(text.statusCode).toBe(200);
      expect(text.json()).toMatchObject({ source: 'rules', items: [{ label: 'Yaourts', expiryDate: day(1) }, { label: 'Poulet', expiryDate: day(2) }] });
      const audio = await owner.upload('/api/pantry/parse', { files: [{ field: 'audio', filename: 'd.wav', mime: 'audio/wav', data: Buffer.alloc(64, 1) }] });
      expect(audio.statusCode).toBe(503);
      expect(audio.json().error.code).toBe('gemini_unavailable');
      expect(audio.json().error.message).toMatch(/clavier/);
    } finally {
      setGemini(gemini);
    }
  });

  it('entrées invalides : 400', async () => {
    expect((await owner.post('/api/pantry/parse', {})).statusCode).toBe(400);
    expect((await owner.post('/api/pantry/parse', { text: '   ' })).statusCode).toBe(400);
    expect((await owner.post('/api/pantry/parse', { text: 'x'.repeat(4001) })).statusCode).toBe(400);
    expect((await owner.post('/api/pantry/parse', { text: 42 })).statusCode).toBe(400);
    expect((await owner.upload('/api/pantry/parse', { fields: { autre: 'x' } })).statusCode).toBe(400);
  });

  it('le résultat se renvoie tel quel à /pantry/bulk', async () => {
    gemini.on('pantry.parse', () => geminiItems());
    const parsed: PantryParseResponse = (await owner.post('/api/pantry/parse', { text: 'dictée' })).json();
    const res = await owner.post('/api/pantry/bulk', { items: parsed.items });
    expect(res.statusCode, res.body).toBe(200);
    expect((res.json() as PantryItemDto[]).map((i) => i.label)).toEqual(['Yaourts', 'Poulet', 'Jambon']);
  });
});

describe('pantry — services réutilisables', () => {
  it('createPantryItems dans une transaction (repas annulé) et availablePantryKeys', async () => {
    const hid = owner.me.household.id;
    const items = await ctx.db.tx((tx) =>
      createPantryItems(tx, hid, null, [{ label: 'Crème fraîche', quantity: 20, unit: 'cl', productId: null }], { defaultVia: 'skipped_meal' }),
    );
    expect(items[0]).toMatchObject({ label: 'Crème fraîche', addedVia: 'skipped_meal', quantityBase: 200, baseUnit: 'ml', ingredientKey: 'creme fraiche' });
    const keys = await availablePantryKeys(ctx.db, hid);
    expect(keys.get('creme fraiche')?.some((i) => i.id === items[0].id)).toBe(true);
    expect([...keys.values()].flat().every((i) => i.status === 'available')).toBe(true);
  });
});
