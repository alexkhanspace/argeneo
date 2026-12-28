/**
 * Encodage WAV côté navigateur (agent gemini).
 *
 * Gemini comprend nativement l'audio ; on lui envoie un WAV PCM 16 bits mono à 16 kHz,
 * accepté partout et léger (≈ 32 ko/s, soit < 3 Mo pour 90 s) quel que soit le format
 * produit par MediaRecorder (webm/opus sur Chrome et Firefox, mp4/aac sur Safari iOS).
 *
 *   const wav = await blobToWav(recording);           // webm/mp4/ogg → WAV 16 kHz mono
 *   const wav = await audioBufferToWav(audioBuffer);  // AudioBuffer décodé → WAV 16 kHz mono
 *   const wav = encodeWav(samples, 48000, 16000);     // synchrone (rééchantillonnage JS)
 */

/** Fréquence d'échantillonnage envoyée au serveur (Hz). */
export const WAV_SAMPLE_RATE = 16_000;
/** Type MIME des fichiers produits. */
export const WAV_MIME = 'audio/wav';
/** Taille de l'en-tête RIFF/WAVE canonique (octets). */
export const WAV_HEADER_BYTES = 44;

/** Erreur de conversion audio, message en français affichable tel quel. */
export class AudioConversionError extends Error {
  constructor(
    message: string,
    public readonly code: 'unsupported' | 'decode' | 'empty',
  ) {
    super(message);
    this.name = 'AudioConversionError';
  }
}

type AudioContextCtor = typeof AudioContext;
type OfflineAudioContextCtor = typeof OfflineAudioContext;

interface WebkitWindow {
  webkitAudioContext?: AudioContextCtor;
  webkitOfflineAudioContext?: OfflineAudioContextCtor;
}

/** Constructeur AudioContext (préfixe webkit des anciens Safari compris), ou null. */
export function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  return window.AudioContext ?? (window as unknown as WebkitWindow).webkitAudioContext ?? null;
}

/** Constructeur OfflineAudioContext (préfixe webkit compris), ou null. */
export function getOfflineAudioContextCtor(): OfflineAudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  return window.OfflineAudioContext ?? (window as unknown as WebkitWindow).webkitOfflineAudioContext ?? null;
}

// ---------------------------------------------------------------------------
// Mixage mono et rééchantillonnage (repli JavaScript, synchrone)
// ---------------------------------------------------------------------------

/** Mixe tous les canaux d'un AudioBuffer en un seul (moyenne). */
export function downmixToMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  if (channels === 1) return new Float32Array(buffer.getChannelData(0));
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += data[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= channels;
  return out;
}

/**
 * Rééchantillonne un signal mono. En réduction de fréquence, chaque échantillon de sortie
 * est la moyenne de sa fenêtre d'entrée (filtre anti-repliement simple, suffisant pour la
 * voix) ; en augmentation, interpolation linéaire.
 */
