import { motion } from 'motion/react';
import { Check, ChefHat, RotateCcw } from 'lucide-react';
import type { RecipeStep } from '@shared/api-types';
import { Button, MinutesBadge, RingProgress } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP } from '@/lib/format';

export interface StepsSectionProps {
  steps: RecipeStep[];
  done: Set<number>;
  onToggle: (index: number) => void;
  onReset: () => void;
  onStartCooking: () => void;
  className?: string;
}

/** Étapes numérotées et cochables, avec la progression et l'accès au mode cuisine. */
export function StepsSection({ steps, done, onToggle, onReset, onStartCooking, className }: StepsSectionProps) {
  const total = steps.length;
  const count = done.size;
  const finished = total > 0 && count === total;

  return (
    <section aria-labelledby="steps-title" className={className}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          {total > 0 && (
            <RingProgress value={total ? count / total : 0} size={44} tone={finished ? 'basil' : 'tomato'} aria-label={`${count} étape${count > 1 ? 's' : ''} sur ${total}`}>
              <span className="text-[11px]">
                {count}/{total}
              </span>
            </RingProgress>
          )}
          <div>
            <h2 id="steps-title" className="font-display text-[22px] leading-tight font-semibold tracking-[-0.015em] text-ink">
              Préparation
            </h2>
            <p className="mt-0.5 text-[13px] text-ink-soft">{total ? 'Touchez une étape pour la cocher.' : 'Aucune étape renseignée.'}</p>
          </div>
        </div>
        {total > 0 && (
          <div className="flex items-center gap-1.5">
            {count > 0 && (
              <Button variant="ghost" size="sm" leftIcon={<RotateCcw />} onClick={onReset}>
                Recommencer
              </Button>
            )}
            <Button size="sm" variant="soft" leftIcon={<ChefHat />} onClick={onStartCooking}>
              Mode cuisine
            </Button>
          </div>
        )}
      </div>

      {total > 0 && (
        <ol className="space-y-2.5">
          {steps.map((step, i) => {
            const isDone = done.has(i);
            return (
              <li key={i}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isDone}
                  onClick={() => onToggle(i)}
                  className={cn(
                    'group flex w-full items-start gap-3.5 rounded-3xl border p-4 text-left transition-[background-color,border-color,box-shadow] duration-200 sm:gap-4 sm:p-5',
                    isDone ? 'border-basil/25 bg-basil-soft/50' : 'border-line/70 bg-surface shadow-soft hover:border-line-strong hover:shadow-card',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full font-display text-[17px] font-semibold transition-colors duration-200',
                      isDone ? 'bg-basil-strong text-white' : 'bg-tomato-soft text-tomato-ink group-hover:bg-tomato-strong group-hover:text-white',
                    )}
                    aria-hidden="true"
                  >
                    {isDone ? (
                      <motion.span initial={{ scale: 0.5, rotate: -20 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 500, damping: 18 }} className="inline-flex">
                        <Check className="size-[18px]" strokeWidth={3} />
                      </motion.span>
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="sr-only">Étape {i + 1}{NBSP}: </span>
                    <span className={cn('block text-[15.5px] leading-relaxed text-ink transition-opacity', isDone && 'text-ink-soft line-through decoration-ink-faint/60 decoration-1')}>{step.text}</span>
                    {step.minutes ? <MinutesBadge minutes={step.minutes} className="mt-2" /> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}

      {finished && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-4 flex items-center gap-3 rounded-3xl border border-basil/25 bg-basil-soft px-4 py-3.5 text-basil-ink"
          role="status"
        >
          <span className="text-3xl leading-none" aria-hidden="true">
            🍽️
          </span>
          <div>
            <p className="font-display text-lg font-semibold">Bon appétit{NBSP}!</p>
            <p className="text-sm">Toutes les étapes sont faites. Pensez à cocher le repas dans la semaine pour garder l’historique.</p>
          </div>
        </motion.div>
      )}
    </section>
  );
}
