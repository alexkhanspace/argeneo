import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { HttpError } from '../../lib/errors';
import { audioPart } from './index';
import { createRestGemini, parseJsonText, stripJsonFences, type GeminiLogger, type RestGeminiOptions } from './rest';

const KEY = 'AIzaTEST-cle-secrete-1234567890';
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
  signal?: AbortSignal;
}
type Handler = (req: Captured) => Response | Promise<Response>;

/** fetch simulé : file de réponses (une par appel) ou gestionnaire unique. */
function fakeFetch(handlers: Handler[] | Handler) {
  const calls: Captured[] = [];
  const queue = Array.isArray(handlers) ? [...handlers] : null;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const req: Captured = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init?.signal ?? undefined,
    };
    calls.push(req);
    const handler = queue ? queue.shift() : (handlers as Handler);
    if (!handler) throw new Error(`Appel fetch inattendu : ${req.method} ${req.url}`);
    return handler(req);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const candidate = (parts: unknown[], finishReason = 'STOP') =>
  json({
    candidates: [{ content: { role: 'model', parts }, finishReason }],
    usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 },
    modelVersion: 'gemini-3.5-flash-001',
  });

const textReply = (text: string) => () => candidate([{ text }]);

const apiError = (status: number, message: string, googleStatus: string, details?: unknown[]) => () =>
  json({ error: { code: status, message, status: googleStatus, ...(details ? { details } : {}) } }, status);

function makeClient(fetchImpl: typeof fetch, extra: Partial<RestGeminiOptions> = {}) {
  const sleeps: number[] = [];
  const logs: { level: string; obj: Record<string, unknown>; msg: string }[] = [];
  const logger: GeminiLogger = {
    debug: (obj, msg) => logs.push({ level: 'debug', obj, msg }),
    info: (obj, msg) => logs.push({ level: 'info', obj, msg }),
    warn: (obj, msg) => logs.push({ level: 'warn', obj, msg }),
    error: (obj, msg) => logs.push({ level: 'error', obj, msg }),
  };
  const client = createRestGemini({
    apiKey: KEY,
    model: 'gemini-3.5-flash',
    imageModel: 'gemini-2.5-flash-image',
    fetchImpl,
    logger,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...extra,
  });
  return { client, sleeps, logs };
}

const RecipeSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    servings: { type: 'integer', minimum: 1 },
    note: { type: ['string', 'null'] },
  },
  required: ['name', 'servings'],
};
const Recipe = z.object({ name: z.string().min(1), servings: z.number().int().min(1), note: z.string().nullable().optional() });

async function expectGeminiError(promise: Promise<unknown>, reason: string, message?: RegExp): Promise<HttpError> {
  const err = await promise.then(
    () => {
      throw new Error('une erreur était attendue');
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpError);
  const http = err as HttpError;
  expect(http.status).toBe(503);
  expect(http.code).toBe('gemini_unavailable');
  expect(http.details).toEqual({ reason });
  if (message) expect(http.message).toMatch(message);
  return http;
}

describe('generateJson — requête', () => {
  it('envoie la requête REST attendue (URL, en-têtes, corps) sans température ni thinking par défaut', async () => {
    const { fetchImpl, calls } = fakeFetch([textReply('{"name":"Tarte aux poireaux","servings":4,"note":null}')]);
    const { client } = makeClient(fetchImpl);
    const audio = audioPart(Buffer.from('RIFF....WAVE'), 'audio/x-wav');

    const result = await client.generateJson({
      label: 'recipe.parse',
      system: 'Tu structures des recettes.',
      parts: [{ text: 'Voici la recette dictée :' }, audio, { text: '   ' }],
      schema: RecipeSchema,
      validate: Recipe.parse,
    });

    expect(result).toEqual({ name: 'Tarte aux poireaux', servings: 4, note: null });
    expect(calls).toHaveLength(1);
    const req = calls[0];
    expect(req.url).toBe(`${BASE}/models/gemini-3.5-flash:generateContent`);
    expect(req.url).not.toContain(KEY);
    expect(req.method).toBe('POST');
    expect(req.headers['x-goog-api-key']).toBe(KEY);
    expect(req.headers['content-type']).toBe('application/json');
    expect(req.signal).toBeInstanceOf(AbortSignal);
    expect(req.body).toEqual({
      systemInstruction: { parts: [{ text: 'Tu structures des recettes.' }] },
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Voici la recette dictée :' }, { inlineData: { mimeType: 'audio/wav', data: Buffer.from('RIFF....WAVE').toString('base64') } }],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: {
          type: 'object',
          additionalProperties: false,
          properties: RecipeSchema.properties,
          required: ['name', 'servings'],
        },
      },
    });
    expect(req.body.generationConfig).not.toHaveProperty('temperature');
    expect(req.body.generationConfig).not.toHaveProperty('thinkingConfig');
  });

  it('transmet la température et le modèle explicitement demandés', async () => {
    const { fetchImpl, calls } = fakeFetch([textReply('{"name":"Soupe","servings":2}')]);
    const { client } = makeClient(fetchImpl);
    await client.generateJson({ label: 'x', parts: 'Une soupe', schema: RecipeSchema, temperature: 0.3, model: 'models/gemini-3.5-pro' });
    expect(calls[0].url).toBe(`${BASE}/models/gemini-3.5-pro:generateContent`);
    expect(calls[0].body.generationConfig.temperature).toBe(0.3);
    expect(calls[0].body).not.toHaveProperty('systemInstruction');
  });
});

