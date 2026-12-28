import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import type { PersonDto } from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { computePersonNeeds } from '../../domain/needs';
import { todayParis } from '../../lib/dates';
import { newInviteCode } from '../household/service';

let ctx: TestContext;
let owner: TestClient;
let member: TestClient;
let other: Awaited<ReturnType<typeof createOtherHousehold>>;

const YEAR = Number(todayParis().slice(0, 4));

/** Second foyer indépendant (l'inscription publique exige une invitation : création directe en base). */
async function createOtherHousehold(c: TestContext) {
  const h = await c.db.one<{ id: string }>('INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id', ['Les Voisins', newInviteCode()]);
  const u = await c.db.one<{ id: string }>(
    `INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, 'voisin@test.local', 'Zoé', 'x', 'owner') RETURNING id`,
    [h.id],
  );
  const cookie = `kourses_session=${c.app.jwt.sign({ sub: u.id, hid: h.id, role: 'owner', tv: 0 })}`;
  const inject = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    c.app.inject({ method, url, payload: payload as any, headers: { cookie } });
  return {
    householdId: h.id,
    get: (url: string) => inject('GET', url),
    post: (url: string, body: unknown) => inject('POST', url, body),
    patch: (url: string, body: unknown) => inject('PATCH', url, body),
    del: (url: string) => inject('DELETE', url),
  };
}

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  member = await ctx.signupMember(owner);
  other = await createOtherHousehold(ctx);
});
afterAll(async () => {
  await ctx.close();
});

function expectValidation(res: LightMyRequestResponse, field: string) {
  expect(res.statusCode).toBe(400);
  const body = res.json();
  expect(body.error.code).toBe('validation');
  expect(body.error.message).toContain(field);
}

