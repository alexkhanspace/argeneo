import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, MotionConfig, motion, type PanInfo } from 'motion/react';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRight, Check, ListChecks, Pause, Play, Timer, X } from 'lucide-react';
import type { IngredientDto, RecipeStep } from '@shared/api-types';
import { Button, Checkbox, IconButton, ProgressBar } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP } from '@/lib/format';

export interface CookingModeProps {
  open: boolean;
  onClose: () => void;
  title: string;
  steps: RecipeStep[];
  ingredients: IngredientDto[];
  servings: number;
  startAt: number;
  onStepDone: (index: number) => void;
  onFinish: () => void;
}

interface TimerState {
  step: number;
  totalMs: number;
  remainingMs: number;
  running: boolean;
  endsAt: number | null;
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Bip court (minuteur terminé) ; silencieux si l'audio est indisponible. */
function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [0, 0.35, 0.7].forEach((t) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, now + t);
      gain.gain.exponentialRampToValueAtTime(0.25, now + t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + t);
      osc.stop(now + t + 0.3);
    });
    window.setTimeout(() => void ctx.close(), 1500);
  } catch {
    // Audio indisponible : la vibration et le message suffisent.
  }
}

/** Garde l'écran allumé pendant la cuisine (si le navigateur le permet). */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    type Sentinel = { release: () => Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<Sentinel> } };
    if (!nav.wakeLock) return;
    let sentinel: Sentinel | null = null;
    let cancelled = false;
    const request = () => {
      nav.wakeLock
        ?.request('screen')
        .then((s) => {
          if (cancelled) void s.release();
          else sentinel = s;
        })
        .catch(() => undefined);
    };
    request();
    const onVisible = () => {
      if (document.visibilityState === 'visible') request();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release().catch(() => undefined);
    };
  }, [active]);
}

/** Mode cuisine plein écran : une étape à la fois, en grand, minuteur et ingrédients à portée. */
export function CookingMode(props: CookingModeProps) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <MotionConfig reducedMotion="user">
      <AnimatePresence>{props.open && <CookingLayer {...props} />}</AnimatePresence>
    </MotionConfig>,
    document.body,
  );
}

