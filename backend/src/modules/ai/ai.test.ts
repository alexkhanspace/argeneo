import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiStatus } from '@shared/api-types';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { FakeGemini, getGemini, setGemini, type GeminiClient } from '../../services/gemini';
import { createRestGemini, silentGeminiLogger } from '../../services/gemini/rest';

let ctx: TestContext;
let owner: TestClient;
let member: TestClient;

beforeAll(async () => {
  ctx = await createTestContext();
  owner = await ctx.signupOwner();
  member = await ctx.signupMember(owner);
});
afterAll(async () => {
  await ctx.close();
});

/** Client REST branché sur un fetch simulé (aucun accès réseau). */
function restClient(handler: (method: string, url: string, headers: Headers) => Response): { client: GeminiClient; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${String(input)}`);
    return handler(method, String(input), new Headers(init?.headers));
  }) as typeof fetch;
  const client = createRestGemini({
    apiKey: 'cle-integration',
    model: 'gemini-3.5-flash',
    imageModel: 'gemini-2.5-flash-image',
    fetchImpl,
    logger: silentGeminiLogger,
    sleep: async () => undefined,
  });
  return { client, calls };
}

const reply = (text: string) =>
  new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('GET /api/ai/status', () => {
  it('exige une session', async () => {
    const res = await ctx.anon.get('/api/ai/status');
    expect(res.statusCode).toBe(401);
  });

  it('renvoie le statut (non configuré, jamais testé) à tout membre du foyer', async () => {
    const res = await member.get('/api/ai/status');
    expect(res.statusCode).toBe(200);
    expect(res.json<AiStatus>()).toEqual({
      configured: false,
      model: 'gemini-3.5-flash',
      imageModel: 'gemini-2.5-flash-image',
      lastCheck: null,
    });
  });
});

describe('POST /api/ai/check', () => {
  it('est réservé au responsable du foyer', async () => {
    const res = await member.post('/api/ai/check');
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('forbidden');
    const anon = await ctx.anon.post('/api/ai/check');
    expect(anon.statusCode).toBe(401);
  });

  it('sans clé : mémorise un échec explicite', async () => {
    const res = await owner.post('/api/ai/check');
    expect(res.statusCode).toBe(200);
    const status = res.json<AiStatus>();
    expect(status.configured).toBe(false);
    expect(status.lastCheck).toEqual({ ok: false, at: expect.any(String), message: 'Clé GEMINI_API_KEY absente.' });
    expect(new Date(status.lastCheck!.at).toISOString()).toBe(status.lastCheck!.at);

    // Le résultat est visible par les membres via /ai/status.
    const seen = await member.get('/api/ai/status');
    expect(seen.json<AiStatus>().lastCheck).toEqual(status.lastCheck);
  });

  it('avec le client REST (fetch simulé) : test réussi et mémorisé ; nouveau client = statut remis à zéro', async () => {
    const previous = getGemini();
    const { client, calls } = restClient((method, _url, headers) => {
      expect(headers.get('x-goog-api-key')).toBe('cle-integration');
      return method === 'GET' ? new Response('{}', { status: 200 }) : reply('OK');
    });
    setGemini(client);
    try {
      const before = await member.get('/api/ai/status');
      expect(before.json<AiStatus>()).toMatchObject({ configured: true, lastCheck: null });

      const res = await owner.post('/api/ai/check');
      expect(res.statusCode).toBe(200);
      const status = res.json<AiStatus>();
      expect(status).toMatchObject({ configured: true, model: 'gemini-3.5-flash', imageModel: 'gemini-2.5-flash-image' });
      expect(status.lastCheck?.ok).toBe(true);
      expect(status.lastCheck?.message).toContain('Gemini répond correctement');
      expect(calls).toEqual([
        'POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent',
        'GET https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image',
      ]);

      const after = await member.get('/api/ai/status');
      expect(after.json<AiStatus>().lastCheck).toEqual(status.lastCheck);
    } finally {
      setGemini(previous);
    }
  });

  it('clé refusée : lastCheck.ok = false avec le message « Clé API refusée »', async () => {
    const previous = getGemini();
    const { client } = restClient(
      () =>
        new Response(JSON.stringify({ error: { code: 401, message: 'invalid credentials', status: 'UNAUTHENTICATED' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    );
    setGemini(client);
    try {
      const res = await owner.post('/api/ai/check');
      expect(res.statusCode).toBe(200);
      const status = res.json<AiStatus>();
      expect(status.lastCheck?.ok).toBe(false);
      expect(status.lastCheck?.message).toContain('Clé API refusée');
    } finally {
      setGemini(previous);
    }
  });

  it('ne laisse pas une exception du client casser la route', async () => {
    const previous = getGemini();
    const broken = new FakeGemini();
    broken.check = async () => {
      throw new Error('panne simulée');
    };
    setGemini(broken);
    try {
      const res = await owner.post('/api/ai/check');
      expect(res.statusCode).toBe(200);
      expect(res.json<AiStatus>().lastCheck).toMatchObject({ ok: false, message: 'panne simulée' });
    } finally {
      setGemini(previous);
    }
  });
});

// En dernier : épuise le quota de POST /api/ai/check pour la minute en cours.
describe('POST /api/ai/check — limitation', () => {
  it('limite la fréquence des tests de connexion (10 par minute)', async () => {
    const previous = getGemini();
    setGemini(new FakeGemini());
    try {
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await owner.post('/api/ai/check')).statusCode);
      expect(codes).toContain(429);
      const limited = await owner.post('/api/ai/check');
      expect(limited.statusCode).toBe(429);
      expect(limited.json().error.code).toBe('rate_limited');
      // La lecture du statut n'est pas limitée.
      expect((await owner.get('/api/ai/status')).statusCode).toBe(200);
    } finally {
      setGemini(previous);
    }
  });
});
