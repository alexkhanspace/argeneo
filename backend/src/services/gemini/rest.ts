/**
 * Client Gemini réel (API REST v1beta, sans SDK) derrière le contrat `GeminiClient`.
 *
 *   const gemini = createRestGemini({ apiKey, model: 'gemini-3.5-flash', imageModel: 'gemini-2.5-flash-image' });
 *
 * Robustesse :
 * - sortie JSON : `responseJsonSchema` (JSON Schema), repli sur `responseSchema` (schéma
 *   OpenAPI converti par ./schema.ts) puis sans schéma (schéma décrit dans le prompt) si
 *   l'API refuse ; le mode qui fonctionne est mémorisé pour les appels suivants ;
 * - validation (`opts.validate`) : 1 réessai en signalant l'erreur au modèle ;
 * - 429/500/502/503/504 et erreurs réseau : 2 réessais avec attente (1 s puis 3 s) ;
 * - délai maximal par AbortController (60 s en texte, 120 s en image) ;
 * - échéance globale par appel texte/JSON (`deadlineMs`, défaut 90 s) couvrant réessais, correction de
 *   la sortie et replis de schéma : chaque requête est bornée au temps restant, aucun réessai n'est
 *   tenté s'il ne reste plus assez de temps (échec `timeout`) — l'appelant peut se replier avant le
 *   délai de nginx (120 s) ;
 * - toute erreur finale devient une HttpError 503 `gemini_unavailable` avec un message
 *   français utile et `details.reason` (voir GeminiFailureReason), et un log serveur détaillé
 *   (la clé API n'est jamais journalisée).
 *
 * Pas de température ni de configuration « thinking » par défaut : les modèles Gemini 3.x
 * recommandent leurs valeurs par défaut. Les parts marquées `thought: true` sont ignorées.
 */
import { ZodError } from 'zod';
import type { AiFailureReason } from '@shared/api-types';
import { HttpError } from '../../lib/errors';
import type {
  GeminiClient,
  GeminiPart,
  GeneratedImage,
  GenerateImageOptions,
  GenerateJsonOptions,
  GenerateTextOptions,
  JsonSchema,
} from './index';
import { describeSchemaForPrompt, toGeminiSchema, toResponseJsonSchema, withoutLengthLimits } from './schema';
import { VertexAuthError, type TokenProvider } from './vertex-auth';

export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

// --- Journalisation ------------------------------------------------------------

export type GeminiLogFn = (obj: Record<string, unknown>, msg: string) => void;

/** Interface minimale compatible avec pino / le logger Fastify. */
export interface GeminiLogger {
  debug: GeminiLogFn;
  info: GeminiLogFn;
  warn: GeminiLogFn;
  error: GeminiLogFn;
}

const noop: GeminiLogFn = () => undefined;
export const silentGeminiLogger: GeminiLogger = { debug: noop, info: noop, warn: noop, error: noop };

const LEVELS: Record<string, number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 };

/**
 * Logger JSON sur la sortie standard, au format des lignes pino (même rendu que les logs
 * Fastify dans journald). `level` = niveau minimal (`silent` pour tout couper).
 */
export function createConsoleGeminiLogger(level = 'info'): GeminiLogger {
  const threshold = LEVELS[level] ?? (level === 'silent' ? Number.POSITIVE_INFINITY : LEVELS.info);
  const make =
    (name: keyof GeminiLogger): GeminiLogFn =>
    (obj, msg) => {
      const lvl = LEVELS[name];
      if (lvl < threshold) return;
      process.stdout.write(`${JSON.stringify({ level: lvl, time: Date.now(), name: 'gemini', ...obj, msg })}\n`);
    };
  return { debug: make('debug'), info: make('info'), warn: make('warn'), error: make('error') };
}

// --- Erreurs -------------------------------------------------------------------

/** Cause d'échec exposée au front dans `error.details.reason` (503 gemini_unavailable). */
export type GeminiFailureReason = AiFailureReason;

interface GeminiErrorInfo {
  status?: number;
  googleStatus?: string;
  googleReason?: string;
  /** Message brut renvoyé par l'API (pour les logs et la détection des replis). */
  apiMessage?: string;
  retryAfterMs?: number;
  finishReason?: string;
}

export class GeminiApiError extends Error {
  constructor(
    readonly reason: GeminiFailureReason,
    message: string,
    readonly info: GeminiErrorInfo = {},
  ) {
    super(message);
    this.name = 'GeminiApiError';
  }