export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (!(fromRate > 0) || !(toRate > 0)) throw new RangeError('Fréquence d’échantillonnage invalide.');
  if (fromRate === toRate || samples.length === 0) return new Float32Array(samples);
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);
  if (ratio > 1) {
    for (let i = 0; i < outLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) sum += samples[j];
      out[i] = sum / (end - start);
    }
  } else {
    const last = samples.length - 1;
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const i0 = Math.min(last, Math.floor(pos));
      const i1 = Math.min(last, i0 + 1);
      const t = pos - i0;
      out[i] = samples[i0] * (1 - t) + samples[i1] * t;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Encodage
// ---------------------------------------------------------------------------

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/**
 * Encode des échantillons en WAV PCM 16 bits mono (synchrone).
 * - `input` : AudioBuffer (les canaux sont mixés en mono) ou Float32Array mono dans [-1, 1].
 * - `sampleRate` : fréquence des échantillons fournis (défaut : celle de l'AudioBuffer).
 * - `targetSampleRate` : fréquence du fichier produit (défaut : `sampleRate`, sans conversion).
 *   Pour une qualité optimale, préférer `audioBufferToWav()` (rééchantillonnage natif).
 */
export function encodeWav(input: AudioBuffer | Float32Array, sampleRate?: number, targetSampleRate?: number): Blob {
  const isBuffer = !(input instanceof Float32Array);
  const inRate = sampleRate ?? (isBuffer ? (input as AudioBuffer).sampleRate : undefined);
  if (!inRate || !Number.isFinite(inRate) || inRate <= 0) throw new RangeError('encodeWav\u00A0: fréquence d’échantillonnage manquante.');
  const mono = isBuffer ? downmixToMono(input as AudioBuffer) : (input as Float32Array);
  const outRate = Math.round(targetSampleRate ?? inRate);
  const samples = outRate === inRate ? mono : resampleLinear(mono, inRate, outRate);

  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // taille du bloc fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, outRate, true);
  view.setUint32(28, outRate * 2, true); // octets par seconde
  view.setUint16(32, 2, true); // octets par trame
  view.setUint16(34, 16, true); // bits par échantillon
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = WAV_HEADER_BYTES;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const raw = samples[i];
    const s = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
  }
  return new Blob([buffer], { type: WAV_MIME });
}

// ---------------------------------------------------------------------------
// Conversion native (OfflineAudioContext) et décodage
// ---------------------------------------------------------------------------

/**
 * Mixe en mono et rééchantillonne via OfflineAudioContext (qualité du moteur audio du
 * navigateur) ; repli JavaScript si le rendu hors ligne est indisponible ou échoue.
 */
export async function toMonoSamples(buffer: AudioBuffer, targetSampleRate: number = WAV_SAMPLE_RATE): Promise<Float32Array> {
  if (buffer.length === 0) return new Float32Array(0);
  if (buffer.numberOfChannels === 1 && buffer.sampleRate === targetSampleRate) return new Float32Array(buffer.getChannelData(0));
  const Offline = getOfflineAudioContextCtor();
  if (Offline) {
    try {
      const frames = Math.max(1, Math.ceil(buffer.duration * targetSampleRate));
      const ctx = new Offline(1, frames, targetSampleRate);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      // La destination mono mixe ses entrées selon les règles « speakers » : stéréo → (G + D) / 2.
      source.connect(ctx.destination);
      source.start(0);
      const rendered = await renderOffline(ctx);
      return new Float32Array(rendered.getChannelData(0));
    } catch {
      // Repli JavaScript ci-dessous (anciens WebKit, fréquence refusée…).
    }
  }
  return resampleLinear(downmixToMono(buffer), buffer.sampleRate, targetSampleRate);
}

/** startRendering() en promesse (les anciens Safari n'exposent que l'événement `complete`). */
function renderOffline(ctx: OfflineAudioContext): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const done = (b: AudioBuffer) => {
      if (settled) return;
      settled = true;
      resolve(b);
    };
    ctx.oncomplete = (e) => done(e.renderedBuffer);
    try {
      const p = ctx.startRendering() as Promise<AudioBuffer> | undefined;
      if (p && typeof p.then === 'function') p.then(done, (err: unknown) => !settled && reject(err));
    } catch (err) {
      reject(err);
    }
  });
}

/** AudioBuffer → WAV PCM 16 bits mono à `targetSampleRate` (16 kHz par défaut). */
export async function audioBufferToWav(buffer: AudioBuffer, targetSampleRate: number = WAV_SAMPLE_RATE): Promise<Blob> {
  const samples = await toMonoSamples(buffer, targetSampleRate);
  if (samples.length === 0) throw new AudioConversionError('L’enregistrement est vide. Réessayez en parlant après avoir appuyé sur le micro.', 'empty');
  return encodeWav(samples, targetSampleRate);
}

/** decodeAudioData en promesse, compatible avec la forme à rappels des anciens Safari. */
function decodeWith(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const ok = (b: AudioBuffer) => {
      if (settled) return;
      settled = true;
      resolve(b);
    };
    const ko = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    try {
      const p = ctx.decodeAudioData(data, ok, ko) as Promise<AudioBuffer> | undefined;
      if (p && typeof p.then === 'function') p.then(ok, ko);
    } catch (err) {
      ko(err);
    }
  });
}

