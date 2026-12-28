import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CheckCheck, Info, PartyPopper, Sparkles, Tags } from 'lucide-react';
import type { ShoppingListDetail } from '@shared/api-types';
import { BudgetGauge, Button, ProgressBar, RingProgress } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, formatWeekRange, NBSP, plural } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { useRefMaps } from '@/api/queries/reference';
import { useWeek } from '@/api/queries/weeks';
import { listDeals } from './model';

const MINUS = '\u2212';
/** En deçà, les restes ne sont pas signalés dans le résumé. */
const LEFTOVER_SHOWN_CENTS = 50;

/** Les restes pèsent-ils assez dans le ticket pour expliquer l'écart (≥ 5 € ou ≥ 10 % du montant) ? */
export function leftoversMatter(leftoverCents: number, cashCents: number): boolean {
  if (leftoverCents < 100) return false;
  return leftoverCents >= 500 || (cashCents > 0 && leftoverCents / cashCents >= 0.1);
}

/**
 * Explication de l'écart entre le montant en caisse et le budget quand les restes sont importants :
 * on achète des paquets entiers, la fin des paquets reste au placard pour les semaines suivantes.
 */
export function gapExplanation(input: { cashCents: number; spentBeforeCents: number; budgetCents: number | null; leftoverCents: number }): string | null {
  const { cashCents, spentBeforeCents, budgetCents, leftoverCents } = input;
  if (!leftoversMatter(leftoverCents, cashCents)) return null;
  const total = cashCents + spentBeforeCents;
  const withoutLeftovers = Math.max(0, total - leftoverCents);
  if (budgetCents != null && budgetCents > 0 && total > budgetCents) {
    const over = total - budgetCents;
    if (withoutLeftovers <= budgetCents) {
      return `Le dépassement vient de ces restes, qui serviront les semaines suivantes : hors restes, la semaine tient dans le budget (${formatEuros(withoutLeftovers)}).`;
    }
    return `Sur les ${formatEuros(over)} de dépassement, ${formatEuros(leftoverCents)} sont ces restes, qui serviront les semaines suivantes : hors restes, la semaine revient à ${formatEuros(withoutLeftovers)}.`;
  }
  return `Ces restes serviront les semaines suivantes : hors restes, la semaine revient à ${formatEuros(withoutLeftovers)}.`;
}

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
      <dd
        className={cn(
          'tabular mt-0.5 truncate font-display text-[17px] leading-tight font-semibold',
          tone === 'tomato' ? 'text-tomato-ink' : tone === 'saffron' ? 'text-saffron-ink' : tone === 'basil' ? 'text-basil-ink' : 'text-ink',
        )}
      >
        {value}
      </dd>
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
  /** « Voir les bons plans » : affiche les lignes qui ont une promotion plus avantageuse. */
  onShowDeals?: () => void;
  className?: string;
}

/** Petit bouton « i » qui déplie une info-bulle explicative sous la ligne (tactile et clavier). */
function InfoToggle({ open, onToggle, controls, label }: { open: boolean; onToggle: () => void; controls: string; label: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      aria-label={label}
      onClick={onToggle}
      className={cn(
        "relative ml-auto inline-flex size-6 shrink-0 items-center justify-center rounded-full transition-colors after:absolute after:-inset-2.5 after:content-['']",
        open ? 'bg-ink text-canvas' : 'text-ink-soft hover:bg-surface-3 hover:text-ink',
      )}
    >
      <Info className="size-4" aria-hidden="true" />
    </button>
  );
}

