import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LightMyRequestResponse } from 'fastify';
import type { EventDto, HouseholdInviteDto, InvitationCheckResponse, MeResponse, PersonDto, RegisterRequest } from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { cleanHouseholdInviteCode, inviteStatus, isHouseholdInviteCode, newHouseholdInviteCode } from './service';

let ctx: TestContext;
let admin: TestClient;
let member: TestClient;
let ip = 0;

beforeAll(async () => {
  ctx = await createTestContext();
  admin = await ctx.signupOwner({ displayName: 'Alex Martin', householdName: 'Famille Martin' });
  member = await ctx.signupMember(admin, { displayName: 'Sam' });
});
afterAll(async () => {
  await ctx.close();
});

/** Inscription anonyme (adresse IP distincte : la route est limitée à 10 appels par minute et par IP). */
function register(body: Partial<RegisterRequest>): Promise<LightMyRequestResponse> {
  ip++;
  return ctx.anon.request('POST', '/api/auth/register', body, { 'x-forwarded-for': `10.0.${Math.floor(ip / 250)}.${ip % 250}` });
}

function check(code: string): Promise<LightMyRequestResponse> {
  ip++;
  return ctx.anon.request('GET', `/api/auth/invitation/${encodeURIComponent(code)}`, undefined, { 'x-forwarded-for': `10.1.0.${ip % 250}` });
}