function CookingLayer({ onClose, title, steps, ingredients, servings, startAt, onStepDone, onFinish }: CookingModeProps) {
  const total = steps.length;
  const [index, setIndex] = useState(() => Math.min(Math.max(0, startAt), Math.max(0, total - 1)));
  const [direction, setDirection] = useState(1);
  const [showIngredients, setShowIngredients] = useState(false);
  const [gathered, setGathered] = useState<Set<string>>(new Set());
  const [timer, setTimer] = useState<TimerState | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useWakeLock(true);

  const step = steps[index];
  const isLast = index === total - 1;

  const go = useCallback(
    (next: number) => {
      if (next < 0 || next >= total) return;
      setDirection(next > index ? 1 : -1);
      if (next > index) onStepDone(index);
      setIndex(next);
    },
    [index, total, onStepDone],
  );

  const finish = useCallback(() => {
    onStepDone(index);
    onFinish();
  }, [index, onStepDone, onFinish]);

  // Défilement bloqué, focus initial, Échap et flèches.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => closeRef.current?.focus({ preventScroll: true }), 40);
    return () => {
      window.clearTimeout(t);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (showIngredients) setShowIngredients(false);
        else onClose();
      } else if (e.key === 'ArrowRight' && !showIngredients) {
        e.preventDefault();
        if (isLast) finish();
        else go(index + 1);
      } else if (e.key === 'ArrowLeft' && !showIngredients) {
        e.preventDefault();
        go(index - 1);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go, index, isLast, finish, onClose, showIngredients]);

  // Minuteur (les effets de fin sont déclenchés hors des mises à jour d'état).
  const timerRef = useRef<TimerState | null>(null);
  useEffect(() => {
    timerRef.current = timer;
  }, [timer]);
  useEffect(() => {
    if (!timer?.running || timer.endsAt === null) return;
    const id = window.setInterval(() => {
      const t = timerRef.current;
      if (!t || !t.running || t.endsAt === null) return;
      const remaining = t.endsAt - Date.now();
      if (remaining <= 0) {
        window.clearInterval(id);
        timerRef.current = null;
        setTimer(null);
        beep();
        navigator.vibrate?.([250, 120, 250, 120, 250]);
        toast.success(`Minuteur terminé${NBSP}: étape ${t.step + 1}`, { duration: 10_000 });
        return;
      }
      setTimer({ ...t, remainingMs: remaining });
    }, 250);
    return () => window.clearInterval(id);
  }, [timer?.running, timer?.endsAt]);

  const startTimer = (minutes: number) => {
    const ms = minutes * 60_000;
    setTimer({ step: index, totalMs: ms, remainingMs: ms, running: true, endsAt: Date.now() + ms });
  };
  const toggleTimer = () =>
    setTimer((t) => {
      if (!t) return t;
      if (t.running) return { ...t, running: false, endsAt: null, remainingMs: Math.max(0, (t.endsAt ?? Date.now()) - Date.now()) };
      return { ...t, running: true, endsAt: Date.now() + t.remainingMs };
    });

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x < -80 || info.velocity.x < -500) {
      if (!isLast) go(index + 1);
    } else if (info.offset.x > 80 || info.velocity.x > 500) go(index - 1);
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={`Mode cuisine${NBSP}: ${title}`}
      className="fixed inset-0 z-[90] flex flex-col bg-canvas text-ink"
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
    >
      <header className="flex shrink-0 items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 sm:px-8">
        <IconButton ref={closeRef} aria-label="Quitter le mode cuisine" icon={<X />} variant="outline" onClick={onClose} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-bold tracking-[0.1em] text-tomato-ink uppercase">Mode cuisine</p>
          <p className="truncate font-display text-lg leading-tight font-semibold">{title}</p>
        </div>
        {timer && (
          <button
            type="button"
            onClick={toggleTimer}
            className={cn('tabular inline-flex h-11 items-center gap-2 rounded-full px-4 font-display text-lg font-semibold shadow-soft', timer.running ? 'bg-saffron-strong text-[#2b2118]' : 'bg-surface-3 text-ink')}
            aria-label={timer.running ? `Mettre le minuteur en pause (${formatClock(timer.remainingMs)})` : `Reprendre le minuteur (${formatClock(timer.remainingMs)})`}
          >
            {timer.running ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
            {formatClock(timer.remainingMs)}
          </button>
        )}
        <Button variant="outline" leftIcon={<ListChecks />} onClick={() => setShowIngredients(true)} className="max-sm:w-11 max-sm:px-0" aria-label="Ingrédients">
          <span className="max-sm:hidden">Ingrédients</span>
        </Button>
      </header>

      <div className="shrink-0 px-4 sm:px-8">
        <ProgressBar value={total ? (index + 1) / total : 0} size="xs" aria-label={`Étape ${index + 1} sur ${total}`} />
      </div>

      <main className="relative min-h-0 flex-1 overflow-hidden">
        {total === 0 ? (
          <div className="flex h-full items-center justify-center p-8 text-center text-lg text-ink-soft">Cette recette n’a pas encore d’étapes.</div>
        ) : (
          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            <motion.div
              key={index}
              custom={direction}
              initial={{ opacity: 0, x: direction * 60 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: direction * -60 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.25}
              onDragEnd={onDragEnd}
              className="absolute inset-0 flex touch-pan-y flex-col overflow-y-auto px-6 py-8 sm:px-12 sm:py-12"
            >
              <div className="mx-auto my-auto w-full max-w-3xl">
                <p className="flex items-baseline gap-2 font-display font-semibold text-tomato-ink">
                  <span className="text-[56px] leading-none sm:text-[72px]">{index + 1}</span>
                  <span className="text-lg text-ink-soft">/ {total}</span>
                </p>
                <p className="mt-6 font-display text-[26px] leading-[1.35] font-medium tracking-[-0.01em] text-ink sm:text-[36px]" aria-live="polite">
                  {step?.text}
                </p>
                {step?.minutes ? (
                  <div className="mt-8">
                    {timer && timer.step === index ? (
                      <p className="text-[15px] text-ink-soft">Minuteur lancé pour cette étape.</p>
                    ) : (
                      <Button variant="soft" tone="saffron" size="lg" leftIcon={<Timer />} onClick={() => startTimer(step.minutes ?? 0)}>
                        Minuteur {step.minutes}
                        {NBSP}min
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <footer className="flex shrink-0 items-center gap-3 border-t border-line/70 bg-surface px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-8">
        <Button variant="outline" size="lg" leftIcon={<ArrowLeft />} onClick={() => go(index - 1)} disabled={index === 0} className="max-sm:px-4">
          <span className="max-sm:sr-only">Précédente</span>
        </Button>
        <div className="flex flex-1 justify-center gap-1.5" aria-hidden="true">
          {total <= 12 &&
            steps.map((_, i) => <span key={i} className={cn('h-2 rounded-full transition-all duration-200', i === index ? 'w-6 bg-tomato' : i < index ? 'w-2 bg-basil' : 'w-2 bg-line-strong')} />)}
        </div>
        {isLast ? (
          <Button size="lg" tone="basil" leftIcon={<Check />} onClick={finish}>
            Terminé
          </Button>
        ) : (
          <Button size="lg" rightIcon={<ArrowRight />} onClick={() => go(index + 1)}>
            Suivante
          </Button>
        )}
      </footer>

      <AnimatePresence>
        {showIngredients && (
          <motion.div className="fixed inset-0 z-[91] flex justify-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <button type="button" className="absolute inset-0 bg-overlay" aria-label="Fermer les ingrédients" onClick={() => setShowIngredients(false)} />
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-label="Ingrédients"
              className="relative flex h-full w-[min(92vw,420px)] flex-col rounded-l-[28px] bg-surface shadow-pop"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 400, damping: 40 }}
            >
              <div className="flex items-center justify-between gap-3 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-3">
                <div>
                  <h2 className="font-display text-xl font-semibold">Ingrédients</h2>
                  <p className="text-[13px] text-ink-soft">
                    Pour {servings}
                    {NBSP}portion{servings > 1 ? 's' : ''} · cochez ce qui est prêt
                  </p>
                </div>
                <IconButton aria-label="Fermer" icon={<X />} size="sm" onClick={() => setShowIngredients(false)} />
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                {ingredients.map((i) => (
                  <li key={i.id} className="border-b border-line/60 last:border-b-0">
                    <Checkbox
                      checked={gathered.has(i.id)}
                      onChange={(v) =>
                        setGathered((s) => {
                          const n = new Set(s);
                          if (v) n.add(i.id);
                          else n.delete(i.id);
                          return n;
                        })
                      }
                      label={<span className={cn('text-[16px]', gathered.has(i.id) && 'text-ink-soft line-through')}>{i.display}</span>}
                      description={i.optional ? 'Facultatif' : undefined}
                      shape="round"
                      className="py-2"
                    />
                  </li>
                ))}
              </ul>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
