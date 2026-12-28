/**
 * Enregistrement micro (agent gemini) : MediaRecorder + conversion WAV 16 kHz mono.
 *
 *   const rec = useVoiceRecorder({ onAutoStop: (wav) => send(wav) });
 *   <button onClick={() => (rec.state === 'recording' ? rec.stop().then(send) : rec.start())}>…</button>
 *
 * - `level` (0–1) suit le volume en direct (AnalyserNode) pour animer un halo.
 * - Arrêt automatique à `maxDurationMs` (90 s par défaut) : le WAV arrive alors par `onAutoStop`.
 * - Le micro est libéré dès la fin de l'enregistrement, à l'annulation et au démontage.
 * - Messages d'erreur en français (permission refusée, pas de micro, navigateur non
 *   compatible, page servie en HTTP…).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioConversionError, blobToWav, getAudioContextCtor } from './wav';

export type VoiceRecorderState = 'idle' | 'requesting' | 'recording' | 'processing' | 'error';

export type VoiceRecorderErrorCode =
  | 'insecure'
  | 'unsupported'
  | 'permission'
  | 'no_device'
  | 'busy_device'
  | 'too_short'
  | 'recorder'
  | 'decode'
  | 'cancelled'
  | 'unknown';

/** Durée maximale d'un enregistrement (ms). */
export const MAX_RECORDING_MS = 90_000;
/** En dessous, l'enregistrement est jugé accidentel (ms). */
export const MIN_RECORDING_MS = 600;

/** Formats essayés dans l'ordre (Chrome/Firefox : webm/opus, Safari : mp4/aac, Firefox ancien : ogg). */
export const RECORDING_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/ogg;codecs=opus', 'audio/ogg'] as const;

export const VOICE_MESSAGES = {
  insecure: 'Le micro n’est disponible qu’en connexion sécurisée (HTTPS). Ouvrez Kourses via son adresse https:// ou utilisez la saisie au clavier.',
  unsupported: 'Votre navigateur ne permet pas d’enregistrer le micro. Mettez-le à jour (Safari, Chrome ou Firefox récents) ou utilisez la saisie au clavier.',
  permission: 'Accès au micro refusé. Autorisez le micro pour Kourses dans les réglages du navigateur, puis réessayez.',
  no_device: 'Aucun micro détecté. Branchez un micro ou utilisez la saisie au clavier.',
  busy_device: 'Le micro est indisponible\u00A0: il est peut-être utilisé par une autre application (appel en cours\u00A0?). Fermez-la, puis réessayez.',
  too_short: 'Enregistrement trop court\u00A0: appuyez sur le micro, parlez, puis appuyez de nouveau pour terminer.',
  recorder: 'L’enregistrement s’est interrompu. Réessayez.',
  decode: 'Impossible de lire l’enregistrement audio. Réessayez ou utilisez la saisie au clavier.',
  cancelled: 'Enregistrement annulé.',
  unknown: 'Impossible d’accéder au micro. Réessayez ou utilisez la saisie au clavier.',
} as const satisfies Record<VoiceRecorderErrorCode, string>;

/** Erreur d'enregistrement, `message` en français affichable tel quel. */
export class VoiceRecorderError extends Error {
  constructor(
    public readonly code: VoiceRecorderErrorCode,
    message: string = VOICE_MESSAGES[code],
  ) {
    super(message);
    this.name = 'VoiceRecorderError';
  }
}

export type RecordingSupport = { supported: true } | { supported: false; code: 'insecure' | 'unsupported'; message: string };

/** Le navigateur peut-il enregistrer le micro ici ? (à tester avant d'afficher un bouton micro). */
export function getRecordingSupport(): RecordingSupport {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return { supported: false, code: 'unsupported', message: VOICE_MESSAGES.unsupported };
  if (window.isSecureContext === false) return { supported: false, code: 'insecure', message: VOICE_MESSAGES.insecure };
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return { supported: false, code: 'unsupported', message: VOICE_MESSAGES.unsupported };
  }
  if (typeof window.MediaRecorder === 'undefined') return { supported: false, code: 'unsupported', message: VOICE_MESSAGES.unsupported };
  return { supported: true };
}