describe('generateJson — lecture de la réponse', () => {
  it('ignore les parts « thought » et concatène les autres', async () => {
    const { fetchImpl } = fakeFetch([
      () => candidate([{ text: 'Je réfléchis à la recette…', thought: true }, { text: '{"name":"Soupe",' }, { text: '"servings":2}' }]),
    ]);
    const { client } = makeClient(fetchImpl);
    expect(await client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema, validate: Recipe.parse })).toEqual({ name: 'Soupe', servings: 2 });
  });

  it('retire les clôtures Markdown ```json', async () => {
    const { fetchImpl } = fakeFetch([textReply('```json\n{"name":"Gratin","servings":6}\n```')]);
    const { client } = makeClient(fetchImpl);
    expect(await client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema })).toEqual({ name: 'Gratin', servings: 6 });
  });

  it('refuse clairement une réponse bloquée (finishReason SAFETY / RECITATION, promptFeedback)', async () => {
    const safety = makeClient(fakeFetch([() => candidate([{ text: '{}' }], 'SAFETY')]).fetchImpl).client;
    await expectGeminiError(safety.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema }), 'blocked', /filtre de sécurité/);

    const recitation = makeClient(fakeFetch([() => candidate([], 'RECITATION')]).fetchImpl).client;
    await expectGeminiError(recitation.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema }), 'recitation', /réponse originale/);

    const prompt = makeClient(fakeFetch([() => json({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } })]).fetchImpl).client;
    await expectGeminiError(prompt.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema }), 'blocked', /filtre de sécurité/);
  });

  it('réessaie une fois après une réponse vide (MAX_TOKENS)', async () => {
    const { fetchImpl, calls } = fakeFetch([() => candidate([], 'MAX_TOKENS'), textReply('{"name":"Quiche","servings":4}')]);
    const { client } = makeClient(fetchImpl);
    expect(await client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema, validate: Recipe.parse })).toEqual({ name: 'Quiche', servings: 4 });
    expect(calls).toHaveLength(2);
    expect(calls[1].body.contents[0].parts.at(-1).text).toMatch(/était vide/);
  });
});