/** À payer en caisse, dont restes au placard (info-bulle), coût des repas, explication de l'écart. */
function CostBreakdown({ list, spentBefore }: { list: ShoppingListDetail; spentBefore: number }) {
  const [open, setOpen] = useState(false);
  const bubbleId = useId();
  const cash = list.estimatedCents;
  const meals = typeof list.weekEstimatedCostCents === 'number' ? list.weekEstimatedCostCents : null;
  const leftover = list.leftoverEstimatedCents ?? 0;
  const showLeftover = leftover >= LEFTOVER_SHOWN_CENTS;
  const gap = gapExplanation({ cashCents: cash, spentBeforeCents: spentBefore, budgetCents: list.budgetCents, leftoverCents: leftover });
  return (
    <div className="mt-4 rounded-2xl bg-surface/80 px-3.5 py-3 shadow-soft backdrop-blur dark:bg-surface-2/80">
      <dl className="flex flex-col gap-2 text-[14px]">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="min-w-0 font-semibold text-ink">
              À payer en caisse <span className="font-normal text-ink-soft">(estimé)</span>
            </dt>
            <dd className="tabular shrink-0 font-display text-[17px] font-semibold text-ink">{formatEuros(cash)}</dd>
          </div>
          {showLeftover && (
            <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-ink-soft">
              <span className="tabular min-w-0">
                dont <strong className="font-semibold text-ink">{formatEuros(leftover)}</strong> de produits qui resteront au placard
              </span>
              <InfoToggle open={open} onToggle={() => setOpen(!open)} controls={bubbleId} label={open ? 'Masquer l’explication des restes' : 'Pourquoi des produits resteront au placard ?'} />
            </div>
          )}
          <AnimatePresence initial={false}>
            {showLeftover && open && (
              <motion.div
                id={bubbleId}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <p role="note" className="relative mt-2 rounded-xl bg-ink px-3 py-2 text-[13px] leading-snug text-canvas">
                  <span className="absolute -top-1 right-2 size-2.5 rotate-45 bg-ink" aria-hidden="true" />
                  Les produits s’achètent par paquet entier : c’est la part des paquets que les repas de la semaine n’utiliseront pas (fin du sac de pommes de terre, crème entamée…). En terminant les
                  courses avec « Ranger au placard », seuls ces restes y sont rangés : les prochaines listes en tiendront compte.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {meals !== null && (
          <div className="flex items-baseline justify-between gap-3 border-t border-line/70 pt-2">
            <dt className="min-w-0 font-semibold text-ink">Coût des repas de la semaine</dt>
            <dd className="tabular shrink-0 font-display text-[17px] font-semibold text-basil-ink">{formatEuros(meals)}</dd>
          </div>
        )}
      </dl>
      {gap && <p className="mt-2 border-t border-line/70 pt-2 text-[13px] leading-snug text-ink-soft">{gap}</p>}
    </div>
  );
}

/** Économies réalisées grâce aux promos et bons plans encore possibles. */
function SavingsBlock({ list, onShowDeals }: { list: ShoppingListDetail; onShowDeals?: () => void }) {
  const saved = list.promoSavingsCents ?? 0;
  const deals = listDeals(list);
  const possible = deals.savingCents;
  if (saved <= 0 && possible <= 0) return null;
  return (
    <div className="mt-3 flex flex-col gap-2">
      {saved > 0 && (
        <p className="tabular flex items-center gap-2 rounded-2xl bg-tomato-soft px-3.5 py-2 text-[14px] font-semibold text-tomato-ink">
          <span className="text-lg leading-none" aria-hidden="true">
            🏷️
          </span>
          <span className="min-w-0">
            {MINUS}
            {formatEuros(saved)} grâce aux promos
            <span className="block text-[12px] font-medium text-ink-soft">déjà déduits du montant en caisse</span>
          </span>
        </p>
      )}
      {possible > 0 && deals.items.length > 0 && (
        <div className="rounded-2xl border border-tomato/25 bg-surface/85 px-3.5 py-3 dark:bg-surface-2/80">
          <div className="flex items-center gap-3">
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-tomato-strong text-white shadow-soft" aria-hidden="true">
              <Tags className="size-[18px]" />
            </span>
            <p className="min-w-0 flex-1 text-[13px] leading-snug text-ink-soft">
              <span className="block text-[14px] font-semibold text-ink">
                {deals.items.length}
                {NBSP}
                {plural(deals.items.length, 'bon plan', 'bons plans')} en promo
              </span>
              <span className="tabular">
                Encore <strong className="font-semibold text-basil-ink">{formatEuros(possible)}</strong> d’économies possibles
              </span>
            </p>
          </div>
          {onShowDeals && (
            <Button size="sm" tone="tomato" variant="soft" fullWidth onClick={onShowDeals} className="mt-2.5">
              Voir les bons plans
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Résumé illustré : jauge du budget, progression du caddie, totaux et génération depuis le menu. */
export function ShoppingSummary({ list, onGenerate, generating, onFinish, finishDisabled, onShowDeals, className }: ShoppingSummaryProps) {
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
        <p className="text-xs font-bold tracking-[0.1em] text-basil-ink uppercase">{list.weekStartDate ? `Semaine du ${formatWeekRange(list.weekStartDate)}` : 'Liste en cours'}</p>

        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="-ml-1 flex shrink-0 flex-col items-center">
            <BudgetGauge valueCents={list.estimatedCents + spentBefore} budgetCents={list.budgetCents} label="En caisse" size="sm" />
            {spentBefore > 0 && <p className="tabular mt-1 max-w-[168px] text-center text-xs text-ink-soft">dont {formatEuros(spentBefore)} déjà dépensés cette semaine</p>}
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

        <CostBreakdown list={list} spentBefore={spentBefore} />
        <SavingsBlock list={list} onShowDeals={onShowDeals} />

        <dl className="mt-3 grid grid-cols-2 gap-2">
          <Stat label="Alimentaire" value={formatEuros(list.foodEstimatedCents)} />
          <Stat label="Non alim." value={formatEuros(list.nonFoodEstimatedCents)} />
        </dl>
        {(list.unpricedCount ?? 0) > 0 && (
          <p className="mt-2 rounded-2xl bg-saffron-soft px-3.5 py-2 text-[13px] font-medium text-saffron-ink">
            {list.unpricedCount}
            {NBSP}
            {plural(list.unpricedCount ?? 0, 'article sans prix connu, non compté', 'articles sans prix connu, non comptés')} dans le montant en caisse.
          </p>
        )}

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
        <p className="mt-1 text-[15px] font-medium text-ink-soft">
          {total - checked === 0 ? 'Tout est dans le caddie !' : `encore ${total - checked}${NBSP}${plural(total - checked, 'article', 'articles')} à prendre`}
        </p>
        <ProgressBar value={ratio} tone="basil" size="sm" className="mt-2" aria-label="Progression des courses" />
      </div>
    </div>
  );
}