/** Premier format d'enregistrement pris en charge, ou undefined (format par défaut du navigateur). */
export function pickRecordingMimeType(): string | undefined {
  if (typeof window === 'undefined' || typeof window.MediaRecorder === 'undefined') return undefined;
  if (typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return RECORDING_MIME_CANDIDATES.find((t) => {
    try {
      return MediaRecorder.isTypeSupported(t);
    } catch {
      return false;
    }
  });
}

/** Traduit une erreur de getUserMedia en erreur française. */
export function mapMicrophoneError(err: unknown): VoiceRecorderError {
  if (err instanceof VoiceRecorderError) return err;
  const name = err instanceof Error || (typeof err === 'object' && err !== null && 'name' in err) ? String((err as { name: unknown }).name) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return new VoiceRecorderError(typeof window !== 'undefined' && window.isSecureContext === false ? 'insecure' : 'permission');
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return new VoiceRecorderError('no_device');
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return new VoiceRecorderError('busy_device');
    case 'TypeError':
    case 'NotSupportedError':
      return new VoiceRecorderError(typeof window !== 'undefined' && window.isSecureContext === false ? 'insecure' : 'unsupported');
    default:
      return new VoiceRecorderError('unknown');
  }
}

export interface UseVoiceRecorderOptions {
  /** Durée maximale (ms, défaut 90 000). */
  maxDurationMs?: number;
  /** WAV d'un enregistrement arrêté automatiquement (durée maximale atteinte, micro débranché). */
  onAutoStop?: (wav: Blob) => void;
  /** Échec d'un arrêt automatique (l'erreur est aussi exposée dans `error`). */
  onAutoStopError?: (error: VoiceRecorderError) => void;
}

export interface VoiceRecorder {
  state: VoiceRecorderState;
  /** Message d'erreur français (état `error`), sinon null. */
  error: string | null;
  errorCode: VoiceRecorderErrorCode | null;
  /** Durée enregistrée (ms), mise à jour toutes les 100 ms. */
  durationMs: number;
  /** Niveau sonore lissé entre 0 et 1 (0 hors enregistrement). */
  level: number;
  maxDurationMs: number;
  /** Démarre (demande l'accès au micro si besoin). Sans effet si un enregistrement est en cours. */
  start: () => Promise<void>;
  /** Termine et renvoie le WAV 16 kHz mono. Rejette avec une VoiceRecorderError. */
  stop: () => Promise<Blob>;
  /** Abandonne l'enregistrement en cours (sans résultat) et libère le micro. */
  cancel: () => void;
  /** Efface l'erreur affichée (retour à `idle`). */
  reset: () => void;
}

interface Session {
  stream: MediaStream | null;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  mimeType: string;
  audioCtx: AudioContext | null;
  startedAt: number;
  raf: number;
  tick: number;
  autoTimer: number;
  cancelled: boolean;
  /** stop() a été appelé : le résultat appartient à l'appelant, pas à onAutoStop. */
  claimed: boolean;
  finishing: Promise<Blob> | null;
}

function newSession(): Session {
  return { stream: null, recorder: null, chunks: [], mimeType: '', audioCtx: null, startedAt: 0, raf: 0, tick: 0, autoTimer: 0, cancelled: false, claimed: false, finishing: null };
}

function clearTimers(s: Session) {
  if (s.raf) cancelAnimationFrame(s.raf);
  if (s.tick) window.clearInterval(s.tick);
  if (s.autoTimer) window.clearTimeout(s.autoTimer);
  s.raf = 0;
  s.tick = 0;
  s.autoTimer = 0;
}

/** Coupe le micro (le voyant d'enregistrement du navigateur s'éteint) et ferme l'analyseur. */
function releaseDevices(s: Session) {
  s.stream?.getTracks().forEach((t) => {
    try {
      t.stop();
    } catch {
      // piste déjà arrêtée
    }
  });
  s.stream = null;
  if (s.audioCtx) {
    const ctx = s.audioCtx;
    s.audioCtx = null;
    if (ctx.state !== 'closed') void ctx.close().catch(() => undefined);
  }
}

function teardown(s: Session) {
  clearTimers(s);
  const rec = s.recorder;
  if (rec && rec.state !== 'inactive') {
    rec.ondataavailable = null;
    try {
      rec.stop();
    } catch {
      // déjà arrêté
    }
  }
  releaseDevices(s);
}

/** Arrête le MediaRecorder et assemble les morceaux reçus. */
function stopRecorder(s: Session): Promise<Blob> {
  return new Promise<Blob>((resolve) => {
    const build = () => resolve(new Blob(s.chunks, s.mimeType ? { type: s.mimeType } : undefined));
    const rec = s.recorder;
    if (!rec || rec.state === 'inactive') {
      build();
      return;
    }
    rec.addEventListener('stop', build, { once: true });
    // Garde-fou : certains navigateurs n'émettent pas « stop » si la piste a disparu.
    window.setTimeout(build, 4000);
    try {
      rec.stop();
    } catch {
      build();
    }
  });
}