describe('generateJson — replis de schéma', () => {
  it('se replie sur responseSchema (OpenAPI) si responseJsonSchema est inconnu, et le mémorise', async () => {
    const { fetchImpl, calls } = fakeFetch([
      apiError(400, 'Invalid JSON payload received. Unknown name "responseJsonSchema" at \'generation_config\': Cannot find field.', 'INVALID_ARGUMENT'),
      textReply('{"name":"Chili","servings":4}'),
      textReply('{"name":"Curry","servings":3}'),
    ]);
    const { client, logs } = makeClient(fetchImpl);

    expect(await client.generateJson({ label: 'a', parts: 'p', schema: RecipeSchema, validate: Recipe.parse })).toEqual({ name: 'Chili', servings: 4 });
    const cfg = calls[1].body.generationConfig;
    expect(cfg.responseJsonSchema).toBeUndefined();
    expect(cfg.responseMimeType).toBe('application/json');
    expect(cfg.responseSchema).toEqual({
      type: 'OBJECT',
      properties: { name: { type: 'STRING' }, servings: { type: 'INTEGER', minimum: 1 }, note: { type: 'STRING', nullable: true } },
      propertyOrdering: ['name', 'servings', 'note'],
      required: ['name', 'servings'],
    });
    expect(logs.some((l) => l.level === 'warn' && l.obj.to === 'openapi')).toBe(true);

    // Appel suivant (autre label) : directement en responseSchema.
    await client.generateJson({ label: 'b', parts: 'p', schema: RecipeSchema });
    expect(calls).toHaveLength(3);
    expect(calls[2].body.generationConfig.responseSchema).toBeDefined();
    expect(calls[2].body.generationConfig.responseJsonSchema).toBeUndefined();
  });

  it('thinking « low » : thinkingConfig envoyé, puis abandonné si l’API le refuse', async () => {
    const { fetchImpl, calls } = fakeFetch([
      apiError(400, 'Invalid JSON payload received. Unknown name "thinkingLevel" at \'generation_config.thinking_config\': Cannot find field.', 'INVALID_ARGUMENT'),
      textReply('{"name":"Pot-au-feu","servings":6}'),
      textReply('{"name":"Blanquette","servings":6}'),
    ]);
    const { client } = makeClient(fetchImpl);
    expect(await client.generateJson({ label: 'week.generate', parts: 'Menu', schema: RecipeSchema, validate: Recipe.parse, thinking: 'low' })).toEqual({
      name: 'Pot-au-feu',
      servings: 6,
    });
    expect(calls[0].body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect(calls[1].body.generationConfig.thinkingConfig).toBeUndefined();
    await client.generateJson({ label: 'week.generate', parts: 'Menu', schema: RecipeSchema, thinking: 'low' });
    expect(calls[2].body.generationConfig.thinkingConfig).toBeUndefined();
  });

  it('Vertex AI : 400 générique « invalid argument » → repli de schéma (mémorisé pour le label)', async () => {
    const { fetchImpl, calls } = fakeFetch([
      apiError(400, 'Request contains an invalid argument.', 'INVALID_ARGUMENT'),
      textReply('{"name":"Pot-au-feu","servings":6}'),
      textReply('{"name":"Blanquette","servings":6}'),
      textReply('{"name":"Ratatouille","servings":4}'),
    ]);
    const { client } = makeClient(fetchImpl);
    expect(await client.generateJson({ label: 'week.generate', parts: 'Menu', schema: RecipeSchema, validate: Recipe.parse })).toEqual({ name: 'Pot-au-feu', servings: 6 });
    expect(calls[0].body.generationConfig.responseJsonSchema).toBeDefined();
    expect(calls[1].body.generationConfig.responseJsonSchema).toBeUndefined();
    expect(calls[1].body.generationConfig.responseSchema).toBeDefined();
    await client.generateJson({ label: 'week.generate', parts: 'Menu', schema: RecipeSchema });
    expect(calls[2].body.generationConfig.responseSchema).toBeDefined();
    await client.generateJson({ label: 'recipe.parse', parts: 'Recette', schema: RecipeSchema });
    expect(calls[3].body.generationConfig.responseJsonSchema).toBeDefined();
  });

  it('400 lié au média (mime) : pas de repli de schéma', async () => {
    const { fetchImpl, calls } = fakeFetch([apiError(400, 'Unsupported MIME type: audio/x-foo', 'INVALID_ARGUMENT')]);
    const { client } = makeClient(fetchImpl);
    await expect(client.generateJson({ label: 'recipe.parse', parts: 'Recette', schema: RecipeSchema })).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('se replie en dernier recours sans schéma (décrit dans le prompt)', async () => {
    const { fetchImpl, calls } = fakeFetch([
      apiError(400, 'Invalid JSON payload received. Unknown name "responseJsonSchema" at \'generation_config\': Cannot find field.', 'INVALID_ARGUMENT'),
      apiError(400, '* GenerateContentRequest.generation_config.response_schema.properties: should be non-empty for OBJECT type', 'INVALID_ARGUMENT'),
      textReply('Voici le JSON : {"name":"Pot-au-feu","servings":6}'),
      textReply('{"name":"Blanquette","servings":6}'),
      textReply('{"name":"Ratatouille","servings":4}'),
    ]);
    const { client } = makeClient(fetchImpl);

    expect(await client.generateJson({ label: 'week.generate', parts: 'Menu', schema: RecipeSchema, validate: Recipe.parse })).toEqual({
      name: 'Pot-au-feu',
      servings: 6,
    });
    expect(calls).toHaveLength(3);
    const cfg = calls[2].body.generationConfig;
    expect(cfg).toEqual({ responseMimeType: 'application/json' });
    const parts = calls[2].body.contents[0].parts;
    expect(parts[0]).toEqual({ text: 'Menu' });
    expect(parts.at(-1).text).toContain('JSON Schema');
    expect(parts.at(-1).text).toContain('"servings":{"type":"integer","minimum":1}');

    // Même label : directement sans schéma. Autre label : responseSchema (mémorisé pour le modèle).
    await client.generateJson({ label: 'week.generate', parts: 'Menu', schema: RecipeSchema });
    expect(calls[3].body.generationConfig).toEqual({ responseMimeType: 'application/json' });
    await client.generateJson({ label: 'recipe.parse', parts: 'Recette', schema: RecipeSchema });
    expect(calls[4].body.generationConfig.responseSchema).toBeDefined();
    expect(calls).toHaveLength(5);
  });

  it("ne confond pas une erreur 400 sans rapport avec le schéma avec un refus de schéma", async () => {
    const { fetchImpl, calls } = fakeFetch([apiError(400, 'The input token count (2000000) exceeds the maximum number of tokens allowed (1048576).', 'INVALID_ARGUMENT')]);
    const { client } = makeClient(fetchImpl);
    await expectGeminiError(client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema }), 'bad_request', /rejeté la demande/);
    expect(calls).toHaveLength(1);
  });
});

describe('generateJson — validation', () => {
  it("réessaie une fois en signalant l'erreur de validation au modèle", async () => {
    const { fetchImpl, calls } = fakeFetch([textReply('{"name":"Tarte","servings":"quatre"}'), textReply('{"name":"Tarte","servings":4}')]);
    const { client } = makeClient(fetchImpl);
    const result = await client.generateJson({ label: 'recipe.parse', parts: 'Une tarte', schema: RecipeSchema, validate: Recipe.parse });
    expect(result).toEqual({ name: 'Tarte', servings: 4 });
    expect(calls).toHaveLength(2);
    const parts = calls[1].body.contents[0].parts;
    expect(parts[0]).toEqual({ text: 'Une tarte' });
    const correction = parts.at(-1).text as string;
    expect(correction).toContain("n'a pas pu être utilisée");
    expect(correction).toContain('servings');
    expect(correction).toContain('"quatre"');
  });

  it('réessaie aussi si le JSON est illisible', async () => {
    const { fetchImpl, calls } = fakeFetch([textReply('{"name": "Tarte", '), textReply('{"name":"Tarte","servings":4}')]);
    const { client } = makeClient(fetchImpl);
    await client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema, validate: Recipe.parse });
    expect(calls[1].body.contents[0].parts.at(-1).text).toContain('JSON invalide');
  });

  it('abandonne avec une 503 claire si la sortie reste invalide', async () => {
    const { fetchImpl, calls } = fakeFetch([textReply('{"name":""}'), textReply('{"name":""}')]);
    const { client } = makeClient(fetchImpl);
    await expectGeminiError(
      client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema, validate: Recipe.parse }),
      'invalid_output',
      /inexploitable/,
    );
    expect(calls).toHaveLength(2);
  });
});

