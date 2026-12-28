import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CheckCheck, PartyPopper, Sparkles } from 'lucide-react';
import type { ShoppingListDetail } from '@shared/api-types';
import { BudgetGauge, Button, ProgressBar, RingProgress } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, formatWeekRange, NBSP, plural } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { useRefMaps } from '@/api/queries/reference';
import { useWeek } from '@/api/queries/weeks';

/** Emojis distincts des articles de la liste (illustration « caddie »), non cochés d'abord. */
function listEmojis(list: ShoppingListDetail, rayonEmoji: (code: string) => string | undefined, max: number): string[] {
  const out: string[] = [];
  const ordered = [...list.items].sort((a, b) => Number(a.checked) - Number(b.checked));
  for (const it of ordered) {
    const e = foodEmojiFor(it.label, rayonEmoji(it.rayon) ?? '🛒');
    if (!out.includes(e)) out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'basil' | 'tomato' | 'saffron' }) {
  return (
    <div className="min-w-0 rounded-2xl bg-surface/75 px-3 py-2 shadow-soft backdrop-blur dark:bg-surface-2/80">
      <dt className="truncate text-[11px] font-bold tracking-[0.06em] text-ink-soft uppercase">{label}</dt>
      <dd className={cn('tabular mt-0.5 truncate font-display text-[17px] leading-tight font-semibold', tone === 'tomato' ? 'text-tomato-ink' : tone === 'saffron' ? 'text-saffron-ink' : tone === 'basil' ? 'text-basil-ink' : 'text-ink')}>{value}</dd>
    </div>
  );
}

export interface ShoppingSummaryProps {
  list: ShoppingListDetail;
  onGenerate: () => void;
  generating: boolean;
  /** Bouton « J'ai fini mes courses » (colonne latérale sur ordinateur). */
  onFinish?: () => void;
  finishDisabled?: boolean;
  className?: string;
}

