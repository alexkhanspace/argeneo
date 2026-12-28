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
    offUserAgent: env.KOURSES_OFF_USER_AGENT || 'Kourses/1.0 (application familiale privee)',
    logLevel: env.LOG_LEVEL ?? (nodeEnv === 'test' ? 'silent' : 'info'),
    version: env.KOURSES_VERSION ?? '1.0.0',
  };
}
