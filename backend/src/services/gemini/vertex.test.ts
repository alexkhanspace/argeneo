import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config';
import { bootstrapGemini } from './bootstrap';
import { RestGeminiClient, createRestGemini, silentGeminiLogger } from './rest';
import { createServiceAccountTokenProvider, loadServiceAccount, signServiceAccountJwt, type ServiceAccountKey } from './vertex-auth';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA: ServiceAccountKey = {
  client_email: 'kourses@projet-test.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  project_id: 'projet-test',
  token_uri: 'https://oauth2.googleapis.com/token',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const okText = (text: string) => json(200, { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });

describe('vertex-auth', () => {
  it('signe un JWT RS256 vérifiable avec les bonnes revendications', () => {
    const jwt = signServiceAccountJwt(SA, 1_800_000_000);
    const [h, c, sig] = jwt.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
    expect(claims).toMatchObject({
      iss: SA.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: SA.token_uri,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
    expect(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
  });

  it('échange le JWT contre un jeton et le met en cache', async () => {
    const calls: { url: string; body: string }[] = [];
    let now = 1_000_000;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      return json(200, { access_token: `jeton-${calls.length}`, expires_in: 3600 });
    }) as unknown as typeof fetch;
    const tp = createServiceAccountTokenProvider(SA, { fetchImpl, now: () => now });
    expect(await tp.getToken()).toBe('jeton-1');
    expect(await tp.getToken()).toBe('jeton-1');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(SA.token_uri);
    expect(calls[0].body).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');
    now += 56 * 60_000; // au-delà de expiry − 5 min
    expect(await tp.getToken()).toBe('jeton-2');
    tp.invalidate();
    expect(await tp.getToken()).toBe('jeton-3');
  });

  it('erreur claire si Google refuse le jeton', async () => {
    const fetchImpl = (async () => json(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' })) as unknown as typeof fetch;
    const tp = createServiceAccountTokenProvider(SA, { fetchImpl });
    await expect(tp.getToken()).rejects.toThrow(/Invalid JWT Signature/);
  });

  it('loadServiceAccount vérifie le fichier', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
    const ok = path.join(dir, 'ok.json');
    fs.writeFileSync(ok, JSON.stringify({ type: 'service_account', ...SA }));
    expect(loadServiceAccount(ok).client_email).toBe(SA.client_email);
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify({ type: 'service_account' }));
    expect(() => loadServiceAccount(bad)).toThrow(/incomplet/);
    expect(() => loadServiceAccount(path.join(dir, 'absent.json'))).toThrow(/illisible/);
  });
});

describe('client REST en mode Vertex AI', () => {
  const tokenProvider = { getToken: async () => 'jeton-vertex', invalidate: () => undefined };

  it('appelle le point d’accès régional avec un jeton Bearer', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string> });
      return okText('{"ok":true}');
    }) as unknown as typeof fetch;
    const client = createRestGemini({
      vertex: { project: 'projet-test', location: 'us-central1', tokenProvider },
      model: 'gemini-3.5-flash',
      imageModel: 'gemini-2.5-flash-image',
      fetchImpl,
      logger: silentGeminiLogger,
    });
    const out = await client.generateJson({ label: 't', parts: 'x', schema: { type: 'object', properties: { ok: { type: 'boolean' } } } });
    expect(out).toEqual({ ok: true });
    expect(seen[0].url).toBe(
      'https://us-central1-aiplatform.googleapis.com/v1/projects/projet-test/locations/us-central1/publishers/google/models/gemini-3.5-flash:generateContent',
    );
    expect(seen[0].headers.Authorization).toBe('Bearer jeton-vertex');
    expect(seen[0].headers['x-goog-api-key']).toBeUndefined();
  });

  it('format de réponse : sans limites de longueur (refusées par Vertex AI), noms de propriétés intacts', async () => {
    const bodies: { generationConfig: { responseJsonSchema: unknown } }[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return okText('{"maxItems":["a"],"title":"x"}');
    }) as unknown as typeof fetch;
    const client = createRestGemini({
      vertex: { project: 'p', location: 'global', tokenProvider },
      model: 'gemini-3.5-flash',
      imageModel: 'gemini-2.5-flash-image',
      fetchImpl,
      logger: silentGeminiLogger,
    });
    await client.generateJson({
      label: 't',
      parts: 'x',
      schema: {
        type: 'object',
        properties: { title: { type: 'string', maxLength: 120 }, maxItems: { type: 'array', items: { type: 'string' }, maxItems: 3, minItems: 1 } },
      },
    });
    expect(bodies[0].generationConfig.responseJsonSchema).toEqual({
      type: 'object',
      properties: { title: { type: 'string' }, maxItems: { type: 'array', items: { type: 'string' } } },
    });
  });

  it('modèle introuvable : essaie « global » puis le modèle de repli, et s’en souvient', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      if (url.includes('gemini-3.5-flash')) return json(404, { error: { code: 404, status: 'NOT_FOUND', message: 'Publisher Model was not found' } });
      return okText('bonjour');
    }) as unknown as typeof fetch;
    const client = createRestGemini({
      vertex: { project: 'p', location: 'us-central1', tokenProvider },
      model: 'gemini-3.5-flash',
      imageModel: 'gemini-2.5-flash-image',
      fallbackModel: 'gemini-2.5-flash',
      fetchImpl,
      logger: silentGeminiLogger,
      retryDelaysMs: [0, 0],
      sleep: async () => undefined,
    });
    expect(await client.generateText({ label: 't', parts: 'salut' })).toBe('bonjour');
    expect(urls[0]).toContain('us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/');
    expect(urls[1]).toBe('https://aiplatform.googleapis.com/v1/projects/p/locations/global/publishers/google/models/gemini-3.5-flash:generateContent');
    expect(urls[2]).toContain('/models/gemini-2.5-flash:generateContent');
    // Appel suivant : directement le modèle de repli.
    urls.length = 0;
    await client.generateText({ label: 't', parts: 'encore' });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('/models/gemini-2.5-flash:generateContent');
  });

  it('jeton refusé : message Vertex explicite', async () => {
    const fetchImpl = (async () => json(403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'Permission denied' } })) as unknown as typeof fetch;
    const client = createRestGemini({
      vertex: { project: 'projet-x', location: 'global', tokenProvider },
      model: 'gemini-3.5-flash',
      imageModel: 'gemini-2.5-flash-image',
      fetchImpl,
      logger: silentGeminiLogger,
    });
    await expect(client.generateText({ label: 't', parts: 'x' })).rejects.toMatchObject({
      status: 503,
      code: 'gemini_unavailable',
      message: expect.stringContaining('Vertex AI'),
    });
  });

  it('les demandes d’image portent la consigne « réponds par l’image »', async () => {
    let body: any;
    const png = Buffer.from('fake').toString('base64');
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return json(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] });
    }) as unknown as typeof fetch;
    const client = createRestGemini({
      vertex: { project: 'p', location: 'us-central1', tokenProvider },
      model: 'gemini-3.5-flash',
      imageModel: 'gemini-2.5-flash-image',
      fetchImpl,
      logger: silentGeminiLogger,
    });
    const img = await client.generateImage({ label: 'img', prompt: 'Lasagnes', aspectRatio: '4:3' });
    expect(img.mimeType).toBe('image/png');
    expect(body.contents[0].parts[0].text).toMatch(/IMPÉRATIF/);
  });
});

describe('bootstrapGemini en mode Vertex', () => {
  it('utilise le compte de service quand aucune clé API n’est fournie', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sa-'));
    const file = path.join(dir, 'sa.json');
    fs.writeFileSync(file, JSON.stringify({ type: 'service_account', ...SA }));
    const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', GEMINI_VERTEX_SA_PATH: file, GEMINI_VERTEX_LOCATION: 'us-central1' });
    const client = bootstrapGemini(config, silentGeminiLogger);
    expect(client).toBeInstanceOf(RestGeminiClient);
    expect(client.configured).toBe(true);
  });

  it('compte de service invalide : assistant désactivé proprement', () => {
    const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', GEMINI_VERTEX_SA_PATH: '/nulle/part/sa.json' });
    const client = bootstrapGemini(config, silentGeminiLogger);
    expect(client.configured).toBe(false);
  });
});