describe('réessais et erreurs HTTP', () => {
  it('429 puis succès : attend 1 s et réessaie', async () => {
    const { fetchImpl, calls } = fakeFetch([apiError(429, 'Resource has been exhausted', 'RESOURCE_EXHAUSTED'), textReply('{"name":"Soupe","servings":2}')]);
    const { client, sleeps } = makeClient(fetchImpl);
    expect(await client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema })).toEqual({ name: 'Soupe', servings: 2 });
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([1000]);
  });

  it('503 persistant : 2 réessais (1 s, 3 s) puis message « ne répond pas »', async () => {
    const unavailable = apiError(503, 'The model is overloaded. Please try again later.', 'UNAVAILABLE');
    const { fetchImpl, calls } = fakeFetch([unavailable, unavailable, unavailable]);
    const { client, sleeps } = makeClient(fetchImpl);
    await expectGeminiError(client.generateText({ label: 'x', parts: 'p' }), 'server', /^L'assistant IA ne répond pas/);
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([1000, 3000]);
  });

  it('erreur réseau puis succès', async () => {
    const { fetchImpl, calls } = fakeFetch([
      () => {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) });
      },
      textReply('Bonjour'),
    ]);
    const { client, sleeps } = makeClient(fetchImpl);
    expect(await client.generateText({ label: 'x', parts: 'p' })).toBe('Bonjour');
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([1000]);
  });

  it('429 avec un long délai demandé (quota épuisé) : pas de réessai, message « Quota dépassé »', async () => {
    const { fetchImpl, calls } = fakeFetch([
      apiError(429, 'You exceeded your current quota.', 'RESOURCE_EXHAUSTED', [
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '45s' },
      ]),
    ]);
    const { client, sleeps } = makeClient(fetchImpl);
    await expectGeminiError(client.generateText({ label: 'x', parts: 'p' }), 'quota', /Quota dépassé/);
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('respecte un court RetryInfo plus long que le backoff', async () => {
    const { fetchImpl } = fakeFetch([
      apiError(429, 'Slow down', 'RESOURCE_EXHAUSTED', [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '2.5s' }]),
      textReply('OK'),
    ]);
    const { client, sleeps } = makeClient(fetchImpl);
    await client.generateText({ label: 'x', parts: 'p' });
    expect(sleeps).toEqual([2500]);
  });

  it('délai dépassé : abandon via AbortController, sans réessai', async () => {
    const { fetchImpl, calls } = fakeFetch(
      (req) =>
        new Promise<Response>((_resolve, reject) => {
          req.signal?.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')));
        }),
    );
    const { client, sleeps } = makeClient(fetchImpl, { textTimeoutMs: 30 });
    await expectGeminiError(client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema }), 'timeout', /trop de temps/);
    expect(calls).toHaveLength(1);
    expect(calls[0].signal?.aborted).toBe(true);
    expect(sleeps).toEqual([]);
  });

  it('401/403 et clé invalide (400 API_KEY_INVALID) : « Clé API refusée », sans réessai', async () => {
    for (const handler of [
      apiError(401, 'Request had invalid authentication credentials.', 'UNAUTHENTICATED'),
      apiError(403, 'Method doesn\'t allow unregistered callers.', 'PERMISSION_DENIED'),
      apiError(400, 'API key not valid. Please pass a valid API key.', 'INVALID_ARGUMENT', [
        { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com' },
      ]),
    ]) {
      const { fetchImpl, calls } = fakeFetch([handler]);
      const { client, sleeps } = makeClient(fetchImpl);
      await expectGeminiError(client.generateJson({ label: 'x', parts: 'p', schema: RecipeSchema }), 'auth', /Clé API refusée/);
      expect(calls).toHaveLength(1);
      expect(sleeps).toEqual([]);
    }
  });

  it('404 : modèle introuvable, nommé dans le message', async () => {
    const { fetchImpl } = fakeFetch([apiError(404, 'models/gemini-9 is not found for API version v1beta', 'NOT_FOUND')]);
    const { client } = makeClient(fetchImpl, { model: 'gemini-9' });
    await expectGeminiError(client.generateText({ label: 'x', parts: 'p' }), 'model_not_found', /gemini-9/);
  });

  it('ne journalise jamais la clé API', async () => {
    const { fetchImpl } = fakeFetch([apiError(400, `API key not valid: ${KEY}`, 'INVALID_ARGUMENT')]);
    const { client, logs } = makeClient(fetchImpl);
    await expectGeminiError(client.generateText({ label: 'x', parts: 'p' }), 'auth');
    const errorLog = logs.find((l) => l.level === 'error');
    expect(errorLog?.obj).toMatchObject({ label: 'x', model: 'gemini-3.5-flash', reason: 'auth', status: 400 });
    expect(JSON.stringify(logs)).not.toContain(KEY);
  });

  it('rejette une demande vide sans appeler l’API', async () => {
    const { fetchImpl, calls } = fakeFetch([]);
    const { client } = makeClient(fetchImpl);
    await expectGeminiError(client.generateText({ label: 'x', parts: [{ text: '  ' }] }), 'bad_request');
    expect(calls).toHaveLength(0);
  });
});