function clientFrom(res: LightMyRequestResponse): TestClient & { me: MeResponse } {
  const c = res.cookies.find((x) => x.name === 'kourses_session');
  if (!c) throw new Error(`Pas de cookie (HTTP ${res.statusCode}) : ${res.body}`);
  const cookie = `kourses_session=${c.value}`;
  const request: TestClient['request'] = (method, url, body, headers = {}) =>
    ctx.app.inject({ method, url, payload: body === undefined ? undefined : (body as any), headers: { cookie, ...headers } });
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

async function createInvite(body: Record<string, unknown> = {}): Promise<HouseholdInviteDto> {
  const res = await admin.post('/api/invites', body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

const account = (n: string) => ({ email: `${n}@proche.local`, password: 'motdepasse123', displayName: n.charAt(0).toUpperCase() + n.slice(1) });

describe('codes', () => {
  it('10 caractères lisibles, sans 0/O/1/I', () => {
    for (let i = 0; i < 200; i++) {
      const code = newHouseholdInviteCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
      expect(isHouseholdInviteCode(code)).toBe(true);
    }
    expect(cleanHouseholdInviteCode(' abcd-efgh 23 ')).toBe('ABCDEFGH23');
    expect(isHouseholdInviteCode('ABCDEFGHI2')).toBe(false); // I interdit
    expect(isHouseholdInviteCode('ABCD')).toBe(false);
  });

  it('statut calculé', () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const past = new Date(Date.now() - 1000).toISOString();
    expect(inviteStatus({ used_at: null, revoked_at: null, expires_at: future })).toBe('pending');
    expect(inviteStatus({ used_at: null, revoked_at: null, expires_at: past })).toBe('expired');
    expect(inviteStatus({ used_at: null, revoked_at: past, expires_at: future })).toBe('revoked');
    expect(inviteStatus({ used_at: past, revoked_at: null, expires_at: past })).toBe('used');
  });
});

describe('administrateur', () => {
  it('le premier compte est administrateur, les suivants non', async () => {
    expect(admin.me.user.isAdmin).toBe(true);
    expect(member.me.user.isAdmin).toBe(false);
    const me = await admin.get('/api/auth/me');
    expect(me.json().user).toMatchObject({ isAdmin: true, role: 'owner' });
    const login = await ctx.anon.request('POST', '/api/auth/login', { email: admin.me.user.email, password: 'motdepasse123' }, { 'x-forwarded-for': '10.9.9.9' });
    expect(login.json().user.isAdmin).toBe(true);
    expect((await member.get('/api/auth/me')).json().user.isAdmin).toBe(false);
  });

  it('création, liste et révocation réservées à l’administrateur', async () => {
    expect((await ctx.anon.post('/api/invites', {})).statusCode).toBe(401);
    expect((await ctx.anon.get('/api/invites')).statusCode).toBe(401);
    const refused = await member.post('/api/invites', { inviteeName: 'Marie' });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.message).toMatch(/administrateur/);
    expect((await member.get('/api/invites')).statusCode).toBe(403);
    const invite = await createInvite({});
    expect((await member.del(`/api/invites/${invite.id}`)).statusCode).toBe(403);
    // Un owner d'un autre foyer (non admin) non plus.
    expect((await member.get('/api/invites')).statusCode).toBe(403);
  });
});

describe('POST /api/invites', () => {
  it('crée une invitation (code, lien, expiration à 30 jours) et la journalise', async () => {
    const before = Date.now();
    const invite = await createInvite({ inviteeName: '  Marie ', inviteeEmail: 'Marie@Exemple.FR', note: 'Pour la famille de Lyon' });
    expect(invite.code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
    expect(invite.url).toBe(`${ctx.config.publicUrl}/bienvenue?invitation=${invite.code}`);
    expect(invite).toMatchObject({
      inviteeName: 'Marie',
      inviteeEmail: 'marie@exemple.fr',
      note: 'Pour la famille de Lyon',
      status: 'pending',
      usedAt: null,
      householdName: null,
    });
    const days = (new Date(invite.expiresAt).getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    const history: EventDto[] = (await admin.get('/api/history?limit=200')).json();
    const ev = history.find((e) => e.type === 'invite_created' && e.payload.inviteId === invite.id);
    expect(ev?.summary).toBe('Invitation à créer son foyer envoyée à Marie');
    expect(ev?.userName).toBe('Alex Martin');
  });

  it('durée de validité au choix (1 à 90 jours) et validation', async () => {
    const short = await createInvite({ expiresInDays: 7 });
    const days = (new Date(short.expiresAt).getTime() - new Date(short.createdAt).getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(7);
    expect(short).toMatchObject({ inviteeName: null, inviteeEmail: null, note: null });

    for (const body of [{ expiresInDays: 0 }, { expiresInDays: 91 }, { expiresInDays: 2.5 }, { inviteeEmail: 'pas-un-email' }, { inviteeName: 'x'.repeat(61) }, { inconnu: 1 }]) {
      const res = await admin.post('/api/invites', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    // Chaînes vides = champs absents.
    const empty = await createInvite({ inviteeName: '', inviteeEmail: '', note: '   ' });
    expect(empty).toMatchObject({ inviteeName: null, inviteeEmail: null, note: null });
  });

  it('liste toutes les invitations, plus récentes d’abord', async () => {
    const a = await createInvite({ inviteeName: 'Premier' });
    const b = await createInvite({ inviteeName: 'Second' });
    const list: HouseholdInviteDto[] = (await admin.get('/api/invites')).json();
    const ia = list.findIndex((i) => i.id === a.id);
    const ib = list.findIndex((i) => i.id === b.id);
    expect(ia).toBeGreaterThan(-1);
    expect(ib).toBeGreaterThan(-1);
    expect(ib).toBeLessThan(ia);
  });
});

describe('GET /api/auth/invitation/:code (public)', () => {
  it('valide : prénoms seulement', async () => {
    const invite = await createInvite({ inviteeName: 'Chloé', inviteeEmail: 'chloe@exemple.fr', note: 'secret' });
    const res = await check(invite.code);
    expect(res.statusCode).toBe(200);
    const body: InvitationCheckResponse = res.json();
    expect(body).toEqual({ valid: true, inviterName: 'Alex', inviteeName: 'Chloé' });
    // Code saisi en minuscules avec séparateurs : accepté.
    const loose = await check(`${invite.code.slice(0, 5).toLowerCase()}-${invite.code.slice(5)}`);
    expect(loose.json().valid).toBe(true);
  });

  it('inconnu : rien n’est révélé', async () => {
    expect((await check('ZZZZZZZZZZ')).json()).toEqual({ valid: false, inviterName: null, inviteeName: null, reason: 'unknown' });
    expect((await check('nimportequoi')).json()).toMatchObject({ valid: false, reason: 'unknown' });
  });
});

describe('POST /api/auth/register avec householdInviteCode', () => {
  let invite: HouseholdInviteDto;
  let guest: ReturnType<typeof clientFrom>;

  it('crée un NOUVEAU foyer séparé dont le compte est owner (non admin)', async () => {
    invite = await createInvite({ inviteeName: 'Marie' });
    const res = await register({ ...account('marie'), householdName: 'Les Dupont', householdInviteCode: invite.code.toLowerCase() });
    expect(res.statusCode, res.body).toBe(201);
    guest = clientFrom(res);
    expect(guest.me.user).toMatchObject({ role: 'owner', isAdmin: false, displayName: 'Marie' });
    expect(guest.me.household.name).toBe('Les Dupont');
    expect(guest.me.household.id).not.toBe(admin.me.household.id);
    expect(guest.me.household.members).toHaveLength(1);
    expect(guest.me.household.inviteCode).toMatch(/^[A-Z0-9]{8}$/);
  });

  it('l’invitation est marquée utilisée (foyer créé, utilisateur)', async () => {
    const row = await ctx.db.one<{ used_at: string | null; used_by: string | null; household_id: string | null }>(
      'SELECT used_at, used_by, household_id FROM household_invites WHERE id = $1',
      [invite.id],
    );
    expect(row.used_at).not.toBeNull();
    expect(row.used_by).toBe(guest.me.user.id);
    expect(row.household_id).toBe(guest.me.household.id);
    const list: HouseholdInviteDto[] = (await admin.get('/api/invites')).json();
    expect(list.find((i) => i.id === invite.id)).toMatchObject({ status: 'used', householdName: 'Les Dupont' });
    expect((await check(invite.code)).json()).toEqual({ valid: false, inviterName: 'Alex', inviteeName: 'Marie', reason: 'used' });

    // Journal : dans le foyer de l'administrateur, pas dans le nouveau foyer.
    const history: EventDto[] = (await admin.get('/api/history?limit=200')).json();
    const used = history.find((e) => e.type === 'invite_used' && e.payload.inviteId === invite.id);
    expect(used?.summary).toBe('Marie a créé son foyer «\u00a0Les Dupont\u00a0» sur Kourses');
    expect(used?.userId).toBeNull();
    const guestHistory: EventDto[] = (await guest.get('/api/history?limit=200')).json();
    expect(guestHistory.filter((e) => e.type.startsWith('invite_'))).toHaveLength(0);
  });

  it('réutilisation refusée (aucun compte créé)', async () => {
    const res = await register({ ...account('intrus'), householdName: 'Autre', householdInviteCode: invite.code });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatchObject({ code: 'invite_used' });
    expect(res.json().error.message).toMatch(/déjà été utilisée/);
    expect(await ctx.db.maybeOne("SELECT 1 FROM users WHERE email = 'intrus@proche.local'")).toBeNull();
  });

  it('deux inscriptions simultanées : une seule réussit', async () => {
    const inv = await createInvite();
    const [a, b] = await Promise.all([
      register({ ...account('rapide1'), householdName: 'Foyer 1', householdInviteCode: inv.code }),
      register({ ...account('rapide2'), householdName: 'Foyer 2', householdInviteCode: inv.code }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 403]);
    const n = await ctx.db.one<{ n: number }>("SELECT count(*)::int AS n FROM households WHERE name IN ('Foyer 1', 'Foyer 2')");
    expect(n.n).toBe(1);
  });

  it('expirée refusée', async () => {
    const inv = await createInvite({ inviteeName: 'Léon' });
    await ctx.db.exec("UPDATE household_invites SET created_at = now() - interval '40 days', expires_at = now() - interval '10 days' WHERE id = $1", [inv.id]);
    expect((await check(inv.code)).json()).toMatchObject({ valid: false, reason: 'expired', inviterName: 'Alex' });
    const res = await register({ ...account('leon'), householdName: 'Chez Léon', householdInviteCode: inv.code });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatchObject({ code: 'invite_expired' });
    expect(res.json().error.message).toMatch(/expiré/);
    const list: HouseholdInviteDto[] = (await admin.get('/api/invites')).json();
    expect(list.find((i) => i.id === inv.id)?.status).toBe('expired');
  });

  it('révoquée refusée ; révocation idempotente, impossible une fois utilisée', async () => {
    const inv = await createInvite({ inviteeName: 'Rita' });
    const revoked = await admin.del(`/api/invites/${inv.id}`);
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json()).toMatchObject({ id: inv.id, status: 'revoked' });
    expect((await admin.del(`/api/invites/${inv.id}`)).json().status).toBe('revoked');
    expect((await check(inv.code)).json()).toMatchObject({ valid: false, reason: 'revoked' });
    const res = await register({ ...account('rita'), householdName: 'Chez Rita', householdInviteCode: inv.code });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatchObject({ code: 'invite_revoked' });
    expect(res.json().error.message).toMatch(/annulée/);

    const usedRes = await admin.del(`/api/invites/${invite.id}`);
    expect(usedRes.statusCode).toBe(409);
    expect((await admin.del('/api/invites/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await admin.del('/api/invites/pas-un-uuid')).statusCode).toBe(400);
  });

  it('inconnue refusée', async () => {
    const res = await register({ ...account('inconnu'), householdName: 'Chez moi', householdInviteCode: 'ZZZZZZZZZZ' });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatchObject({ code: 'invite_unknown' });
    expect(res.json().error.message).toMatch(/inconnue/i);
  });

  it('nom du foyer obligatoire ; les deux codes ensemble -> 400', async () => {
    const inv = await createInvite();
    const noName = await register({ ...account('sansnom'), householdInviteCode: inv.code });
    expect(noName.statusCode).toBe(400);
    expect(noName.json().error.message).toMatch(/nom à votre foyer/);
    const both = await register({ ...account('lesdeux'), householdName: 'X', householdInviteCode: inv.code, inviteCode: admin.me.household.inviteCode! });
    expect(both.statusCode).toBe(400);
    expect(both.json().error.message).toMatch(/pas les deux/);
    // L'invitation n'a pas été consommée.
    expect((await check(inv.code)).json().valid).toBe(true);
  });

  it('rejoindre un foyer avec son code fonctionne toujours (sans invitation)', async () => {
    const res = await register({ ...account('conjoint'), inviteCode: guest.me.household.inviteCode! });
    expect(res.statusCode, res.body).toBe(201);
    const conjoint = clientFrom(res);
    expect(conjoint.me.user).toMatchObject({ role: 'member', isAdmin: false });
    expect(conjoint.me.household.id).toBe(guest.me.household.id);
    // Sans aucun code : toujours refusé.
    expect((await register({ ...account('libre'), householdName: 'Libre' })).statusCode).toBe(403);
  });

  it('isolation : le nouveau foyer ne voit rien du premier', async () => {
    const lea = await admin.post('/api/persons', { name: 'Léa' });
    expect(lea.statusCode).toBe(200);
    const leaId = (lea.json() as PersonDto).id;
    await admin.patch('/api/household', { weeklyBudgetCents: 15000 });

    const persons: PersonDto[] = (await guest.get('/api/persons')).json();
    expect(persons).toHaveLength(0);
    expect((await guest.patch(`/api/persons/${leaId}`, { name: 'Piratée' })).statusCode).toBe(404);
    const household = (await guest.get('/api/household')).json();
    expect(household).toMatchObject({ id: guest.me.household.id, name: 'Les Dupont', weeklyBudgetCents: null });
    expect(household.members.map((m: { email: string }) => m.email)).not.toContain(admin.me.user.email);

    // Et l'administrateur ne voit pas les personnes du nouveau foyer.
    await guest.post('/api/persons', { name: 'Hugo' });
    const adminPersons: PersonDto[] = (await admin.get('/api/persons')).json();
    expect(adminPersons.map((p) => p.name)).toEqual(['Léa']);
  });

  it('le propriétaire invité n’est pas administrateur : ni invitations ni import du catalogue', async () => {
    expect((await guest.get('/api/invites')).statusCode).toBe(403);
    expect((await guest.post('/api/invites', {})).statusCode).toBe(403);
    const upload = await ctx.app.inject({
      method: 'POST',
      url: '/api/catalog/import',
      headers: { cookie: guest.cookie, 'content-type': 'multipart/form-data; boundary=x' },
      payload: '--x--\r\n',
    });
    expect(upload.statusCode).toBe(403);
    expect(upload.json().error.message).toMatch(/administrateur/);
    // Produits perso et pack frais restent permis au foyer.
    expect((await guest.post('/api/catalog/fresh-pack', {})).statusCode).toBe(200);
  });
});