  /** Erreur temporaire : un nouvel essai a des chances d'aboutir. */
  get retryable(): boolean {
    if (this.reason === 'network') return true;
    return this.info.status !== undefined && RETRYABLE_STATUS.has(this.info.status);
  }
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

const NBSP = '\u00a0';

function userMessage(reason: GeminiFailureReason, model: string): string {
  switch (reason) {
    case 'auth':
      return `Clé API refusée par Gemini${NBSP}: vérifiez la variable GEMINI_API_KEY du serveur.`;
    case 'quota':
      return `Quota dépassé pour l'assistant IA${NBSP}: trop de demandes pour le moment, réessayez dans quelques minutes.`;
    case 'model_not_found':
      return `Modèle Gemini «${NBSP}${model}${NBSP}» introuvable${NBSP}: vérifiez GEMINI_MODEL et GEMINI_IMAGE_MODEL.`;
    case 'precondition':
      return `Le service Gemini refuse les demandes de ce serveur (facturation ou région non prise en charge)${NBSP}: vérifiez le projet Google associé à la clé.`;
    case 'bad_request':
      return "L'assistant IA a rejeté la demande. Réessayez ou passez en saisie manuelle.";
    case 'server':
      return "L'assistant IA ne répond pas pour le moment (service Gemini indisponible). Réessayez dans quelques instants.";
    case 'network':
      return "L'assistant IA ne répond pas (service Gemini injoignable depuis le serveur). Réessayez dans quelques instants.";
    case 'timeout':
      return "L'assistant IA met trop de temps à répondre. Réessayez dans un instant.";
    case 'blocked':
      return "L'assistant IA a refusé de traiter cette demande (filtre de sécurité). Reformulez-la.";
    case 'recitation':
      return "L'assistant IA n'a pas pu formuler de réponse originale. Réessayez en reformulant.";
    case 'empty':
      return "L'assistant IA a renvoyé une réponse vide. Réessayez dans un instant.";
    case 'invalid_output':
      return "L'assistant IA a renvoyé une réponse inexploitable. Réessayez ou passez en saisie manuelle.";
    case 'no_image':
      return "L'assistant IA n'a pas renvoyé d'image. Réessayez dans un instant.";
  }
}

interface GoogleErrorBody {
  message?: string;
  status?: string;
  reason?: string;
  retryDelayMs?: number;
}

function parseDuration(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(value.trim());
  return m ? Math.round(Number(m[1]) * 1000) : undefined;
}

/** Lit `{ error: { message, status, details[] } }` (éventuellement enveloppé dans un tableau). */
function parseGoogleError(raw: string): GoogleErrorBody {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (Array.isArray(parsed)) parsed = parsed[0];
  const err = (parsed as { error?: Record<string, unknown> } | null)?.error;
  if (!err || typeof err !== 'object') return {};
  const out: GoogleErrorBody = {
    message: typeof err.message === 'string' ? err.message : undefined,
    status: typeof err.status === 'string' ? err.status : undefined,
  };
  if (Array.isArray(err.details)) {
    for (const d of err.details as Record<string, unknown>[]) {
      if (!d || typeof d !== 'object') continue;
      if (typeof d.reason === 'string' && !out.reason) out.reason = d.reason;
      const delay = parseDuration(d.retryDelay);
      if (delay !== undefined) out.retryDelayMs = delay;
    }
  }
  return out;
}

function parseRetryAfterHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

function httpFailure(status: number, raw: string, retryAfterHeader: string | null): GeminiApiError {
  const g = parseGoogleError(raw);
  const apiMessage = (g.message ?? raw.slice(0, 300)).trim() || `HTTP ${status}`;
  let reason: GeminiFailureReason;
  if (
    status === 401 ||
    status === 403 ||
    g.reason === 'API_KEY_INVALID' ||
    g.reason === 'API_KEY_EXPIRED' ||
    /api key (not valid|invalid|expired)/i.test(apiMessage)
  ) {
    reason = 'auth';
  } else if (status === 429) reason = 'quota';
  else if (status === 404) reason = 'model_not_found';
  else if (status >= 500) reason = 'server';
  else if (g.status === 'FAILED_PRECONDITION' || /location is not supported|enable billing/i.test(apiMessage)) reason = 'precondition';
  else reason = 'bad_request';
  return new GeminiApiError(reason, `HTTP ${status}${g.status ? ` ${g.status}` : ''} : ${apiMessage}`, {
    status,
    googleStatus: g.status,
    googleReason: g.reason,
    apiMessage,
    retryAfterMs: g.retryDelayMs ?? parseRetryAfterHeader(retryAfterHeader),
  });
}

// --- Types de l'API REST ---------------------------------------------------------

interface ApiInlineData {
  mimeType?: string;
  mime_type?: string;
  data?: string;
}

interface ApiPart {
  text?: string;
  thought?: boolean;
  inlineData?: ApiInlineData;
  inline_data?: ApiInlineData;
}

interface ApiContent {
  role: 'user' | 'model';
  parts: ApiPart[];
}

interface ApiRequest {
  systemInstruction?: { parts: { text: string }[] };
  contents: ApiContent[];
  generationConfig?: Record<string, unknown>;
}

interface ApiCandidate {
  content?: { parts?: ApiPart[] };
  finishReason?: string;
  finishMessage?: string;
}

interface ApiResponse {
  candidates?: ApiCandidate[];
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
  modelVersion?: string;
}

const BLOCK_FINISH = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY', 'IMAGE_PROHIBITED_CONTENT']);
const RECITATION_FINISH = new Set(['RECITATION', 'IMAGE_RECITATION']);

function assertNotBlocked(resp: ApiResponse): ApiCandidate | undefined {
  const block = resp.promptFeedback?.blockReason;
  if (block && block !== 'BLOCK_REASON_UNSPECIFIED') {
    throw new GeminiApiError('blocked', `Demande bloquée (promptFeedback.blockReason = ${block})`, { finishReason: block });
  }
  const cand = resp.candidates?.[0];
  const finish = cand?.finishReason;
  if (finish && BLOCK_FINISH.has(finish)) {
    throw new GeminiApiError('blocked', `Réponse bloquée (finishReason = ${finish})`, { finishReason: finish });
  }
  if (finish && RECITATION_FINISH.has(finish)) {
    throw new GeminiApiError('recitation', `Réponse interrompue (finishReason = ${finish})`, { finishReason: finish });
  }
  return cand;
}

/** Concatène les parts texte de la première candidate (hors « pensées »). */
function readText(resp: ApiResponse): { text: string; finishReason?: string } {
  const cand = assertNotBlocked(resp);
  const parts = cand?.content?.parts ?? [];
  const text = parts
    .filter((p) => typeof p.text === 'string' && p.thought !== true)
    .map((p) => p.text as string)
    .join('');
  if (!text.trim()) {
    const finish = cand?.finishReason;
    if (finish === 'MAX_TOKENS') {
      throw new GeminiApiError('invalid_output', 'Réponse vide : limite de longueur atteinte (MAX_TOKENS)', { finishReason: finish });
    }
    throw new GeminiApiError('empty', `Réponse sans texte (finishReason = ${finish ?? 'absent'})`, { finishReason: finish });
  }
  return { text, finishReason: cand?.finishReason };
}

function readImage(resp: ApiResponse): GeneratedImage | null {
  const cand = assertNotBlocked(resp);
  const images = (cand?.content?.parts ?? [])
    .map((p) => ({ thought: p.thought === true, data: p.inlineData ?? p.inline_data }))
    .filter((p) => {
      const mime = p.data?.mimeType ?? p.data?.mime_type ?? '';
      return mime.toLowerCase().startsWith('image/') && typeof p.data?.data === 'string' && p.data.data.length > 0;
    });
  // Les modèles « image » peuvent produire des images intermédiaires (thought) : on garde la finale.
  const chosen = images.find((p) => !p.thought);
  if (!chosen?.data) return null;
  const data = Buffer.from(chosen.data.data as string, 'base64');
  if (!data.length) return null;
  return { mimeType: (chosen.data.mimeType ?? chosen.data.mime_type ?? 'image/png').toLowerCase(), data };
}

function textExcerpt(resp: ApiResponse, max = 200): string {
  const parts = resp.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((p) => typeof p.text === 'string' && p.thought !== true)
    .map((p) => p.text)
    .join(' ')
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// --- Analyse du JSON renvoyé ------------------------------------------------------

/** Retire une éventuelle clôture Markdown (```json … ```) et le BOM. */
export function stripJsonFences(raw: string): string {
  const s = raw.replace(/^\uFEFF/, '').trim();
  const fence = /^```[\w-]*[ \t]*\r?\n?([\s\S]*?)\r?\n?[ \t]*```$/.exec(s);
  return fence ? fence[1].trim() : s;
}

/**
 * Analyse la sortie texte du modèle en JSON. Tolère une clôture Markdown et, en dernier
 * recours, du texte autour du JSON (premier bloc `{…}` ou `[…]`).
 */
export function parseJsonText(raw: string): unknown {
  const s = stripJsonFences(raw);
  try {
    return JSON.parse(s);
  } catch (first) {
    const inner = /```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/i.exec(s);
    if (inner) {
      try {
        return JSON.parse(inner[1]);
      } catch {
        // on tente l'extraction brute ci-dessous
      }
    }
    const start = s.search(/[{[]/);
    if (start >= 0) {
      const end = s.lastIndexOf(s[start] === '{' ? '}' : ']');
      if (end > start) {
        try {
          return JSON.parse(s.slice(start, end + 1));
        } catch {
          // échec définitif ci-dessous
        }
      }
    }
    throw new Error(`JSON invalide (${(first as Error).message})`);
  }
}

function describeValidationError(err: unknown): string {
  if (err instanceof ZodError) {
    return err.issues
      .slice(0, 8)
      .map((i) => `${i.path.length ? i.path.join('.') : 'racine'} : ${i.message}`)
      .join(' ; ');
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

// --- Client --------------------------------------------------------------------------

/** Accès via Vertex AI (Google Cloud) avec un compte de service, au lieu d'une clé API. */
export interface VertexOptions {
  project: string;
  /** Région (ex. us-central1) ou « global ». */
  location: string;
  tokenProvider: TokenProvider;
}

export interface RestGeminiOptions {
  /** Clé API Gemini (Google AI Studio). Ignorée si `vertex` est fourni. */
  apiKey?: string;
  /** Mode Vertex AI (compte de service). */
  vertex?: VertexOptions;
  /**
   * Modèle de repli si le modèle demandé est introuvable (404) — ex. gemini-2.5-flash quand
   * gemini-3.5-flash n'est pas encore ouvert sur le projet Vertex.
   */
  fallbackModel?: string;
  /** Modèle texte/JSON/audio (défaut de la config : gemini-3.5-flash). */
  model: string;
  /** Modèle de génération d'images (défaut de la config : gemini-2.5-flash-image). */
  imageModel: string;
  /** fetch injectable (tests). Défaut : fetch global de Node. */
  fetchImpl?: typeof fetch;
  logger?: GeminiLogger;
  /** Racine de l'API (défaut : https://generativelanguage.googleapis.com/v1beta). */
  baseUrl?: string;
  /** Délai maximal d'un appel texte/JSON (défaut 60 s). */
  textTimeoutMs?: number;
  /** Délai maximal d'un appel image (défaut 120 s). */
  imageTimeoutMs?: number;
  /** Attentes avant chaque nouvel essai sur erreur temporaire (défaut [1000, 3000]). */
  retryDelaysMs?: readonly number[];
  /** Au-delà de ce délai demandé par l'API (RetryInfo / Retry-After), on n'attend pas (défaut 10 s). */
  maxRetryAfterMs?: number;
  /** Attente injectable (tests). */
  sleep?: (ms: number) => Promise<void>;
  /** Échéance globale par défaut d'un appel texte/JSON (défaut 90 s, réessais compris). */
  defaultDeadlineMs?: number;
  /** Horloge injectable (tests). */
  now?: () => number;
}

/** Échéance globale par défaut d'un appel texte/JSON (le délai de nginx vers l'API est de 120 s). */
export const DEFAULT_DEADLINE_MS = 90_000;
/** En deçà de ce temps restant (1 s, ou 10 % d'une échéance courte), on ne tente plus de nouvelle requête. */
const MIN_ATTEMPT_MS = 1_000;

function minAttemptMs(call: { deadlineMs?: number }): number {
  return Math.min(MIN_ATTEMPT_MS, (call.deadlineMs ?? 0) / 10);
}

type SchemaMode = 'json' | 'openapi' | 'none';
const SCHEMA_MODES: readonly SchemaMode[] = ['json', 'openapi', 'none'];

interface CallInfo {
  label: string;
  model: string;
  timeoutMs: number;
  /** Échéance globale (horodatage ms), absente = pas d'échéance (images). */
  deadlineAt?: number;
  deadlineMs?: number;
}

const CHECK_PROMPT = 'Réponds uniquement OK';
const IMAGE_ONLY_DIRECTIVE = "IMPÉRATIF : réponds directement par l'IMAGE générée, ne réponds jamais par du texte.";

/** thinkingConfig selon la famille du modèle (null : rien à envoyer). */
export function thinkingConfigFor(model: string, level: 'low'): Record<string, unknown> | null {
  const m = model.replace(/^.*\//, '');
  if (/^gemini-[3-9]/.test(m)) return { thinkingLevel: level };
  if (/^gemini-2\.5-flash/.test(m)) return { thinkingBudget: 1024 };
  return null;
}

function normalizeModel(model: string): string {
  return model.trim().replace(/^models\//, '');
}

function toApiParts(parts: string | GeminiPart[]): ApiPart[] {
  const list: GeminiPart[] = typeof parts === 'string' ? [{ text: parts }] : parts;
  const out: ApiPart[] = [];
  for (const p of list) {
    if (typeof p.text === 'string' && p.text.trim()) out.push({ text: p.text });
    if (p.inlineData?.data) out.push({ inlineData: { mimeType: p.inlineData.mimeType, data: p.inlineData.data } });
  }
  return out;
}

function schemaInstruction(schema: JsonSchema): string {
  return (
    'Format de la réponse : réponds UNIQUEMENT avec du JSON valide (sans texte autour, sans bloc de code), ' +
    `conforme à ce JSON Schema :\n${describeSchemaForPrompt(schema)}`
  );
}

function correctionInstruction(error: string, previous: string): string {
  return (
    `Ta réponse précédente n'a pas pu être utilisée : ${truncate(error, 1200)}\n` +
    `Réponse précédente (extrait) :\n${truncate(previous, 1500)}\n` +
    'Renvoie la réponse complète corrigée, uniquement en JSON conforme au schéma demandé.'
  );
}

/** Le refus porte-t-il sur le champ de schéma lui-même (non reconnu par cette version de l'API) ? */
function isUnknownField(message: string, mode: SchemaMode): boolean {
  const field = mode === 'json' ? /response_?json_?schema/i : /response_?schema/i;
  return field.test(message) && /unknown name|cannot find field|unknown field|no such field/i.test(message);
}

export class RestGeminiClient implements GeminiClient {
  readonly configured = true;
  readonly model: string;
  readonly imageModel: string;

  private readonly apiKey: string | null;
  private readonly vertex: VertexOptions | null;
  private readonly fallbackModel: string | null;
  /** Vertex : région à utiliser par modèle (après un 404 dans la région configurée). */
  private readonly locationByModel = new Map<string, string>();
  /** Modèles introuvables redirigés vers le modèle de repli. */
  private readonly modelRedirect = new Map<string, string>();
  private readonly fetchImpl: typeof fetch;
  private readonly log: GeminiLogger;
  private readonly baseUrl: string;
  private readonly textTimeoutMs: number;
  private readonly imageTimeoutMs: number;
  private readonly retryDelays: readonly number[];
  private readonly maxRetryAfterMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly defaultDeadlineMs: number;
  private readonly now: () => number;

  /** Mode de schéma mémorisé par modèle (champ non reconnu par l'API). */
  private readonly modelSchemaMode = new Map<string, SchemaMode>();
  /** Mode de schéma mémorisé par modèle + label (schéma particulier refusé). */
  private readonly labelSchemaMode = new Map<string, SchemaMode>();
  /** Modèles d'image qui refusent `imageConfig`. */
  private readonly noImageConfig = new Set<string>();

  constructor(opts: RestGeminiOptions) {
    const apiKey = opts.apiKey?.trim() || null;
    if (!apiKey && !opts.vertex) throw new Error('createRestGemini : clé API manquante (ou configuration Vertex).');
    this.vertex = opts.vertex ?? null;
    this.apiKey = this.vertex ? null : apiKey;
    this.fallbackModel = opts.fallbackModel ? normalizeModel(opts.fallbackModel) : null;
    this.model = normalizeModel(opts.model);
    this.imageModel = normalizeModel(opts.imageModel);
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.log = opts.logger ?? silentGeminiLogger;
    this.baseUrl = (opts.baseUrl ?? GEMINI_API_BASE).replace(/\/+$/, '');
    this.textTimeoutMs = opts.textTimeoutMs ?? 60_000;
    this.imageTimeoutMs = opts.imageTimeoutMs ?? 120_000;
    this.retryDelays = opts.retryDelaysMs ?? [1000, 3000];
    this.maxRetryAfterMs = opts.maxRetryAfterMs ?? 10_000;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.defaultDeadlineMs = opts.defaultDeadlineMs ?? DEFAULT_DEADLINE_MS;
    this.now = opts.now ?? (() => Date.now());
  }

  /** Échéance d'un appel texte/JSON. */
  private deadline(deadlineMs: number | undefined): Pick<CallInfo, 'deadlineAt' | 'deadlineMs'> {
    const ms = deadlineMs != null && deadlineMs > 0 ? deadlineMs : this.defaultDeadlineMs;
    return { deadlineAt: this.now() + ms, deadlineMs: ms };
  }

  // --- API publique ---------------------------------------------------------------

  async generateJson<T = unknown>(opts: GenerateJsonOptions<T>): Promise<T> {
    const call: CallInfo = {
      label: opts.label,
      model: this.resolveModel(opts.model ?? this.model),
      timeoutMs: opts.timeoutMs ?? this.textTimeoutMs,
      ...this.deadline(opts.deadlineMs),
    };
    try {
      const parts = this.requireParts(opts.parts);
      let correction: string | null = null;
      for (let attempt = 1; ; attempt++) {
        let text: string;
        let finishReason: string | undefined;
        try {
          ({ text, finishReason } = await this.requestJson(call, opts, parts, correction));
        } catch (err) {
          // Réponse vide (souvent : budget de sortie consommé) : un réessai, comme pour un JSON invalide.
          const emptyOutput = err instanceof GeminiApiError && (err.reason === 'empty' || err.reason === 'invalid_output');
          if (!emptyOutput || attempt >= 2) throw err;
          this.log.warn({ label: call.label, model: call.model, attempt, detail: err.message }, 'gemini : réponse JSON vide');
          correction = 'Ta réponse précédente était vide. Réponds de façon concise, uniquement avec le JSON complet conforme au schéma demandé.';
          continue;
        }
        try {
          const value = parseJsonText(text);
          return opts.validate ? opts.validate(value) : (value as T);
        } catch (err) {
          let problem = describeValidationError(err);
          if (finishReason === 'MAX_TOKENS') problem = `réponse tronquée (limite de longueur atteinte) ; ${problem}`;
          this.log.warn(
            { label: call.label, model: call.model, attempt, finishReason, problem: this.redact(truncate(problem, 500)) },
            'gemini : réponse JSON invalide',
          );
          if (attempt >= 2) {
            throw new GeminiApiError('invalid_output', `Sortie toujours invalide après réessai : ${problem}`, { finishReason });
          }
          correction = correctionInstruction(problem, text);
        }
      }
    } catch (err) {
      throw this.fail(err, call);
    }
  }

  async generateText(opts: GenerateTextOptions): Promise<string> {
    const call: CallInfo = {
      label: opts.label,
      model: this.resolveModel(opts.model ?? this.model),
      timeoutMs: opts.timeoutMs ?? this.textTimeoutMs,
      ...this.deadline(opts.deadlineMs),
    };
    try {
      const body: ApiRequest = {
        ...this.systemInstruction(opts.system),
        contents: [{ role: 'user', parts: this.requireParts(opts.parts) }],
      };
      if (opts.temperature !== undefined) body.generationConfig = { temperature: opts.temperature };
      const resp = await this.post(call, body);
      const { text } = readText(resp);
      this.logSuccess(call, resp);
      return text.trim();
    } catch (err) {
      throw this.fail(err, call);
    }
  }

  async generateImage(opts: GenerateImageOptions): Promise<GeneratedImage> {
    const call: CallInfo = { label: opts.label, model: this.imageModel, timeoutMs: opts.timeoutMs ?? this.imageTimeoutMs };
    try {
      const basePrompt = opts.prompt.trim();
      if (!basePrompt) throw new GeminiApiError('bad_request', 'Description d’image vide');
      // Sans cette consigne finale, les modèles d'image répondent parfois par du texte.
      let prompt = `${basePrompt}\n\n${IMAGE_ONLY_DIRECTIVE}`;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const resp = await this.postImage(call, prompt, opts.aspectRatio);
        const image = readImage(resp);
        if (image) {
          this.logSuccess(call, resp, { bytes: image.data.length, mimeType: image.mimeType });
          return image;
        }
        this.log.warn(
          { label: call.label, model: call.model, attempt, finishReason: resp.candidates?.[0]?.finishReason, text: this.redact(textExcerpt(resp)) },
          "gemini : pas d'image dans la réponse",
        );
        prompt = `${basePrompt}\n\nGénère directement l'image demandée, sans répondre par du texte ni poser de question. ${IMAGE_ONLY_DIRECTIVE}`;
      }
      throw new GeminiApiError('no_image', "Aucune image renvoyée après réessai");
    } catch (err) {
      throw this.fail(err, call);
    }
  }

  async check(): Promise<{ ok: boolean; message: string }> {
    const started = Date.now();
    let reply: string;
    try {
      reply = await this.generateText({ label: 'ai.check', parts: CHECK_PROMPT, timeoutMs: Math.min(this.textTimeoutMs, 30_000) });
    } catch (err) {
      return { ok: false, message: err instanceof HttpError ? err.message : "L'assistant IA ne répond pas." };
    }
    const ms = Date.now() - started;
    let message = /\bok\b/i.test(reply)
      ? `Gemini répond correctement (modèle ${this.model}, ${ms}${NBSP}ms).`
      : `Gemini répond (modèle ${this.model}, ${ms}${NBSP}ms), mais de façon inattendue${NBSP}: «${NBSP}${truncate(reply, 80)}${NBSP}».`;
    const imageWarning = await this.probeImageModel();
    if (imageWarning) message = `${message} ${imageWarning}`;
    return { ok: true, message };
  }

  // --- JSON : replis de schéma ----------------------------------------------------

  private schemaModeFor(model: string, label: string): SchemaMode {
    const a = this.modelSchemaMode.get(model) ?? 'json';
    const b = this.labelSchemaMode.get(`${model}::${label}`) ?? 'json';
    return SCHEMA_MODES.indexOf(a) >= SCHEMA_MODES.indexOf(b) ? a : b;
  }

  private buildJsonBody<T>(opts: GenerateJsonOptions<T>, parts: ApiPart[], mode: SchemaMode, correction: string | null, model: string): ApiRequest {
    const userParts: ApiPart[] = [...parts];
    if (mode === 'none') userParts.push({ text: schemaInstruction(opts.schema) });
    if (correction) userParts.push({ text: correction });
    const generationConfig: Record<string, unknown> = { responseMimeType: 'application/json' };
    // Vertex AI refuse les limites de longueur (400 générique) : retirées, la validation les vérifie.
    const fit = <S>(x: S): S => (this.vertex ? withoutLengthLimits(x) : x);
    if (mode === 'json') generationConfig.responseJsonSchema = fit(toResponseJsonSchema(opts.schema));
    else if (mode === 'openapi') generationConfig.responseSchema = fit(toGeminiSchema(opts.schema));
    if (opts.temperature !== undefined) generationConfig.temperature = opts.temperature;
    const thinking = opts.thinking && !this.noThinkingConfig.has(model) ? thinkingConfigFor(model, opts.thinking) : null;
    if (thinking) generationConfig.thinkingConfig = thinking;
    return { ...this.systemInstruction(opts.system), contents: [{ role: 'user', parts: userParts }], generationConfig };
  }

  /** Modèles qui refusent thinkingConfig (400) : on n'en envoie plus. */
  private readonly noThinkingConfig = new Set<string>();

  private async requestJson<T>(
    call: CallInfo,
    opts: GenerateJsonOptions<T>,
    parts: ApiPart[],
    correction: string | null,
  ): Promise<{ text: string; finishReason?: string }> {
    let mode = this.schemaModeFor(call.model, call.label);
    for (;;) {
      let resp: ApiResponse;
      try {
        resp = await this.post(call, this.buildJsonBody(opts, parts, mode, correction, call.model));
      } catch (err) {
        const message = err instanceof GeminiApiError ? err.info.apiMessage ?? err.message : '';
        if (
          opts.thinking &&
          !this.noThinkingConfig.has(call.model) &&
          err instanceof GeminiApiError &&
          err.info.status === 400 &&
          /thinking/i.test(message)
        ) {
          this.noThinkingConfig.add(call.model);
          this.log.warn({ label: call.label, model: call.model, detail: this.redact(truncate(message, 300)) }, 'gemini : thinkingConfig refusé, repli sans');
          continue;
        }
        // Schéma refusé : message explicite (« schema ») ou 400 générique de Vertex AI (« Request contains
        // an invalid argument. ») sans autre cause identifiable (média, taille de la demande).
        const schemaRejected =
          err instanceof GeminiApiError &&
          err.info.status === 400 &&
          err.reason === 'bad_request' &&
          (/schema/i.test(message) || !/token|mime|inline_?data|audio|file|image|too (large|long)|exceeds/i.test(message));
        if (!schemaRejected || mode === 'none') throw err;
        const next = SCHEMA_MODES[SCHEMA_MODES.indexOf(mode) + 1];
        const scope = isUnknownField(message, mode) ? 'modèle' : 'label';
        if (scope === 'modèle') this.modelSchemaMode.set(call.model, next);
        else this.labelSchemaMode.set(`${call.model}::${call.label}`, next);
        this.log.warn(
          { label: call.label, model: call.model, from: mode, to: next, scope, detail: this.redact(truncate(message, 300)) },
          'gemini : schéma refusé par l’API, repli',
        );
        mode = next;
        continue;
      }
      const result = readText(resp);
      this.logSuccess(call, resp, { schemaMode: mode });
      return result;
    }
  }

  // --- Images ----------------------------------------------------------------------

  private async postImage(call: CallInfo, prompt: string, aspectRatio: GenerateImageOptions['aspectRatio']): Promise<ApiResponse> {
    const useImageConfig = aspectRatio !== undefined && !this.noImageConfig.has(call.model);
    const body = (withConfig: boolean, text: string): ApiRequest => ({
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        ...(withConfig ? { imageConfig: { aspectRatio } } : {}),
      },
    });
    const fallbackPrompt = aspectRatio ? `${prompt}\n\nFormat de l'image : ${aspectRatio}.` : prompt;
    if (!useImageConfig) return this.post(call, body(false, fallbackPrompt));
    try {
      return await this.post(call, body(true, prompt));
    } catch (err) {
      const message = err instanceof GeminiApiError ? err.info.apiMessage ?? err.message : '';
      if (!(err instanceof GeminiApiError) || err.info.status !== 400 || !/image_?config|aspect_?ratio/i.test(message)) throw err;
      this.noImageConfig.add(call.model);
      this.log.warn({ label: call.label, model: call.model, detail: this.redact(truncate(message, 300)) }, 'gemini : imageConfig refusé, repli sans');
      return this.post(call, body(false, fallbackPrompt));
    }
  }

