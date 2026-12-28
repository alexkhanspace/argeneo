import type { BudgetAdvice } from '@shared/api-types';
import { Skeleton } from '@/components/ui';
import { formatEuros } from '@/lib/format';
import { BUDGET_LEVELS, type BudgetLevel } from './constants';
import { RadioCards } from './RadioCards';

export interface BudgetLevelCardsProps {
  advice: BudgetAdvice | undefined;
  value: BudgetLevel | null;
  onChange: (level: BudgetLevel) => void;
  className?: string;
}

/** Les trois niveaux du budget conseillé, avec leur montant hebdomadaire. */
export function BudgetLevelCards({ advice, value, onChange, className = 'sm:grid-cols-3' }: BudgetLevelCardsProps) {
  if (!advice) {
    return (
      <div className={`grid grid-cols-1 gap-2 ${className}`} aria-hidden="true">
        {BUDGET_LEVELS.map((l) => (
          <Skeleton key={l.code} className="h-28 w-full" />
        ))}
      </div>
    );
  }
  return (
    <RadioCards<BudgetLevel>
      aria-label="Niveau de budget"
      className={className}
      value={value}
      onChange={onChange}
      options={BUDGET_LEVELS.map((l) => ({
        value: l.code,
        emoji: l.emoji,
        label: l.label,
        description: (
          <>
            <span className="tabular block font-display text-[22px] leading-tight font-semibold text-ink">
              {formatEuros(advice.levels[l.code], { auto: true })}
              <span className="font-sans text-xs font-semibold text-ink-soft"> / semaine</span>
            </span>
            <span className="mt-0.5 block">{l.description}</span>
          </>
        ),
      }))}
    />
  );
}
