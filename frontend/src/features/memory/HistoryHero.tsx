import type { StatsResponse } from '@shared/api-types';
import { Blob, ProgressBar } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatEuros, NBSP, plural } from '@/lib/format';

/** Ticket de caisse illustré (montants de la période), posé sur des formes organiques. */
function ReceiptIllustration({ lines, className }: { lines: { label: string; value: string }[]; className?: string }) {
  return (
    <div className={cn('relative h-[176px] w-[150px] shrink-0', className)} aria-hidden="true">
      <Blob className="absolute -inset-5 size-[calc(100%+2.5rem)]" color="var(--color-basil-soft)" seed="historique" />
      <Blob className="absolute -top-3 -right-5 size-20 rotate-45 opacity-80" color="var(--color-saffron-soft)" seed="historique2" />
      <div className="absolute top-2 left-4 w-[118px] rotate-[5deg] rounded-t-xl bg-surface px-3 pt-3 pb-5 shadow-lift [clip-path:polygon(0_0,100%_0,100%_calc(100%-8px),92%_100%,84%_calc(100%-8px),76%_100%,68%_calc(100%-8px),60%_100%,52%_calc(100%-8px),44%_100%,36%_calc(100%-8px),28%_100%,20%_calc(100%-8px),12%_100%,4%_calc(100%-8px),0_100%)]">
        <div className="mb-2 text-center text-[10px] font-bold tracking-[0.12em] text-ink-soft uppercase">Kourses</div>
        <div className="flex flex-col gap-1.5">
          {lines.map((l) => (
            <div key={l.label} className="flex items-baseline justify-between gap-1 text-[10px] leading-none">
              <span className="truncate text-ink-soft">{l.label}</span>
              <span className="tabular font-bold text-ink">{l.value}</span>
            </div>
          ))}
        </div>
        <div className="mt-2.5 border-t border-dashed border-line-strong pt-2">
          <div className="flex h-5 items-end gap-[2px]">
            {[3, 5, 2, 6, 4, 7, 3, 5, 6, 2, 4, 6].map((h, i) => (
              <span key={i} className="w-[5px] rounded-t-[2px] bg-basil/55" style={{ height: `${h * 2.6}px` }} />
            ))}
          </div>
        </div>
      </div>
      <span className="absolute -bottom-1 left-0 animate-float text-[40px] leading-none drop-shadow-[0_6px_10px_rgb(74_46_24/0.2)]">🛒</span>
      <span className="absolute right-0 bottom-4 animate-float text-2xl leading-none [animation-delay:-3s]">🥕</span>
    </div>
  );
}

export interface HistoryHeroProps {
  stats: StatsResponse;
}