  /** Vérifie (sans génération) que le modèle d'image existe ; renvoie un avertissement sinon. */
  private async probeImageModel(): Promise<string | null> {
    if (this.vertex || !this.apiKey) return null; // pas de sonde équivalente simple côté Vertex
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/models/${encodeURIComponent(this.imageModel)}`, {
        method: 'GET',
        headers: { 'x-goog-api-key': this.apiKey },
        signal: controller.signal,
      });
      await res.text().catch(() => '');
      if (res.status === 404) {
        return `Attention${NBSP}: modèle d'images «${NBSP}${this.imageModel}${NBSP}» introuvable (GEMINI_IMAGE_MODEL), les photos de recettes ne pourront pas être générées.`;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // --- Transport -------------------------------------------------------------------

  private systemInstruction(system: string | undefined): Pick<ApiRequest, 'systemInstruction'> {
    return system?.trim() ? { systemInstruction: { parts: [{ text: system }] } } : {};
  }

  private requireParts(parts: string | GeminiPart[]): ApiPart[] {
    const out = toApiParts(parts);
    if (!out.length) throw new GeminiApiError('bad_request', 'Demande vide (aucune part texte ou média)');
    return out;
  }

  /** POST generateContent avec réessais sur erreurs temporaires. */
  private async post(call: CallInfo, body: ApiRequest): Promise<ApiResponse> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.postOnce(call, body);
      } catch (err) {
        if (err instanceof GeminiApiError && err.reason === 'model_not_found' && this.recoverModelNotFound(call)) {
          attempt = -1; // nouvelle cible : on repart avec le budget de réessais complet
          continue;
        }
        if (err instanceof GeminiApiError && err.reason === 'auth' && this.vertex && attempt === 0 && err.info.status === 401) {
          this.vertex.tokenProvider.invalidate(); // jeton expiré/révoqué : on en redemande un
          continue;
        }
        if (!(err instanceof GeminiApiError) || !err.retryable || attempt >= this.retryDelays.length) throw err;
        const retryAfter = err.info.retryAfterMs;
        // Quota épuisé pour longtemps (RetryInfo de plusieurs dizaines de secondes) : inutile d'attendre.
        if (retryAfter !== undefined && retryAfter > this.maxRetryAfterMs) throw err;
        const delay = Math.max(this.retryDelays[attempt], retryAfter ?? 0);
        // Échéance de l'appel : pas de nouvel essai qui la dépasserait.
        if (call.deadlineAt !== undefined && this.now() + delay + minAttemptMs(call) > call.deadlineAt) throw err;
        this.log.warn(
          {
            label: call.label,
            model: call.model,
            attempt: attempt + 1,
            delayMs: delay,
            reason: err.reason,
            status: err.info.status,
            detail: this.redact(truncate(err.message, 300)),
          },
          'gemini : erreur temporaire, nouvel essai',
        );
        await this.sleep(delay);
      }
    }
  }

  private async postOnce(call: CallInfo, body: ApiRequest): Promise<ApiResponse> {
    const remaining = call.deadlineAt === undefined ? Number.POSITIVE_INFINITY : call.deadlineAt - this.now();
    if (remaining <= minAttemptMs(call)) throw new GeminiApiError('timeout', `Échéance de l'appel dépassée (${call.deadlineMs} ms)`);
    const url = this.endpoint(call.model);
    const authHeaders = await this.authHeaders();
    const controller = new AbortController();
    let timedOut = false;
    const byDeadline = remaining < call.timeoutMs;
    const limit = Math.max(1, Math.min(call.timeoutMs, remaining));
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, limit);
    const failure = (err: unknown): GeminiApiError =>
      timedOut
        ? new GeminiApiError('timeout', byDeadline ? `Échéance de l'appel dépassée (${call.deadlineMs} ms)` : `Délai dépassé (${call.timeoutMs} ms)`)
        : new GeminiApiError('network', `Erreur réseau : ${err instanceof Error ? `${err.name} ${err.message}${causeOf(err)}` : String(err)}`);
    try {
      let res: Response;
      let raw: string;
      try {
        res = await this.fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        raw = await res.text();
      } catch (err) {
        throw failure(err);
      }
      if (!res.ok) throw httpFailure(res.status, raw, res.headers.get('retry-after'));
      try {
        return JSON.parse(raw) as ApiResponse;
      } catch {
        throw new GeminiApiError('server', `Réponse HTTP ${res.status} illisible : ${truncate(raw, 200)}`, { status: res.status });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // --- Cible et authentification ----------------------------------------------------

  /** Modèle effectif (redirection éventuelle vers le modèle de repli). */
  private resolveModel(model: string): string {
    const m = normalizeModel(model);
    return this.modelRedirect.get(m) ?? m;
  }

  private endpoint(model: string): string {
    if (!this.vertex) return `${this.baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const location = this.locationByModel.get(model) ?? this.vertex.location;
    const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
    return (
      `https://${host}/v1/projects/${encodeURIComponent(this.vertex.project)}/locations/${encodeURIComponent(location)}` +
      `/publishers/google/models/${encodeURIComponent(model)}:generateContent`
    );
  }

  private async authHeaders(): Promise<Record<string, string>> {
    if (!this.vertex) return { 'x-goog-api-key': this.apiKey as string };
    try {
      return { Authorization: `Bearer ${await this.vertex.tokenProvider.getToken()}` };
    } catch (err) {
      const status = err instanceof VertexAuthError ? err.status : undefined;
      throw new GeminiApiError(
        status && status >= 500 ? 'server' : status ? 'auth' : 'network',
        `Authentification Vertex AI impossible : ${(err as Error).message}`,
        { status },
      );
    }
  }

  /**
   * Modèle introuvable : en mode Vertex, essaie d'abord l'autre point d'accès (région ↔ global,
   * les modèles récents n'étant souvent ouverts qu'en « global »), puis le modèle de repli.
   * Renvoie true si une nouvelle cible a été choisie.
   */
  private recoverModelNotFound(call: CallInfo): boolean {
    if (this.vertex) {
      const current = this.locationByModel.get(call.model) ?? this.vertex.location;
      const alternate = current === 'global' ? (this.vertex.location === 'global' ? 'us-central1' : this.vertex.location) : 'global';
      const triedKey = `${call.model}@${alternate}`;
      if (alternate !== current && !this.triedLocations.has(triedKey)) {
        this.triedLocations.add(`${call.model}@${current}`);
        this.triedLocations.add(triedKey);
        this.locationByModel.set(call.model, alternate);
        this.log.warn({ label: call.label, model: call.model, from: current, to: alternate }, 'gemini : modèle introuvable dans cette région, essai sur un autre point d’accès');
        return true;
      }
    }
    if (this.fallbackModel && call.model !== this.fallbackModel && call.model !== this.imageModel) {
      this.log.warn({ label: call.label, model: call.model, fallback: this.fallbackModel }, 'gemini : modèle introuvable, repli sur le modèle de secours');
      this.modelRedirect.set(call.model, this.fallbackModel);
      call.model = this.fallbackModel;
      return true;
    }
    return false;
  }

  private readonly triedLocations = new Set<string>();

  // --- Divers ----------------------------------------------------------------------

  /** Durée écoulée depuis le début de l'appel (ms), si l'appel a une échéance. */
  private elapsed(call: CallInfo): number | undefined {
    return call.deadlineAt != null && call.deadlineMs != null ? this.now() - (call.deadlineAt - call.deadlineMs) : undefined;
  }

  private logSuccess(call: CallInfo, resp: ApiResponse, extra: Record<string, unknown> = {}): void {
    const u = resp.usageMetadata;
    this.log.info(
      {
        label: call.label,
        model: call.model,
        modelVersion: resp.modelVersion,
        promptTokens: u?.promptTokenCount,
        outputTokens: u?.candidatesTokenCount,
        thoughtsTokens: u?.thoughtsTokenCount,
        elapsedMs: this.elapsed(call),
        ...extra,
      },
      'gemini : réponse reçue',
    );
  }

  /** Convertit toute erreur finale en 503 `gemini_unavailable` et la journalise. */
  private fail(err: unknown, call: CallInfo): HttpError {
    const e =
      err instanceof GeminiApiError
        ? err
        : new GeminiApiError('server', `Erreur inattendue : ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    this.log.error(
      {
        label: call.label,
        model: call.model,
        reason: e.reason,
        status: e.info.status,
        googleStatus: e.info.googleStatus,
        googleReason: e.info.googleReason,
        finishReason: e.info.finishReason,
        elapsedMs: this.elapsed(call),
        detail: this.redact(truncate(e.message, 1000)),
      },
      "gemini : échec de l'appel",
    );
    const message =
      this.vertex && e.reason === 'auth'
        ? `Accès à Vertex AI refusé${NBSP}: vérifiez le compte de service (GEMINI_VERTEX_SA_PATH) et ses droits sur le projet ${this.vertex.project}.`
        : this.vertex && e.reason === 'precondition'
          ? `Vertex AI refuse les demandes (API non activée, facturation ou région)${NBSP}: vérifiez le projet ${this.vertex.project}.`
          : userMessage(e.reason, call.model);
    return new HttpError(503, 'gemini_unavailable', message, { reason: e.reason });
  }

  /** Masque la clé API si jamais elle apparaît dans un texte journalisé. */
  private redact(s: string): string {
    return this.apiKey ? s.split(this.apiKey).join('***') : s;
  }
}

function causeOf(err: Error): string {
  const cause = (err as { cause?: unknown }).cause;
  if (cause instanceof Error) return ` (${(cause as NodeJS.ErrnoException).code ?? cause.name} ${cause.message})`;
  return '';
}

export function createRestGemini(opts: RestGeminiOptions): GeminiClient {
  return new RestGeminiClient(opts);
}
