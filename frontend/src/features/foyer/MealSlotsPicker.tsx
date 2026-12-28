import { Check } from 'lucide-react';
import type { MealSlot } from '@shared/api-types';
import { cn } from '@/lib/cn';
import { SLOT_ORDER } from '@/lib/format';
import { MEAL_SLOT_OPTIONS } from './constants';

export interface MealSlotsPickerProps {
  value: MealSlot[];
  onChange: (slots: MealSlot[]) => void;
  /** Disposition : colonnes (onboarding) ou lignes compactes (réglages). */
  layout?: 'cards' | 'rows';
  className?: string;
}

/** Repas à planifier (au moins un). Le dernier créneau coché ne peut pas être décoché. */
export function MealSlotsPicker({ value, onChange, layout = 'cards', className }: MealSlotsPickerProps) {
  const toggle = (slot: MealSlot) => {
    const has = value.includes(slot);
    if (has && value.length === 1) return;
    const next = has ? value.filter((s) => s !== slot) : [...value, slot];
    onChange(SLOT_ORDER.filter((s) => next.includes(s)));
  };
  return (
    <div role="group" aria-label="Repas à planifier" className={cn('grid grid-cols-1 gap-2', layout === 'cards' ? 'sm:grid-cols-3' : '', className)}>
      {MEAL_SLOT_OPTIONS.map((o) => {
        const on = value.includes(o.value);
        const locked = on && value.length === 1;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            aria-disabled={locked || undefined}
            title={locked ? 'Au moins un repas doit rester planifié' : undefined}
            onClick={() => toggle(o.value)}
            className={cn(
              'group relative flex min-h-14 w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.99]',
              layout === 'cards' && 'sm:flex-col sm:items-start sm:gap-2 sm:py-4',
              on ? 'border-basil bg-basil-soft/70' : 'border-line-strong bg-surface hover:bg-surface-2',
              locked && 'cursor-not-allowed',
            )}
          >
            <span className={cn('text-2xl leading-none', layout === 'cards' && 'sm:text-3xl')} aria-hidden="true">
              {o.emoji}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold text-ink">{o.label}</span>
              <span className="block text-[13px] text-ink-soft">{o.hint}</span>
            </span>
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex size-6 shrink-0 items-center justify-center rounded-lg border-2 transition-colors',
                layout === 'cards' && 'sm:absolute sm:top-3 sm:right-3',
                on ? 'border-basil-strong bg-basil-strong text-white' : 'border-line-strong bg-surface',
              )}
            >
              {on && <Check className="size-3.5" strokeWidth={3.5} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