/**
 * Hook d'enregistrement vocal. Une seule session à la fois par instance ; tout est libéré
 * au démontage du composant.
 */
export function useVoiceRecorder(options: UseVoiceRecorderOptions = {}): VoiceRecorder {
  const maxDurationMs = Math.max(1000, options.maxDurationMs ?? MAX_RECORDING_MS);
  const [state, setState] = useState<VoiceRecorderState>('idle');
  const [error, setError] = useState<VoiceRecorderError | null>(null);
  const [durationMs, setDurationMs] = useState(0);
  const [level, setLevel] = useState(0);

  const sessionRef = useRef<Session | null>(null);
  const mountedRef = useRef(true);
  const optionsRef = useRef(options);
  const maxRef = useRef(maxDurationMs);
  useEffect(() => {
    optionsRef.current = options;
    maxRef.current = maxDurationMs;
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const s = sessionRef.current;
      if (s) {
        s.cancelled = true;
        sessionRef.current = null;
        teardown(s);
      }
    };
  }, []);

  const fail = useCallback((err: VoiceRecorderError) => {
    if (!mountedRef.current) return;
    setError(err);
    setLevel(0);
    setState('error');
  }, []);

  const startLevelMeter = useCallback((s: Session) => {
    const ctx = s.audioCtx;
    if (!ctx || !s.stream) return;
    try {
      const source = ctx.createMediaStreamSource(s.stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.2;
      // Relié à la sortie via un gain nul : certains WebKit ne calculent pas un nœud
      // non connecté, et on n'entend pas d'écho.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(analyser);
      analyser.connect(mute);
      mute.connect(ctx.destination);
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      const data = new Uint8Array(analyser.fftSize);
      let smoothed = 0;
      let emitted = -1;
      const loop = () => {
        if (sessionRef.current !== s || s.finishing || s.cancelled) return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const db = 20 * Math.log10(rms + 1e-6);
        // -55 dB (silence de pièce) → 0 ; -12 dB (voix forte, proche) → 1.
        const target = Math.max(0, Math.min(1, (db + 55) / 43));
        // Attaque rapide, relâchement plus lent : un halo qui « respire » avec la voix.
        smoothed = target > smoothed ? smoothed * 0.35 + target * 0.65 : smoothed * 0.86 + target * 0.14;
        const q = Math.round(smoothed * 40) / 40;
        if (q !== emitted && mountedRef.current) {
          emitted = q;
          setLevel(q);
        }
        s.raf = requestAnimationFrame(loop);
      };
      s.raf = requestAnimationFrame(loop);
    } catch {
      // Niveau sonore indisponible : l'enregistrement continue sans animation.
    }
  }, []);

  const finish = useCallback((s: Session): Promise<Blob> => {
    if (s.finishing) return s.finishing;
    const elapsed = s.startedAt ? performance.now() - s.startedAt : 0;
    clearTimers(s);
    if (mountedRef.current) {
      setDurationMs(Math.min(maxRef.current, elapsed));
      setLevel(0);
      setState('processing');
    }
    const run = async (): Promise<Blob> => {
      const recorded = await stopRecorder(s);
      releaseDevices(s);
      if (s.cancelled) throw new VoiceRecorderError('cancelled');
      if (elapsed < MIN_RECORDING_MS || recorded.size === 0) throw new VoiceRecorderError('too_short');
      let wav: Blob;
      try {
        wav = await blobToWav(recorded);
      } catch (err) {
        if (err instanceof AudioConversionError) throw new VoiceRecorderError(err.code === 'empty' ? 'too_short' : err.code === 'unsupported' ? 'unsupported' : 'decode', err.message);
        throw new VoiceRecorderError('decode');
      }
      if (s.cancelled) throw new VoiceRecorderError('cancelled');
      return wav;
    };
    const promise = run();
    s.finishing = promise;
    promise.then(
      () => {
        if (sessionRef.current !== s) return;
        sessionRef.current = null;
        if (!mountedRef.current) return;
        setDurationMs(0);
        setState('idle');
      },
      (err: unknown) => {
        if (sessionRef.current !== s) return;
        sessionRef.current = null;
        const e = err instanceof VoiceRecorderError ? err : new VoiceRecorderError('decode');
        if (e.code === 'cancelled') {
          if (mountedRef.current) setState('idle');
        } else fail(e);
      },
    );
    return promise;
  }, [fail]);

  const autoFinish = useCallback(
    (s: Session) => {
      if (s.finishing || sessionRef.current !== s) return;
      finish(s).then(
        (wav) => {
          if (!s.claimed && !s.cancelled) optionsRef.current.onAutoStop?.(wav);
        },
        (err: unknown) => {
          if (s.claimed || s.cancelled) return;
          const e = err instanceof VoiceRecorderError ? err : new VoiceRecorderError('decode');
          if (e.code !== 'cancelled') optionsRef.current.onAutoStopError?.(e);
        },
      );
    },
    [finish],
  );

  const start = useCallback(async () => {
    if (sessionRef.current) return;
    const support = getRecordingSupport();
    if (!support.supported) {
      fail(new VoiceRecorderError(support.code, support.message));
      return;
    }
    const s = newSession();
    sessionRef.current = s;
    setError(null);
    setDurationMs(0);
    setLevel(0);
    setState('requesting');

    // Contexte audio créé dans le geste de l'utilisateur (sinon iOS le laisse suspendu).
    const Ctx = getAudioContextCtor();
    if (Ctx) {
      try {
        s.audioCtx = new Ctx();
        void s.audioCtx.resume().catch(() => undefined);
      } catch {
        s.audioCtx = null;
      }
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (err) {
      const stillCurrent = sessionRef.current === s && !s.cancelled;
      teardown(s);
      if (!stillCurrent) return;
      sessionRef.current = null;
      fail(mapMicrophoneError(err));
      return;
    }
    s.stream = stream;
    if (sessionRef.current !== s || s.cancelled || !mountedRef.current) {
      teardown(s);
      return;
    }

    const mimeType = pickRecordingMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 64_000 } : { audioBitsPerSecond: 64_000 });
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch {
        teardown(s);
        sessionRef.current = null;
        fail(new VoiceRecorderError('unsupported'));
        return;
      }
    }
    s.recorder = recorder;
    s.mimeType = recorder.mimeType || mimeType || '';
    recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data && e.data.size > 0) s.chunks.push(e.data);
    };
    recorder.onerror = () => {
      if (sessionRef.current !== s || s.finishing) return;
      s.cancelled = true;
      sessionRef.current = null;
      teardown(s);
      fail(new VoiceRecorderError('recorder'));
    };
    // Micro débranché, appel entrant… : on garde ce qui a été dit.
    stream.getAudioTracks().forEach((track) => track.addEventListener('ended', () => autoFinish(s)));

    try {
      recorder.start(250);
    } catch {
      teardown(s);
      sessionRef.current = null;
      fail(new VoiceRecorderError('recorder'));
      return;
    }
    s.startedAt = performance.now();
    setState('recording');
    startLevelMeter(s);
    s.tick = window.setInterval(() => {
      if (mountedRef.current) setDurationMs(Math.min(maxRef.current, performance.now() - s.startedAt));
    }, 100);
    s.autoTimer = window.setTimeout(() => autoFinish(s), maxRef.current);
  }, [autoFinish, fail, startLevelMeter]);

  const stop = useCallback((): Promise<Blob> => {
    const s = sessionRef.current;
    if (!s) return Promise.reject(new VoiceRecorderError('cancelled', 'Aucun enregistrement en cours.'));
    if (!s.recorder) {
      // Encore en attente de l'autorisation du micro : rien à envoyer.
      s.cancelled = true;
      sessionRef.current = null;
      teardown(s);
      if (mountedRef.current) setState('idle');
      return Promise.reject(new VoiceRecorderError('cancelled'));
    }
    s.claimed = true;
    return finish(s);
  }, [finish]);

  const cancel = useCallback(() => {
    const s = sessionRef.current;
    if (s) {
      s.cancelled = true;
      sessionRef.current = null;
      teardown(s);
    }
    if (!mountedRef.current) return;
    setError(null);
    setLevel(0);
    setDurationMs(0);
    setState('idle');
  }, []);

  const reset = useCallback(() => {
    if (sessionRef.current) return;
    setError(null);
    setState('idle');
  }, []);

  return {
    state,
    error: error?.message ?? null,
    errorCode: error?.code ?? null,
    durationMs,
    level,
    maxDurationMs,
    start,
    stop,
    cancel,
    reset,
  };
}