/**
 * Décode un fichier audio (webm/opus, mp4/aac, ogg, wav…) en AudioBuffer. Avec un contexte
 * hors ligne, le navigateur rééchantillonne directement à `sampleRate` pendant le décodage.
 */
export async function decodeAudioBlob(blob: Blob, sampleRate: number = WAV_SAMPLE_RATE): Promise<AudioBuffer> {
  if (blob.size === 0) throw new AudioConversionError('L’enregistrement est vide. Réessayez en parlant après avoir appuyé sur le micro.', 'empty');
  const data = await blob.arrayBuffer();
  const Offline = getOfflineAudioContextCtor();
  const Ctx = getAudioContextCtor();
  if (!Offline && !Ctx) throw new AudioConversionError('Votre navigateur ne sait pas traiter l’audio. Utilisez la saisie au clavier.', 'unsupported');

  // Un contexte hors ligne évite d'ouvrir une sortie audio. Certains WebKit refusent une
  // fréquence basse ou le décodage hors ligne : on retente à 44,1 kHz puis avec un
  // AudioContext classique. decodeAudioData détache le tampon : une copie par essai.
  if (Offline) {
    for (const rate of Array.from(new Set([sampleRate, 44_100]))) {
      try {
        return await decodeWith(new Offline(1, 1, rate), data.slice(0));
      } catch {
        // essai suivant
      }
    }
  }
  if (Ctx) {
    let ctx: AudioContext | null = null;
    try {
      ctx = new Ctx();
      return await decodeWith(ctx, data.slice(0));
    } catch {
      // erreur ci-dessous
    } finally {
      if (ctx) void ctx.close().catch(() => undefined);
    }
  }
  throw new AudioConversionError('Impossible de lire l’enregistrement audio. Réessayez ou utilisez la saisie au clavier.', 'decode');
}

/**
 * Convertit un enregistrement (MediaRecorder : webm/opus, mp4/aac, ogg/opus…) en WAV PCM
 * 16 bits mono à 16 kHz. Un fichier déjà au bon format est renvoyé tel quel.
 */
export async function blobToWav(blob: Blob, targetSampleRate: number = WAV_SAMPLE_RATE): Promise<Blob> {
  if (/^audio\/(x-)?wav/i.test(blob.type) && blob.size > WAV_HEADER_BYTES) {
    const info = inspectWav(await blob.slice(0, WAV_HEADER_BYTES).arrayBuffer());
    if (info && info.sampleRate === targetSampleRate && info.channels === 1 && info.bitsPerSample === 16) return blob;
  }
  const buffer = await decodeAudioBlob(blob, targetSampleRate);
  return audioBufferToWav(buffer, targetSampleRate);
}

// ---------------------------------------------------------------------------
// Lecture d'en-tête (contrôles, tests)
// ---------------------------------------------------------------------------

export interface WavInfo {
  format: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  /** Taille des données PCM annoncée (octets). */
  dataBytes: number;
  /** Durée annoncée (ms). */
  durationMs: number;
}

/** Lit l'en-tête canonique (44 octets) d'un WAV PCM ; null si ce n'en est pas un. */
export function inspectWav(data: ArrayBuffer): WavInfo | null {
  if (data.byteLength < WAV_HEADER_BYTES) return null;
  const view = new DataView(data);
  const ascii = (offset: number) => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
  if (ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE' || ascii(12) !== 'fmt ' || ascii(36) !== 'data') return null;
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataBytes = view.getUint32(40, true);
  const bytesPerSecond = sampleRate * channels * (bitsPerSample / 8);
  return {
    format: view.getUint16(20, true),
    channels,
    sampleRate,
    bitsPerSample,
    dataBytes,
    durationMs: bytesPerSecond > 0 ? Math.round((dataBytes / bytesPerSecond) * 1000) : 0,
  };
}
