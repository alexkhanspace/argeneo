import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config';
import { bootstrapGemini } from './bootstrap';
import { getGemini } from './index';
import { RestGeminiClient, silentGeminiLogger } from './rest';

describe('bootstrapGemini', () => {
  it('installe le client REST quand GEMINI_API_KEY est défini', () => {
    const config = loadConfig({ NODE_ENV: 'test', GEMINI_API_KEY: 'cle-de-test', GEMINI_MODEL: 'gemini-3.5-pro', LOG_LEVEL: 'silent' });
    const client = bootstrapGemini(config, silentGeminiLogger);
    expect(client).toBeInstanceOf(RestGeminiClient);
    expect(getGemini()).toBe(client);
    expect(client.configured).toBe(true);
    expect(client.model).toBe('gemini-3.5-pro');
    expect(client.imageModel).toBe('gemini-2.5-flash-image');
  });

  it('installe un client non configuré sans clé', async () => {
    const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const client = bootstrapGemini(config);
    expect(getGemini()).toBe(client);
    expect(client.configured).toBe(false);
    expect(client.model).toBe('gemini-3.5-flash');
    expect(await client.check()).toEqual({ ok: false, message: 'Clé GEMINI_API_KEY absente.' });
    await expect(client.generateText({ label: 'x', parts: 'p' })).rejects.toMatchObject({ status: 503, code: 'gemini_unavailable' });
  });
});
