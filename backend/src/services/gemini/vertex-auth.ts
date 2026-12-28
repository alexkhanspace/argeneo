/**
 * Authentification Vertex AI par compte de service Google (fichier JSON), sans SDK :
 * JWT signé RS256 échangé contre un jeton OAuth2 (scope cloud-platform), mis en cache
 * jusqu'à 5 minutes avant son expiration.
 *
 * Kourses réutilise sur le serveur le compte de service déjà utilisé par Argeneo
 * (copié par deploy/provision.sh dans /etc/kourses/gemini-sa.json).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

export interface TokenProvider {
  getToken(): Promise<string>;
  /** Oublie le jeton en cache (après un 401). */
  invalidate(): void;
}

export class VertexAuthError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'VertexAuthError';
  }
}

const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';

/** Lit et vérifie un fichier de compte de service ; lève une erreur claire sinon. */
export function loadServiceAccount(filePath: string): ServiceAccountKey {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    throw new Error(`Compte de service illisible (${filePath}) : ${(err as Error).message}`);
  }
  let parsed: Partial<ServiceAccountKey> & { type?: string };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Compte de service invalide (${filePath}) : JSON attendu.`);
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error(`Compte de service incomplet (${filePath}) : client_email et private_key requis.`);
  }
  return {
    client_email: parsed.client_email,
    private_key: parsed.private_key,
    project_id: parsed.project_id,
    token_uri: parsed.token_uri,
  };
}

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');

/** JWT d'assertion (RFC 7523) signé avec la clé privée du compte de service. */
export function signServiceAccountJwt(sa: ServiceAccountKey, nowSeconds: number): string {
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: sa.client_email,
    scope: SCOPE,
    aud: sa.token_uri || DEFAULT_TOKEN_URI,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key);
  return `${unsigned}.${b64url(signature)}`;
}

export function createServiceAccountTokenProvider(
  sa: ServiceAccountKey,
  opts: { fetchImpl?: typeof fetch; now?: () => number; timeoutMs?: number } = {},
): TokenProvider {
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = opts.now ?? (() => Date.now());
  const timeoutMs = opts.timeoutMs ?? 20_000;
  let cached: { token: string; expiresAt: number } | null = null;
  let inflight: Promise<string> | null = null;

  async function fetchToken(): Promise<string> {
    const assertion = signServiceAccountJwt(sa, Math.floor(now() / 1000));
    const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    let raw: string;
    try {
      res = await fetchImpl(sa.token_uri || DEFAULT_TOKEN_URI, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      });
      raw = await res.text();
    } catch (err) {
      throw new VertexAuthError(`Échange du jeton Google impossible : ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    let data: { access_token?: string; expires_in?: number; error?: string; error_description?: string } = {};
    try {
      data = JSON.parse(raw);
    } catch {
      /* réponse non JSON */
    }
    if (!res.ok || !data.access_token) {
      const detail = data.error_description || data.error || raw.slice(0, 200);
      throw new VertexAuthError(`Jeton Google refusé (HTTP ${res.status}) : ${detail}`, res.status);
    }
    const ttlMs = Math.max(60, Number(data.expires_in ?? 3600)) * 1000;
    cached = { token: data.access_token, expiresAt: now() + ttlMs - 5 * 60_000 };
    return data.access_token;
  }

  return {
    async getToken() {
      if (cached && now() < cached.expiresAt) return cached.token;
      if (!inflight) inflight = fetchToken().finally(() => (inflight = null));
      return inflight;
    },
    invalidate() {
      cached = null;
    },
  };
}