describe('generateText', () => {
  it('concatène le texte (hors pensées), sans generationConfig par défaut', async () => {
    const { fetchImpl, calls } = fakeFetch([() => candidate([{ text: 'brouillon', thought: true }, { text: ' Bonjour ' }, { text: 'la famille ! ' }])]);
    const { client } = makeClient(fetchImpl);
    expect(await client.generateText({ label: 'x', system: 'Sois bref.', parts: 'Salue' })).toBe('Bonjour la famille !');
    expect(calls[0].body).toEqual({
      systemInstruction: { parts: [{ text: 'Sois bref.' }] },
      contents: [{ role: 'user', parts: [{ text: 'Salue' }] }],
    });
  });

  it('réponse vide : 503 « réponse vide »', async () => {
    const { fetchImpl } = fakeFetch([() => candidate([{ text: '' }])]);
    const { client } = makeClient(fetchImpl);
    await expectGeminiError(client.generateText({ label: 'x', parts: 'p' }), 'empty', /vide/);
  });
});

describe('generateImage', () => {
  it("envoie responseModalities + imageConfig et renvoie l'image finale (pas la « pensée »)", async () => {
    const { fetchImpl, calls } = fakeFetch([
      () =>
        candidate([
          { text: 'Voici une photo appétissante.' },
          { inlineData: { mimeType: 'image/jpeg', data: Buffer.from('brouillon').toString('base64') }, thought: true },
          { inlineData: { mimeType: 'image/png', data: PNG_B64 } },
        ]),
    ]);
    const { client } = makeClient(fetchImpl);
    const img = await client.generateImage({ label: 'recipe.image', prompt: 'Photo d’un gratin dauphinois', aspectRatio: '4:3' });
    expect(img.mimeType).toBe('image/png');
    expect(img.data.equals(Buffer.from(PNG_B64, 'base64'))).toBe(true);
    expect(calls[0].url).toBe(`${BASE}/models/gemini-2.5-flash-image:generateContent`);
    expect(calls[0].headers['x-goog-api-key']).toBe(KEY);
    expect(calls[0].body).toEqual({
      contents: [{ role: 'user', parts: [{ text: expect.stringMatching(/^Photo d’un gratin dauphinois\n\nIMPÉRATIF : réponds directement par l'IMAGE/) }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '4:3' } },
    });
  });

  it('se replie sans imageConfig si refusé (et le mémorise)', async () => {
    const { fetchImpl, calls } = fakeFetch([
      apiError(400, 'Invalid JSON payload received. Unknown name "imageConfig" at \'generation_config\': Cannot find field.', 'INVALID_ARGUMENT'),
      () => candidate([{ inline_data: { mime_type: 'image/png', data: PNG_B64 } }]),
      () => candidate([{ inlineData: { mimeType: 'image/png', data: PNG_B64 } }]),
    ]);
    const { client } = makeClient(fetchImpl);
    const img = await client.generateImage({ label: 'recipe.image', prompt: 'Une salade', aspectRatio: '1:1' });
    expect(img.data.length).toBeGreaterThan(0);
    expect(calls[1].body.generationConfig).toEqual({ responseModalities: ['TEXT', 'IMAGE'] });
    expect(calls[1].body.contents[0].parts[0].text).toContain("Format de l'image : 1:1");

    await client.generateImage({ label: 'recipe.image', prompt: 'Une soupe', aspectRatio: '1:1' });
    expect(calls).toHaveLength(3);
    expect(calls[2].body.generationConfig).not.toHaveProperty('imageConfig');
  });

  it("réessaie (3 essais) quand le modèle ne renvoie que du texte, puis échoue clairement", async () => {
    const ok = fakeFetch([textReply('Quel style de photo voulez-vous ?'), () => candidate([{ inlineData: { mimeType: 'image/png', data: PNG_B64 } }])]);
    const img = await makeClient(ok.fetchImpl).client.generateImage({ label: 'recipe.image', prompt: 'Un gâteau' });
    expect(img.mimeType).toBe('image/png');
    expect(ok.calls[0].body.generationConfig).toEqual({ responseModalities: ['TEXT', 'IMAGE'] });
    expect(ok.calls[1].body.contents[0].parts[0].text).toContain('Génère directement');

    const ko = fakeFetch([textReply('Non.'), textReply('Toujours non.'), textReply('Encore non.')]);
    await expectGeminiError(makeClient(ko.fetchImpl).client.generateImage({ label: 'recipe.image', prompt: 'Un gâteau' }), 'no_image', /pas renvoyé d'image/);
  });

  it('image bloquée (IMAGE_SAFETY) : erreur filtre de sécurité', async () => {
    const { fetchImpl } = fakeFetch([() => candidate([], 'IMAGE_SAFETY')]);
    await expectGeminiError(makeClient(fetchImpl).client.generateImage({ label: 'recipe.image', prompt: 'x' }), 'blocked');
  });
});

describe('check', () => {
  it('appel texte « Réponds uniquement OK » + vérification du modèle d’image', async () => {
    const { fetchImpl, calls } = fakeFetch((req) =>
      req.method === 'GET' ? json({ name: 'models/gemini-2.5-flash-image' }) : candidate([{ text: 'OK' }]),
    );
    const { client } = makeClient(fetchImpl);
    const res = await client.check();
    expect(res.ok).toBe(true);
    expect(res.message).toMatch(/^Gemini répond correctement \(modèle gemini-3\.5-flash, \d+\u00a0ms\)\.$/);
    expect(calls[0].body.contents[0].parts[0].text).toBe('Réponds uniquement OK');
    expect(calls[1]).toMatchObject({ method: 'GET', url: `${BASE}/models/gemini-2.5-flash-image` });
    expect(calls[1].headers['x-goog-api-key']).toBe(KEY);
  });

  it('signale un modèle d’image introuvable sans invalider le test', async () => {
    const { fetchImpl } = fakeFetch((req) => (req.method === 'GET' ? apiError(404, 'not found', 'NOT_FOUND')() : candidate([{ text: 'OK' }])));
    const res = await makeClient(fetchImpl).client.check();
    expect(res.ok).toBe(true);
    expect(res.message).toContain('gemini-2.5-flash-image');
    expect(res.message).toContain('introuvable');
  });

  it('clé refusée : ok=false avec message clair', async () => {
    const { fetchImpl, calls } = fakeFetch([apiError(403, 'Permission denied', 'PERMISSION_DENIED')]);
    const res = await makeClient(fetchImpl).client.check();
    expect(res).toEqual({ ok: false, message: expect.stringContaining('Clé API refusée') });
    expect(calls).toHaveLength(1);
  });
});

describe('createRestGemini', () => {
  it('expose configured/model/imageModel et exige une clé', () => {
    const { client } = makeClient(fakeFetch([]).fetchImpl, { model: 'models/gemini-3.5-flash' });
    expect(client.configured).toBe(true);
    expect(client.model).toBe('gemini-3.5-flash');
    expect(client.imageModel).toBe('gemini-2.5-flash-image');
    expect(() => createRestGemini({ apiKey: '  ', model: 'm', imageModel: 'i' })).toThrow(/clé API manquante/);
  });
});

describe('parseJsonText / stripJsonFences', () => {
  it('tolère clôtures, BOM et texte autour du JSON', () => {
    expect(stripJsonFences('```\n[1,2]\n```')).toBe('[1,2]');
    expect(stripJsonFences('\uFEFF  {"a":1} ')).toBe('{"a":1}');
    expect(parseJsonText('```JSON\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonText('Voici :\n```json\n{"a":[1]}\n```\nBon appétit !')).toEqual({ a: [1] });
    expect(parseJsonText('Résultat : [{"a":1}] fin')).toEqual([{ a: 1 }]);
    expect(() => parseJsonText('pas de JSON ici')).toThrow(/JSON invalide/);
  });
});

describe('échéance globale par appel (deadlineMs)', () => {
  const slowFetch = () => {
    let calls = 0;
    const fetchImpl = ((_url: string, init?: RequestInit) => {
      calls++;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Opération interrompue', 'AbortError')));
      });
    }) as typeof fetch;
    return { fetchImpl, calls: () => calls };
  };

  it('une réponse trop lente est interrompue à l’échéance : 503 timeout', async () => {
    const slow = slowFetch();
    const { client } = makeClient(slow.fetchImpl, { textTimeoutMs: 60_000 });
    const started = Date.now();
    const err = await client.generateJson({ label: 'week.generate', parts: 'x', schema: RecipeSchema, deadlineMs: 150 }).catch((e) => e);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 503, code: 'gemini_unavailable', details: { reason: 'timeout' } });
    expect((err as Error).message).toBe("L'assistant IA met trop de temps à répondre. Réessayez dans un instant.");
    expect(slow.calls()).toBe(1);
    // generateText aussi.
    const t = await client.generateText({ label: 'ai.text', parts: 'x', deadlineMs: 100 }).catch((e) => e);
    expect(t).toMatchObject({ status: 503, details: { reason: 'timeout' } });
  });

  it('pas de nouvel essai qui dépasserait l’échéance (réessais et correction compris)', async () => {
    let clock = 0;
    const server = () => {
      clock += 50_000; // chaque réponse « prend » 50 s
      return apiError(503, 'Service indisponible', 'UNAVAILABLE')();
    };
    const { fetchImpl, calls } = fakeFetch(server);
    const { client } = makeClient(fetchImpl, { now: () => clock, sleep: async (ms) => void (clock += ms) });
    const err = await client.generateJson({ label: 'x', parts: 'x', schema: RecipeSchema }).catch((e) => e);
    expect(err).toMatchObject({ status: 503, details: { reason: 'server' } });
    // Échéance par défaut de 90 s : un seul réessai (50 s + 1 s + 50 s), pas de troisième essai.
    expect(calls).toHaveLength(2);

    // Sortie invalide puis échéance dépassée : la demande de correction n'est pas envoyée.
    clock = 0;
    const invalid = fakeFetch(() => {
      clock += 95_000;
      return textReply('pas du JSON')();
    });
    const c2 = makeClient(invalid.fetchImpl, { now: () => clock }).client;
    const e2 = await c2.generateJson({ label: 'x', parts: 'x', schema: RecipeSchema, validate: (v) => z.object({ name: z.string() }).parse(v) }).catch((e) => e);
    expect(e2).toMatchObject({ status: 503, details: { reason: 'timeout' } });
    expect(invalid.calls).toHaveLength(1);
  });

  it('dans les temps : comportement inchangé', async () => {
    const { fetchImpl } = fakeFetch([textReply('{"name":"Soupe","servings":2}')]);
    const { client } = makeClient(fetchImpl);
    await expect(client.generateJson({ label: 'x', parts: 'x', schema: RecipeSchema, deadlineMs: 5_000 })).resolves.toEqual({ name: 'Soupe', servings: 2 });
  });
});

describe('thinkingConfigFor', () => {
  it('Gemini 3.x : thinkingLevel ; 2.5 flash : petit budget ; autres : rien', async () => {
    const { thinkingConfigFor } = await import('./rest');
    expect(thinkingConfigFor('gemini-3.5-flash', 'low')).toEqual({ thinkingLevel: 'low' });
    expect(thinkingConfigFor('publishers/google/models/gemini-3-pro', 'low')).toEqual({ thinkingLevel: 'low' });
    expect(thinkingConfigFor('gemini-2.5-flash', 'low')).toEqual({ thinkingBudget: 1024 });
    expect(thinkingConfigFor('gemini-2.0-flash', 'low')).toBeNull();
  });
});