/** Bilan de la période : dépenses (réelles, sinon estimées) face au budget, anti-gaspillage. */
export function HistoryHero({ stats }: HistoryHeroProps) {
  const t = stats.totals;
  const weeksCount = stats.period?.weeks ?? stats.weeks.length;
  const actual = t?.actualCents ?? null;
  const estimated = t?.estimatedCents ?? null;
  const budget = t?.budgetCents ?? null;
  const main = actual ?? estimated;
  const mainLabel = actual !== null ? 'dépensés (tickets)' : 'estimés (menus)';
  const ratio = main !== null && budget ? main / budget : null;
  const diff = main !== null && budget ? budget - main : null;
  const avg = t?.avgWeeklyActualCents ?? null;
  const period = stats.period ? `Du ${formatDateFr(stats.period.from, 'short')} au ${formatDateFr(stats.period.to, 'short')}` : null;

  return (
    <section
      aria-label="Bilan de la période"
      className="relative mb-6 overflow-hidden rounded-[32px] border border-basil/15 bg-[linear-gradient(135deg,var(--color-basil-soft)_0%,var(--color-surface)_58%,var(--color-saffron-soft)_135%)] p-5 shadow-card sm:p-7"
    >
      <span className="bg-grain pointer-events-none absolute inset-0 opacity-30 mix-blend-multiply dark:opacity-10" aria-hidden="true" />
      <div className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 [grid-template-areas:'head_art'_'body_body'] sm:gap-x-8 sm:[grid-template-areas:'head_art'_'body_art']">
        <div className="min-w-0 [grid-area:head] sm:self-end">
          <p className="text-xs font-bold tracking-[0.1em] text-basil-ink uppercase">{weeksCount > 1 ? `${weeksCount}${NBSP}dernières semaines` : 'Cette semaine'}</p>
          {period && <p className="mt-0.5 text-xs text-ink-soft">{period}</p>}
          <p className="mt-2 font-display text-[40px] leading-none font-semibold tracking-[-0.03em] text-ink sm:text-[52px]">
            {formatEuros(main, { compact: true })}
            <span className="mt-1 block font-sans text-[15px] font-semibold tracking-normal text-ink-soft min-[420px]:mt-0 min-[420px]:ml-2 min-[420px]:inline sm:text-lg">
              {main !== null ? mainLabel : 'pas encore de montant'}
            </span>
          </p>
        </div>
        <ReceiptIllustration
          className="-my-3 -mr-4 scale-[0.78] [grid-area:art] sm:row-span-2 sm:my-0 sm:mr-2 sm:scale-100"
          lines={[
            { label: 'Budget', value: formatEuros(budget, { compact: true }) },
            { label: 'Estimé', value: formatEuros(estimated, { compact: true }) },
            { label: 'Réel', value: formatEuros(actual, { compact: true }) },
          ]}
        />
        <div className="min-w-0 [grid-area:body] sm:self-start">
          {ratio !== null && budget !== null && (
            <div className="mt-4 max-w-md">
              <ProgressBar value={ratio} tone="auto" size="sm" aria-label={`${Math.round(ratio * 100)}${NBSP}% du budget de la période`} />
              <p className={cn('mt-2 text-[15px] leading-snug font-medium', diff !== null && diff < 0 ? 'text-tomato-ink' : 'text-basil-ink')}>
                {diff === null
                  ? null
                  : diff >= 0
                    ? `${formatEuros(diff, { compact: true })} sous le budget de ${formatEuros(budget, { compact: true })}`
                    : `${formatEuros(-diff, { compact: true })} au-dessus du budget de ${formatEuros(budget, { compact: true })}`}
              </p>
            </div>
          )}
          {ratio === null && (
            <p className="mt-3 max-w-md text-[15px] leading-snug text-ink-soft">
              {budget ? 'Saisissez vos tickets de caisse pour comparer au budget.' : 'Définissez un budget hebdomadaire dans les réglages du foyer pour suivre l’écart.'}
            </p>
          )}
          <ul className="mt-4 flex flex-wrap gap-1.5 text-xs font-semibold text-ink" aria-label="En bref">
            {avg !== null && (
              <li className="inline-flex h-7 items-center gap-1 rounded-full bg-surface/80 px-2.5 shadow-soft">
                <span aria-hidden="true">🧾</span> {formatEuros(avg, { compact: true })} par semaine en moyenne
              </li>
            )}
            {stats.pantryUsedCount > 0 && (
              <li className="inline-flex h-7 items-center gap-1 rounded-full bg-surface/80 px-2.5 shadow-soft">
                <span aria-hidden="true">🥫</span> {stats.pantryUsedCount}
                {NBSP}
                {plural(stats.pantryUsedCount, 'produit utilisé', 'produits utilisés')}
              </li>
            )}
            {stats.pantryThrownCount > 0 && (
              <li className="inline-flex h-7 items-center gap-1 rounded-full bg-surface/80 px-2.5 shadow-soft">
                <span aria-hidden="true">🗑️</span> {stats.pantryThrownCount}
                {NBSP}
                {plural(stats.pantryThrownCount, 'jeté', 'jetés')}
              </li>
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}