/** Résumé illustré : jauge du budget, progression du caddie, totaux et génération depuis le menu. */
export function ShoppingSummary({ list, onGenerate, generating, onFinish, finishDisabled, className }: ShoppingSummaryProps) {
  const { rayon } = useRefMaps();
  const total = list.itemCount;
  const checked = list.checkedCount;
  const ratio = total ? checked / total : 0;
  const inCart = list.checkedEstimatedCents ?? 0;
  const left = Math.max(0, list.estimatedCents - inCart);
  const emojis = listEmojis(list, (c) => rayon(c)?.emoji, 6);
  const generated = !!list.generatedAt;
  // Courses en plusieurs passages : les tickets déjà enregistrés pour la semaine (autres listes,
  // dépenses saisies à la main) entament le même budget que cette liste.
  const week = useWeek(list.status === 'active' && list.budgetCents != null ? list.weekStartDate : null);
  const spentBefore = week.data ? Math.max(0, (week.data.actualCostCents ?? 0) - (list.actualCents ?? 0)) : 0;

  return (
    <section
      aria-label="Résumé de la liste"
      className={cn(
        'relative overflow-hidden rounded-[32px] border border-basil/15 bg-[linear-gradient(140deg,var(--color-basil-soft)_0%,var(--color-surface)_58%,var(--color-saffron-soft)_135%)] p-5 shadow-card sm:p-6',
        className,
      )}
    >
      <span className="bg-grain pointer-events-none absolute inset-0 opacity-30 mix-blend-multiply dark:opacity-10" aria-hidden="true" />
      <div className="relative">
        <p className="text-xs font-bold tracking-[0.1em] text-basil-ink uppercase">
          {list.weekStartDate ? `Semaine du ${formatWeekRange(list.weekStartDate)}` : 'Liste en cours'}
        </p>

        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="-ml-1 flex shrink-0 flex-col items-center">
            <BudgetGauge valueCents={list.estimatedCents + spentBefore} budgetCents={list.budgetCents} label="Estimé" size="sm" />
            {spentBefore > 0 && (
              <p className="tabular mt-1 max-w-[168px] text-center text-xs text-ink-soft">
                dont {formatEuros(spentBefore)} déjà dépensés cette semaine
              </p>
            )}
          </div>
          <div className="flex min-w-0 flex-col items-center text-center">
            <RingProgress value={ratio} size={92} thickness={10} tone="basil" aria-label={`${checked} articles pris sur ${total}`}>
              <span className="flex flex-col items-center leading-none">
                <span className="font-display text-[22px] font-semibold text-ink">
                  {checked}
                  <span className="text-[15px] text-ink-soft">/{total}</span>
                </span>
                <span className="mt-1 text-[10px] font-bold tracking-wide text-ink-soft uppercase">pris</span>
              </span>
            </RingProgress>
            <p className="tabular mt-2 font-display text-[17px] leading-tight font-semibold text-ink">{formatEuros(inCart)}</p>
            <p className="text-xs text-ink-soft">dans le caddie</p>
            <p className="tabular text-xs text-ink-soft">reste {formatEuros(left)}</p>
          </div>
        </div>

        {list.budgetCents === null && (
          <p className="mt-2 text-center text-[13px] text-ink-soft">
            Aucun budget pour cette semaine.{' '}
            <Link to="/foyer" className="font-semibold text-basil-ink underline underline-offset-2">
              Définir un budget
            </Link>
          </p>
        )}

        <dl className="mt-4 grid grid-cols-2 gap-2">
          <Stat label="Alimentaire" value={formatEuros(list.foodEstimatedCents)} />
          <Stat label="Hors alimentaire" value={formatEuros(list.nonFoodEstimatedCents)} />
          {typeof list.weekEstimatedCostCents === 'number' && <Stat label="Repas prévus" value={formatEuros(list.weekEstimatedCostCents)} tone="basil" />}
          {(list.unpricedCount ?? 0) > 0 ? (
            <Stat label="Sans prix" value={`${list.unpricedCount}${NBSP}${plural(list.unpricedCount ?? 0, 'article', 'articles')}`} tone="saffron" />
          ) : (
            <Stat label="Articles" value={`${total}${NBSP}${plural(total, 'article', 'articles')}`} />
          )}
        </dl>

        {emojis.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5" aria-hidden="true">
            {emojis.map((e, i) => (
              <span
                key={e + i}
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-surface text-[22px] leading-none shadow-soft dark:bg-surface-2"
                style={{ transform: `rotate(${((i * 37) % 13) - 6}deg)` }}
              >
                {e}
              </span>
            ))}
          </div>
        )}

        <div className="mt-5 flex flex-col gap-2">
          <Button variant={generated ? 'outline' : 'primary'} tone="basil" leftIcon={<Sparkles />} onClick={onGenerate} loading={generating} fullWidth>
            {generated ? 'Régénérer depuis la semaine' : 'Générer depuis la semaine'}
          </Button>
          {onFinish && (
            <Button tone="basil" variant={ratio >= 1 ? 'primary' : 'soft'} leftIcon={ratio >= 1 ? <PartyPopper /> : <CheckCheck />} onClick={onFinish} disabled={finishDisabled} fullWidth>
              J’ai fini mes courses
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/** Version mode magasin : progression seule, gros chiffres. */
export function StoreProgress({ list }: { list: ShoppingListDetail }) {
  const total = list.itemCount;
  const checked = list.checkedCount;
  const ratio = total ? checked / total : 0;
  return (
    <div className="mb-5 flex items-center gap-4 rounded-3xl border border-basil/20 bg-basil-soft/60 p-4">
      <RingProgress value={ratio} size={64} tone="basil" aria-label={`${checked} articles pris sur ${total}`}>
        <span className="font-display text-sm font-semibold">
          {Math.round(ratio * 100)}
          {NBSP}%
        </span>
      </RingProgress>
      <div className="min-w-0 flex-1">
        <p className="tabular font-display text-2xl leading-none font-semibold text-ink">
          {checked}
          <span className="text-ink-soft"> / {total}</span>
        </p>
        <p className="mt-1 text-[15px] font-medium text-ink-soft">{total - checked === 0 ? 'Tout est dans le caddie !' : `encore ${total - checked}${NBSP}${plural(total - checked, 'article', 'articles')} à prendre`}</p>
        <ProgressBar value={ratio} tone="basil" size="sm" className="mt-2" aria-label="Progression des courses" />
      </div>
    </div>
  );
}
