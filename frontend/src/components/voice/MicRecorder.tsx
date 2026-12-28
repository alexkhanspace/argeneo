import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Mic, MicOff, Square, X } from 'lucide-react';
import { errorMessage } from '@/api/client';
import { Button, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { getRecordingSupport, useVoiceRecorder, VoiceRecorderError } from '@/lib/audio/useVoiceRecorder';

/**
 * Bouton d'enregistrement micro (agent gemini).
 * Appuyer pour démarrer, appuyer de nouveau pour terminer : onAudio reçoit alors un Blob
 * audio/wav (PCM 16 bits, 16 kHz, mono). Arrêt automatique à 90 s (onAudio est aussi appelé).
 *   <MicRecorder onAudio={async (wav) => { await parse.mutateAsync(wav); }} busy={parse.isPending} />
 * Si onAudio renvoie une promesse, le bouton reste en état « analyse » jusqu'à sa fin ;
 * une promesse rejetée affiche son message sous le bouton.
 */
export interface MicRecorderProps {
  onAudio: (wav: Blob) => void | Promise<void>;
  disabled?: boolean;
  busy?: boolean;
  size?: 'md' | 'lg';
  label?: string;
  className?: string;
}

const SIZES = {
  md: { button: 64, area: 116, ring: 78, icon: 'size-7', stopIcon: 'size-5', spinner: 'md', timer: 'text-2xl', title: 'text-[15px]' },
  lg: { button: 92, area: 164, ring: 110, icon: 'size-10', stopIcon: 'size-7', spinner: 'lg', timer: 'text-[32px]', title: 'text-base' },
} as const;

/** « 0:07 », « 1:30 ». */
function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** « 7 secondes », « 1 minute 30 secondes » (lecteurs d'écran). */
function spokenDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (m) parts.push(`${m} minute${m > 1 ? 's' : ''}`);
  if (s || !m) parts.push(`${s} seconde${s > 1 ? 's' : ''}`);
  return parts.join(' ');
}

export function MicRecorder({ onAudio, disabled = false, busy = false, size = 'lg', label, className }: MicRecorderProps) {
  const dims = SIZES[size];
  const reducedMotion = usePrefersReducedMotion();
  const [delivering, setDelivering] = useState(false);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [support] = useState(getRecordingSupport);

  const mountedRef = useRef(true);
  const onAudioRef = useRef(onAudio);
  useEffect(() => {
    onAudioRef.current = onAudio;
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const deliver = useCallback(async (wav: Blob) => {
    setDeliveryError(null);
    setDelivering(true);
    try {
      await onAudioRef.current(wav);
    } catch (err) {
      if (mountedRef.current) setDeliveryError(errorMessage(err));
    } finally {
      if (mountedRef.current) setDelivering(false);
    }
  }, []);

  const rec = useVoiceRecorder({ onAutoStop: (wav) => void deliver(wav) });
  const recording = rec.state === 'recording';
  const requesting = rec.state === 'requesting';
  const working = busy || delivering || rec.state === 'processing';
  const unavailable = !support.supported;
  const buttonDisabled = !recording && (disabled || working || requesting || unavailable);
  const dimmed = buttonDisabled && !working && !requesting;

  const onPress = async () => {
    if (recording) {
      try {
        const wav = await rec.stop();
        await deliver(wav);
      } catch (err) {
        // Erreur déjà affichée par le hook (état « error ») ; une annulation reste silencieuse.
        if (!(err instanceof VoiceRecorderError) && mountedRef.current) setDeliveryError(errorMessage(err));
      }
      return;
    }
    if (buttonDisabled) return;
    setDeliveryError(null);
    await rec.start();
  };

  const remainingMs = rec.maxDurationMs - rec.durationMs;
  const nearEnd = recording && remainingMs <= 10_000;
  const progress = recording ? Math.min(1, rec.durationMs / rec.maxDurationMs) : 0;
  const ringR = dims.ring / 2 - 2;
  const ringC = 2 * Math.PI * ringR;
  const errorText = unavailable ? support.message : rec.state === 'error' ? rec.error : deliveryError;
  const showTimer = recording || rec.state === 'processing';

  let title: string;
  let subtitle: string | null = null;
  let ariaLabel: string;
  if (working) {
    title = 'Analyse en cours…';
    subtitle = 'Un instant, Kourses traite votre message.';
    ariaLabel = 'Analyse en cours';
  } else if (recording) {
    title = 'Je vous écoute…';
    subtitle = nearEnd ? `Arrêt automatique dans ${Math.max(1, Math.ceil(remainingMs / 1000))}\u00A0s` : 'Appuyez pour terminer';
    ariaLabel = 'Terminer l’enregistrement';
  } else if (requesting) {
    title = 'Autorisation du micro…';
    subtitle = 'Acceptez l’accès au micro demandé par le navigateur.';
    ariaLabel = 'Autorisation du micro en cours';
  } else if (unavailable) {
    title = 'Micro indisponible';
    ariaLabel = 'Micro indisponible';
  } else {
    title = label ?? 'Appuyez pour parler';
    subtitle = errorText ? 'Appuyez sur le micro pour réessayer.' : 'Parlez naturellement, puis appuyez de nouveau pour terminer.';
    ariaLabel = label ? `${label}\u00A0: commencer l’enregistrement` : 'Commencer l’enregistrement';
  }

  return (
    <div className={cn('flex flex-col items-center text-center', className)}>
      <div className="relative flex items-center justify-center" style={{ width: dims.area, height: dims.area }}>
        {/* Halos : ils suivent le niveau sonore pendant l'enregistrement. */}
        <span
          aria-hidden="true"
          className={cn('absolute rounded-full bg-tomato/12 dark:bg-tomato/20 transition-[transform,opacity] duration-100 ease-out', recording ? 'opacity-100' : 'opacity-0')}
          style={{ width: dims.button, height: dims.button, transform: `scale(${recording ? 1.2 + rec.level * 0.58 : 1})` }}
        />
        <span
          aria-hidden="true"
          className={cn('absolute rounded-full bg-tomato/20 dark:bg-tomato/30 transition-[transform,opacity] duration-100 ease-out', recording ? 'opacity-100' : 'opacity-0')}
          style={{ width: dims.button, height: dims.button, transform: `scale(${recording ? 1.08 + rec.level * 0.3 : 1})` }}
        />
        {recording && !reducedMotion && (
          <motion.span
            aria-hidden="true"
            className="absolute rounded-full border-2 border-tomato/45"
            style={{ width: dims.button, height: dims.button }}
            initial={{ scale: 1, opacity: 0.7 }}
            animate={{ scale: 1.75, opacity: 0 }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
          />
        )}
        {!recording && !buttonDisabled && (
          <span aria-hidden="true" className="absolute rounded-full bg-tomato-soft" style={{ width: dims.button + 24, height: dims.button + 24 }} />
        )}

        {/* Progression vers la durée maximale. */}
        {recording && (
          <svg aria-hidden="true" width={dims.ring} height={dims.ring} viewBox={`0 0 ${dims.ring} ${dims.ring}`} className="pointer-events-none absolute -rotate-90">
            <circle cx={dims.ring / 2} cy={dims.ring / 2} r={ringR} fill="none" stroke="var(--color-surface)" strokeOpacity="0.8" strokeWidth="3" />
            <circle
              cx={dims.ring / 2}
              cy={dims.ring / 2}
              r={ringR}
              fill="none"
              stroke={nearEnd ? 'var(--color-saffron)' : 'var(--color-tomato-strong)'}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={ringC}
              strokeDashoffset={ringC * (1 - progress)}
              className="transition-[stroke-dashoffset] duration-100 ease-linear"
            />
          </svg>
        )}

        <button
          type="button"
          onClick={() => void onPress()}
          disabled={buttonDisabled}
          aria-label={ariaLabel}
          aria-busy={working || requesting || undefined}
          className={cn(
            'relative z-10 inline-flex items-center justify-center rounded-full bg-tomato-strong text-white outline-offset-4 select-none',
            'transition-[transform,background-color,box-shadow,opacity] duration-150 ease-out active:scale-[0.94] enabled:hover:bg-[#c23a24]',
            dimmed ? 'opacity-45 shadow-none' : recording ? 'shadow-[0_10px_30px_-8px_rgb(212_66_43/0.7)]' : 'shadow-glow',
            working || requesting ? 'disabled:cursor-wait' : 'disabled:cursor-not-allowed',
          )}
          style={{ width: dims.button, height: dims.button }}
        >
          {working || requesting ? (
            <Spinner size={dims.spinner} label="" />
          ) : recording ? (
            <Square className={cn(dims.stopIcon, 'fill-current')} aria-hidden="true" />
          ) : unavailable ? (
            <MicOff className={dims.icon} aria-hidden="true" />
          ) : (
            <Mic className={dims.icon} aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Minuteur : hors de la région « live » (il change toutes les 100 ms). */}
      <div
        role={showTimer ? 'timer' : undefined}
        aria-label={showTimer ? `Durée enregistrée\u00A0: ${spokenDuration(rec.durationMs)}` : undefined}
        aria-hidden={showTimer ? undefined : true}
        className={cn('tabular font-display leading-none font-semibold tracking-[-0.01em] transition-colors', dims.timer, showTimer ? 'text-ink' : 'text-ink-faint/70')}
      >
        <span aria-hidden="true">{formatClock(rec.durationMs)}</span>
        <span aria-hidden="true" className="ml-1.5 align-middle font-sans text-sm font-medium text-ink-faint">
          / {formatClock(rec.maxDurationMs)}
        </span>
      </div>

      <div aria-live="polite" className="mt-2 flex max-w-xs flex-col items-center gap-1">
        <p className={cn('font-semibold', dims.title, dimmed ? 'text-ink-soft' : 'text-ink')}>{title}</p>
        {subtitle && <p className={cn('text-sm', nearEnd ? 'font-semibold text-saffron-ink' : 'text-ink-soft')}>{subtitle}</p>}
      </div>

      {errorText && !recording && !working && !requesting && (
        <p role="alert" className="mt-3 max-w-sm rounded-2xl bg-danger-soft px-4 py-2.5 text-sm font-medium text-danger-ink">
          {errorText}
        </p>
      )}

      <div className={cn('mt-2 h-9', !recording && 'invisible')}>
        <Button variant="ghost" size="sm" leftIcon={<X />} onClick={rec.cancel} tabIndex={recording ? undefined : -1}>
          Annuler
        </Button>
      </div>
    </div>
  );
}