describe('persons — CRUD', () => {
  it('liste vide au départ', async () => {
    const res = await owner.get('/api/persons');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });

  it('crée une personne avec le seul prénom (valeurs par défaut)', async () => {
    const res = await owner.post('/api/persons', { name: '  Camille  ' });
    expect(res.statusCode).toBe(200);
    const p = res.json<PersonDto>();
    expect(p).toMatchObject({
      name: 'Camille',
      avatar: null,
      color: null,
      birthYear: null,
      sex: null,
      weightKg: null,
      heightCm: null,
      activityLevel: 'moderate',
      sportNotes: null,
      goal: 'maintain',
      allergens: [],
      diets: [],
      dislikes: [],
      likes: [],
      notes: null,
      isActive: true,
      sortOrder: 0,
      age: null,
      kcalPerDay: 2200,
      portionFactor: 1.05,
      bmi: null,
    });
    expect(p.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('crée un profil complet et calcule les besoins', async () => {
    const res = await owner.post('/api/persons', {
      name: 'Alex',
      avatar: '🧔',
      color: '#3FA34D',
      birthYear: YEAR - 40,
      sex: 'm',
      weightKg: 80.04,
      heightCm: 180.4,
      activityLevel: 'active',
      sportNotes: 'Course à pied 3 fois par semaine',
      goal: 'lose',
      allergens: ['arachides', 'lait', 'arachides'],
      diets: ['sans_porc'],
      dislikes: [' champignons ', 'Champignons', '', 'olives'],
      likes: ['lasagnes', 'curry'],
      notes: 'Mange tard le mardi',
    });
    expect(res.statusCode).toBe(200);
    const p = res.json<PersonDto>();
    expect(p).toMatchObject({
      name: 'Alex',
      avatar: '🧔',
      color: '#3fa34d',
      weightKg: 80,
      heightCm: 180,
      allergens: ['arachides', 'lait'],
      diets: ['sans_porc'],
      dislikes: ['champignons', 'olives'],
      likes: ['lasagnes', 'curry'],
      age: 40,
      sortOrder: 1,
    });
    const expected = computePersonNeeds({ birthYear: YEAR - 40, sex: 'm', weightKg: 80, heightCm: 180, activityLevel: 'active', goal: 'lose' });
    expect(p.kcalPerDay).toBe(expected.kcalPerDay);
    expect(p.portionFactor).toBe(expected.portionFactor);
    expect(p.bmi).toBe(24.7);
  });

  it('calcule les repères enfant', async () => {
    const res = await owner.post('/api/persons', { name: 'Léa', birthYear: YEAR - 8, sex: 'f', sortOrder: 5 });
    expect(res.statusCode).toBe(200);
    const p = res.json<PersonDto>();
    expect(p.age).toBe(8);
    expect(p.kcalPerDay).toBe(1800);
    expect(p.portionFactor).toBe(0.85);
    expect(p.sortOrder).toBe(5);
  });

  it('liste triée par ordre d’affichage', async () => {
    const res = await owner.get('/api/persons');
    expect(res.statusCode).toBe(200);
    expect(res.json<PersonDto[]>().map((p) => p.name)).toEqual(['Camille', 'Alex', 'Léa']);
  });

  it('un membre du foyer voit et modifie les mêmes personnes', async () => {
    const list = (await member.get('/api/persons')).json<PersonDto[]>();
    expect(list).toHaveLength(3);
    const res = await member.post('/api/persons', { name: 'Tom', birthYear: YEAR - 3 });
    expect(res.statusCode).toBe(200);
    expect(res.json<PersonDto>().sortOrder).toBe(6);
  });

  it('modifie partiellement et recalcule les besoins', async () => {
    const camille = (await owner.get('/api/persons')).json<PersonDto[]>().find((p) => p.name === 'Camille')!;
    const res = await owner.patch(`/api/persons/${camille.id}`, { sex: 'f', weightKg: 62, heightCm: 165, birthYear: YEAR - 35, activityLevel: 'light' });
    expect(res.statusCode).toBe(200);
    const p = res.json<PersonDto>();
    expect(p).toMatchObject({ name: 'Camille', sex: 'f', weightKg: 62, heightCm: 165, age: 35, kcalPerDay: 1810, portionFactor: 0.85, bmi: 22.8 });

    // Remise à null de champs facultatifs, les autres restent inchangés
    const res2 = await owner.patch(`/api/persons/${camille.id}`, { weightKg: null, notes: '   ', likes: ['gratin'] });
    expect(res2.statusCode).toBe(200);
    expect(res2.json<PersonDto>()).toMatchObject({ weightKg: null, bmi: null, notes: null, likes: ['gratin'], heightCm: 165, sex: 'f', kcalPerDay: 1770 });
  });

  it('un corps vide ne change rien', async () => {
    const before = (await owner.get('/api/persons')).json<PersonDto[]>()[0];
    const res = await owner.patch(`/api/persons/${before.id}`, {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(before);
  });

  it('désactiver garde la personne dans la liste', async () => {
    const tom = (await owner.get('/api/persons')).json<PersonDto[]>().find((p) => p.name === 'Tom')!;
    const res = await owner.patch(`/api/persons/${tom.id}`, { isActive: false });
    expect(res.statusCode).toBe(200);
    expect(res.json<PersonDto>().isActive).toBe(false);
    const list = (await owner.get('/api/persons')).json<PersonDto[]>();
    expect(list.find((p) => p.id === tom.id)?.isActive).toBe(false);
  });

  it('supprime une personne', async () => {
    const created = (await owner.post('/api/persons', { name: 'Invité' })).json<PersonDto>();
    const res = await owner.del(`/api/persons/${created.id}`);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    const list = (await owner.get('/api/persons')).json<PersonDto[]>();
    expect(list.some((p) => p.id === created.id)).toBe(false);
    const again = await owner.del(`/api/persons/${created.id}`);
    expect(again.statusCode).toBe(404);
    expect(again.json().error.message).toBe('Personne introuvable.');
  });

  it('la suppression retire aussi ses absences', async () => {
    const p = (await owner.post('/api/persons', { name: 'Paul' })).json<PersonDto>();
    await ctx.db.exec(`INSERT INTO absences (household_id, person_id, start_date, end_date) VALUES ($1, $2, '2026-01-05', '2026-01-06')`, [
      owner.me.household.id,
      p.id,
    ]);
    expect((await owner.del(`/api/persons/${p.id}`)).statusCode).toBe(204);
    const { n } = await ctx.db.one<{ n: number }>('SELECT count(*)::int AS n FROM absences WHERE person_id = $1', [p.id]);
    expect(n).toBe(0);
  });
});

describe('persons — validation', () => {
  let id: string;
  beforeAll(async () => {
    id = (await owner.get('/api/persons')).json<PersonDto[]>()[0].id;
  });

  it('prénom obligatoire', async () => {
    expectValidation(await owner.post('/api/persons', {}), 'name');
    expectValidation(await owner.post('/api/persons', { name: '   ' }), 'name');
    expectValidation(await owner.post('/api/persons', { name: 'x'.repeat(61) }), 'name');
    expectValidation(await owner.patch(`/api/persons/${id}`, { name: '' }), 'name');
    const res = await owner.post('/api/persons', { name: '' });
    expect(res.json().error.message).toContain('le prénom est obligatoire');
  });

  it('allergènes et régimes du référentiel uniquement', async () => {
    expectValidation(await owner.post('/api/persons', { name: 'A', allergens: ['kiwi'] }), 'allergens.0');
    expectValidation(await owner.post('/api/persons', { name: 'A', diets: ['paleo'] }), 'diets.0');
    expectValidation(await owner.post('/api/persons', { name: 'A', allergens: 'gluten' }), 'allergens');
  });

  it('goûts : 30 entrées de 60 caractères maximum', async () => {
    const many = Array.from({ length: 31 }, (_, i) => `aliment ${i}`);
    expectValidation(await owner.post('/api/persons', { name: 'A', likes: many }), 'likes');
    expectValidation(await owner.post('/api/persons', { name: 'A', dislikes: ['x'.repeat(61)] }), 'dislikes.0');
    // 30 entrées distinctes (après suppression des doublons) : acceptées
    const ok = await owner.patch(`/api/persons/${id}`, { likes: [...Array.from({ length: 30 }, (_, i) => `plat ${i}`), 'PLAT 0'] });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<PersonDto>().likes).toHaveLength(30);
  });

  it('année de naissance plausible', async () => {
    expectValidation(await owner.post('/api/persons', { name: 'A', birthYear: YEAR + 1 }), 'birthYear');
    expectValidation(await owner.post('/api/persons', { name: 'A', birthYear: YEAR - 121 }), 'birthYear');
    expectValidation(await owner.post('/api/persons', { name: 'A', birthYear: 1990.5 }), 'birthYear');
    expectValidation(await owner.post('/api/persons', { name: 'A', birthYear: '1990' }), 'birthYear');
    expect((await owner.patch(`/api/persons/${id}`, { birthYear: YEAR })).statusCode).toBe(200);
  });

  it('poids 2–300 kg, taille 40–250 cm', async () => {
    expectValidation(await owner.post('/api/persons', { name: 'A', weightKg: 1.9 }), 'weightKg');
    expectValidation(await owner.post('/api/persons', { name: 'A', weightKg: 301 }), 'weightKg');
    expectValidation(await owner.post('/api/persons', { name: 'A', heightCm: 39 }), 'heightCm');
    expectValidation(await owner.post('/api/persons', { name: 'A', heightCm: 251 }), 'heightCm');
    const res = await owner.post('/api/persons', { name: 'A', weightKg: 1 });
    expect(res.json().error.message).toContain('poids entre 2 et 300 kg attendu');
    const ok = await owner.patch(`/api/persons/${id}`, { weightKg: 2, heightCm: 250 });
    expect(ok.statusCode).toBe(200);
  });

  it('énumérations et types', async () => {
    expectValidation(await owner.post('/api/persons', { name: 'A', sex: 'z' }), 'sex');
    expectValidation(await owner.post('/api/persons', { name: 'A', activityLevel: 'lazy' }), 'activityLevel');
    expectValidation(await owner.post('/api/persons', { name: 'A', goal: 'bulk' }), 'goal');
    expectValidation(await owner.post('/api/persons', { name: 'A', isActive: 'oui' }), 'isActive');
    expectValidation(await owner.post('/api/persons', { name: 'A', color: 'vert' }), 'color');
    expectValidation(await owner.post('/api/persons', { name: 'A', sortOrder: -1 }), 'sortOrder');
    expectValidation(await owner.patch(`/api/persons/${id}`, { activityLevel: null }), 'activityLevel');
  });

  it('champs inconnus refusés', async () => {
    expectValidation(await owner.post('/api/persons', { name: 'A', email: 'a@b.c' }), 'champ inconnu (email)');
    expectValidation(await owner.patch(`/api/persons/${id}`, { householdId: other.householdId, id }), 'champs inconnus (householdId, id)');
  });

  it('corps non JSON objet refusé', async () => {
    const res = await owner.request('POST', '/api/persons', ['Léa'] as unknown as object);
    expectValidation(res, 'objet JSON attendu');
  });

  it('identifiant invalide', async () => {
    const res = await owner.patch('/api/persons/pas-un-uuid', { name: 'X' });
    expectValidation(res, 'id');
    expect((await owner.del('/api/persons/123')).statusCode).toBe(400);
    expect((await owner.patch('/api/persons/00000000-0000-4000-8000-000000000000', { name: 'X' })).statusCode).toBe(404);
  });

  it('exige une session', async () => {
    expect((await ctx.anon.get('/api/persons')).statusCode).toBe(401);
    expect((await ctx.anon.post('/api/persons', { name: 'Intrus' })).statusCode).toBe(401);
  });
});

describe('persons — isolation entre foyers', () => {
  it('un autre foyer ne voit ni ne modifie nos personnes', async () => {
    const ours = (await owner.get('/api/persons')).json<PersonDto[]>();
    const target = ours[0];

    const list = await other.get('/api/persons');
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual([]);

    const patch = await other.patch(`/api/persons/${target.id}`, { name: 'Piraté' });
    expect(patch.statusCode).toBe(404);
    const del = await other.del(`/api/persons/${target.id}`);
    expect(del.statusCode).toBe(404);

    const after = (await owner.get('/api/persons')).json<PersonDto[]>();
    expect(after).toEqual(ours);
  });

  it('nous ne voyons pas les personnes de l’autre foyer', async () => {
    const created = await other.post('/api/persons', { name: 'Voisin' });
    expect(created.statusCode).toBe(200);
    const theirs = created.json<PersonDto>();
    const list = (await owner.get('/api/persons')).json<PersonDto[]>();
    expect(list.some((p) => p.id === theirs.id)).toBe(false);
    expect((await owner.patch(`/api/persons/${theirs.id}`, { name: 'X' })).statusCode).toBe(404);
    expect((await owner.del(`/api/persons/${theirs.id}`)).statusCode).toBe(404);
    const theirList = (await other.get('/api/persons')).json<PersonDto[]>();
    expect(theirList.map((p) => p.name)).toEqual(['Voisin']);
    // Le premier sortOrder d'un foyer ne dépend pas des autres foyers
    expect(theirList[0].sortOrder).toBe(0);
  });
});
