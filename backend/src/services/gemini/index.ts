/**
 * Accès à Gemini — CONTRAT stable utilisé par tous les modules.
 *
 *   import { getGemini } from '../../services/gemini';
 *   const gemini = getGemini();
 *   if (!gemini.configured) { ...repli heuristique... }
 *   const draft = await gemini.generateJson({ label: 'recipe.parse', system, parts, schema, validate });
 *
 * - `generateJson` force une sortie JSON conforme à `schema` (JSON Schema) puis la
 *   passe à `validate` (ex. `zodSchema.parse`). Lève HttpError 503 `gemini_unavailable`
 *   si non configuré, en échec réseau, ou si la sortie reste invalide après réessai.
 * - L'implémentation réelle (REST v1beta) est dans ./rest.ts ; les tests injectent
 *   un FakeGemini via `setGemini()`.
 * - Ne JAMAIS envoyer à Gemini de nom de famille, e-mail ou identifiant de compte.
 */
import { geminiUnavailable } from '../../lib/errors';

export interface GeminiPart {
  text?: string;
  /** Données binaires en base64 (audio/wav, image/png…). */
  inlineData?: { mimeType: string; data: string };
}

/** Sous-ensemble JSON Schema accepté par Gemini (type, properties, required, items, enum, description, nullable via type array, minimum/maximum, format date). */
export type JsonSchema = Record<string, unknown>;

export interface GenerateJsonOptions<T> {
  /** Identifiant court pour les logs et les tests (« recipe.parse », « week.generate »…). */
  label: string;
  system?: string;
  /** Texte simple ou liste de parts (texte + audio/image). */
  parts: string | GeminiPart[];
  schema: JsonSchema;
  /** Validation/normalisation finale (lève si invalide). */
  validate?: (value: unknown) => T;
  model?: string;
  temperature?: number;
  /** Délai maximal d'UNE requête HTTP. */
  timeoutMs?: number;
  /**
   * Échéance globale de l'appel (réessais, correction de la sortie et replis de schéma compris),
   * défaut 90 s : au-delà, échec `timeout` (503) pour que l'appelant puisse se replier à temps.
   */
  deadlineMs?: number;
  /**
   * Effort de réflexion : « low » pour les réponses longues mais simples (menu de la semaine), plus
   * rapides. Gemini 3.x : thinkingLevel ; 2.5 : petit thinkingBudget. Ignoré si l'API le refuse.
   */
  thinking?: 'low';
}

export interface GenerateTextOptions {
  label: string;
  system?: string;
  parts: string | GeminiPart[];
  model?: string;
  temperature?: number;
  timeoutMs?: number;
  /** Échéance globale de l'appel (réessais compris), défaut 90 s. */
  deadlineMs?: number;
}

export interface GenerateImageOptions {
  label: string;
  prompt: string;
  aspectRatio?: '1:1' | '4:3' | '3:4' | '16:9' | '9:16';
  timeoutMs?: number;
}

export interface GeneratedImage {
  mimeType: string;
  data: Buffer;
}

export interface GeminiClient {
  readonly configured: boolean;
  readonly model: string;
  readonly imageModel: string;
  generateJson<T = unknown>(opts: GenerateJsonOptions<T>): Promise<T>;
  generateText(opts: GenerateTextOptions): Promise<string>;
  generateImage(opts: GenerateImageOptions): Promise<GeneratedImage>;
  /** Petit appel de test (statut affiché dans les réglages). */
  check(): Promise<{ ok: boolean; message: string }>;
}

/** Part audio inline (WAV conseillé : le front encode en WAV 16 kHz mono). */
export function audioPart(data: Buffer, mimeType: string): GeminiPart {
  return { inlineData: { mimeType: normalizeAudioMime(mimeType), data: data.toString('base64') } };
}

export function normalizeAudioMime(mime: string): string {
  const m = (mime || '').toLowerCase().split(';')[0].trim();
  if (m === 'audio/x-wav' || m === 'audio/wave' || m === 'audio/vnd.wave') return 'audio/wav';
  if (m === 'audio/mpeg') return 'audio/mp3';
  if (m === 'audio/x-m4a' || m === 'audio/m4a' || m === 'audio/mp4') return 'audio/aac';
  return m || 'audio/wav';
}

// --- Client non configuré ----------------------------------------------------
export function createUnconfiguredGemini(model: string, imageModel: string): GeminiClient {
  const fail = async (): Promise<never> => {
    throw geminiUnavailable("L'assistant IA n'est pas configuré (clé GEMINI_API_KEY absente).");
  };
  return {
    configured: false,
    model,
    imageModel,
    generateJson: fail,
    generateText: fail,
    generateImage: fail,
    check: async () => ({ ok: false, message: 'Clé GEMINI_API_KEY absente.' }),
  };
}

// --- Registre ----------------------------------------------------------------
let current: GeminiClient = createUnconfiguredGemini('gemini-3.5-flash', 'gemini-2.5-flash-image');

export function getGemini(): GeminiClient {
  return current;
}

export function setGemini(client: GeminiClient): void {
  current = client;
}

// --- Faux client pour les tests ----------------------------------------------
type JsonHandler = (opts: GenerateJsonOptions<unknown>) => unknown | Promise<unknown>;

/**
 * FakeGemini : chaque appel generateJson est routé vers `handlers[label]`
 * (ou `handlers['*']`). La valeur renvoyée passe par `validate` comme en réel.
 * `calls` garde la trace des appels (label + options) pour les assertions.
 */
export class FakeGemini implements GeminiClient {
  readonly configured = true;
  readonly model = 'fake-model';
  readonly imageModel = 'fake-image-model';
  readonly calls: { label: string; opts: unknown }[] = [];

  constructor(
    private readonly handlers: Record<string, JsonHandler> = {},
    private readonly textHandler: (opts: GenerateTextOptions) => string = () => 'ok',
  ) {}

  on(label: string, handler: JsonHandler): this {
    this.handlers[label] = handler;
    return this;
  }

  async generateJson<T>(opts: GenerateJsonOptions<T>): Promise<T> {
    this.calls.push({ label: opts.label, opts });
    const h = this.handlers[opts.label] ?? this.handlers['*'];
    if (!h) throw geminiUnavailable(`FakeGemini : pas de réponse prévue pour « ${opts.label} ».`);
    const value = await h(opts as GenerateJsonOptions<unknown>);
    return opts.validate ? opts.validate(value) : (value as T);
  }

  async generateText(opts: GenerateTextOptions): Promise<string> {
    this.calls.push({ label: opts.label, opts });
    return this.textHandler(opts);
  }

  async generateImage(opts: GenerateImageOptions): Promise<GeneratedImage> {
    this.calls.push({ label: opts.label, opts });
    // PNG 1×1 transparent
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    return { mimeType: 'image/png', data: png };
  }

  async check() {
    return { ok: true, message: 'FakeGemini' };
  }
}
