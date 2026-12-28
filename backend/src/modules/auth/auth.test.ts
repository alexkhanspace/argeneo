import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../test/helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});

describe('auth', () => {
  it('statut initial sans compte', async () => {
    const res = await ctx.anon.get('/api/auth/status');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ hasUsers: false });
  });

  it('refuse les routes privées sans session', async () => {
    const res = await ctx.anon.get('/api/auth/me');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthorized');
  });

  it('crée le foyer au premier compte puis exige une invitation', async () => {
    const owner = await ctx.signupOwner({ email: 'Alex@Test.local' });
    expect(owner.me.user.role).toBe('owner');
    expect(owner.me.household.name).toBe('Famille Test');
    expect(owner.me.household.inviteCode).toMatch(/^[A-Z0-9]{8}$/);

    const refused = await ctx.anon.post('/api/auth/register', { email: 'x@test.local', password: 'motdepasse123', displayName: 'X' });
    expect(refused.statusCode).toBe(403);

    const member = await ctx.signupMember(owner);
    expect(member.me.user.role).toBe('member');
    expect(member.me.household.id).toBe(owner.me.household.id);
    expect(member.me.household.inviteCode).toBeNull();

    const me = await member.get('/api/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().household.members).toHaveLength(2);
  });

  it('connexion insensible à la casse, mauvais mot de passe refusé', async () => {
    const ok = await ctx.anon.post('/api/auth/login', { email: 'alex@test.local', password: 'motdepasse123' });
    expect(ok.statusCode).toBe(200);
    const ko = await ctx.anon.post('/api/auth/login', { email: 'alex@test.local', password: 'faux' });
    expect(ko.statusCode).toBe(401);
  });

  it('expose le référentiel', async () => {
    const owner = await ctx.anon.post('/api/auth/login', { email: 'alex@test.local', password: 'motdepasse123' });
    const cookie = owner.cookies.find((c) => c.name === 'kourses_session')!;
    const res = await ctx.app.inject({ method: 'GET', url: '/api/reference', headers: { cookie: `kourses_session=${cookie.value}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().allergens).toHaveLength(14);
  });
});
