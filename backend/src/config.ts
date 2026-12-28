import path from 'node:path';

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  port: number;
  host: string;
  databaseUrl: string;
  jwtSecret: string;
  /** Cookie `Secure` (true derrière HTTPS en production). */
  cookieSecure: boolean;
  /** Répertoire des photos de recettes (créé au démarrage). */
  mediaDir: string;
  publicUrl: string;
  geminiApiKey: string | null;
  geminiModel: string;
  geminiImageModel: string;
  /** Modèle de repli si GEMINI_MODEL est introuvable (404). */
  geminiFallbackModel: string | null;
  /**
   * Vertex AI (compte de service Google) : utilisé quand GEMINI_API_KEY est vide et que
   * GEMINI_VERTEX_SA_PATH pointe vers un fichier JSON de compte de service.
   */
  geminiVertex: { saPath: string; project: string | null; location: string } | null;
  /** User-Agent envoyé à Open Food Facts (générique, sans donnée personnelle). */
  offUserAgent: string;
  logLevel: string;
  version: string;
}

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = (env.NODE_ENV === 'production' || env.NODE_ENV === 'test' ? env.NODE_ENV : 'development') as AppConfig['nodeEnv'];
  const jwtSecret = env.KOURSES_JWT_SECRET ?? (nodeEnv === 'production' ? '' : 'dev-secret-dev-secret-dev-secret-dev-secret');
  if (jwtSecret.length < 32) {
    throw new Error('KOURSES_JWT_SECRET doit faire au moins 32 caractères.');
  }
  const databaseUrl = env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/kourses';
  return {
    nodeEnv,
    port: Number(env.KOURSES_PORT ?? 8081),
    host: env.KOURSES_HOST ?? '127.0.0.1',
    databaseUrl,
    jwtSecret,
    cookieSecure: bool(env.KOURSES_COOKIE_SECURE, nodeEnv === 'production'),
    mediaDir: path.resolve(env.KOURSES_MEDIA_DIR ?? './media'),
    publicUrl: env.KOURSES_PUBLIC_URL ?? 'http://localhost:5173',
    geminiApiKey: env.GEMINI_API_KEY ? env.GEMINI_API_KEY : null,
    geminiModel: env.GEMINI_MODEL || 'gemini-3.5-flash',
    geminiImageModel: env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image',
    geminiFallbackModel: env.GEMINI_FALLBACK_MODEL === 'none' ? null : env.GEMINI_FALLBACK_MODEL || 'gemini-2.5-flash',
    geminiVertex: env.GEMINI_VERTEX_SA_PATH
      ? {
          saPath: path.resolve(env.GEMINI_VERTEX_SA_PATH),
          project: env.GEMINI_VERTEX_PROJECT || null,
          location: env.GEMINI_VERTEX_LOCATION || 'global',
        }
      : null,
    offUserAgent: env.KOURSES_OFF_USER_AGENT || 'Kourses/1.0 (application familiale privee)',
    logLevel: env.LOG_LEVEL ?? (nodeEnv === 'test' ? 'silent' : 'info'),
    version: env.KOURSES_VERSION ?? '1.0.0',
  };
}
