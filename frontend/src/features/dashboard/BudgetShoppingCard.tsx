import { Link } from 'react-router-dom';
import { ArrowRight, ListPlus, RefreshCw, ShoppingBasket } from 'lucide-react';
import { toast } from 'sonner';
import type { BudgetAdvice, ShoppingListDetail, WeekDetail } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useGenerateList } from '@/api/queries/shopping';
import { BudgetGauge, Button, Card, LinkButton, ProgressBar, Skeleton } from '@/components/ui';
import { formatEuros, NBSP, plural } from '@/lib/format';

export interface BudgetShoppingCardProps {
  week: WeekDetail;
  householdBudgetCents: number | null;
  advice: BudgetAdvice | undefined;
  list: ShoppingListDetail | undefined;
  listLoading: boolean;
  listError: unknown;
  onRetryList: () => void;
}

/** Budget de la semaine (jauge) et liste de courses en cours (total, progression). */
export function BudgetShoppingCard({ week, householdBudgetCents, advice, list, listLoading, listError, onRetryList }: BudgetShoppingCardProps) {
  const generate = useGenerateList(week.startDate);
  const budget = week.budgetCents ?? householdBudgetCents;
  const estimated = week.estimatedCostCents ?? 0;
  const hasMeals = week.mealCount > 0;
  const itemCount = list?.itemCount ?? 0;
  const checked = list?.checkedCount ?? 0;
  const progress = itemCount > 0 ? checked / itemCount : 0;
  const listForOtherWeek = !!list && !!list.weekStartDate && list.weekStartDate !== week.startDate;

  const runGenerate = () => {
    generate.mutate(
      {},
      {
        onSuccess: (res) => toast.success(`Liste prête${NBSP}: ${res.itemCount}${NBSP}${plural(res.itemCount, 'article')}, ${formatEuros(res.estimatedCents)} estimés.`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <Card padding="none" className="flex h-full flex-col overflow-hidden">
      <div className="relative flex flex-col items-center px-4 pt-5 pb-4 sm:px-5">
        <div className="mb-2 flex w-full items-center justify-between gap-3">
          <h2 className="font-display text-xl leading-tight font-semibold tracking-[-0.015em] text-ink">Budget de la semaine</h2>
          <Link
            to="/semaine"
            className="inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm font-semibold text-tomato-ink transition-colors hover:bg-tomato-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Détails
          </Link>
        </div>
        <BudgetGauge
          label="Repas estimés"
          valueCents={estimated}
          budgetCents={budget}
          markerCents={advice?.recommendedCents ?? null}
          markerLabel="Conseillé"
          size="md"
        />
        {!hasMeals && <p className="mt-2 text-center text-[13px] text-ink-soft">La jauge se remplit dès que la semaine est planifiée.</p>}
      </div>

      <div className="mt-auto border-t border-line/70 bg-surface-2/60 px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-basil-soft text-basil-ink" aria-hidden="true">
            <ShoppingBasket className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-ink">Liste de courses</p>
            {listLoading ? (
              <Skeleton shape="text" className="mt-1.5 w-32" />
            ) : listError ? (
              <p className="text-[13px] text-danger-ink">Liste injoignable pour le moment.</p>
            ) : itemCount > 0 ? (
              <p className="tabular text-[13px] text-ink-soft">
                {itemCount}
                {NBSP}
                {plural(itemCount, 'article')}
                {list && list.byRayon.length > 0 ? ` · ${list.byRayon.length}${NBSP}${plural(list.byRayon.length, 'rayon')}` : ''}
                {listForOtherWeek ? ' · autre semaine' : ''}
              </p>
            ) : (
              <p className="text-[13px] text-ink-soft">{hasMeals ? 'Pas encore générée pour ces menus.' : 'Vide pour l’instant.'}</p>
            )}
          </div>
          {!listLoading && !listError && itemCount > 0 && (
            <span className="tabular shrink-0 font-display text-xl font-semibold text-ink">
              <span className="sr-only">Total estimé : </span>
              {formatEuros(list?.estimatedCents ?? 0)}
            </span>
          )}
        </div>

        {itemCount > 0 && (
          <ProgressBar
            className="mt-3"
            value={progress}
            tone="basil"
            size="sm"
            label={checked > 0 ? `${checked}${NBSP}/${NBSP}${itemCount} dans le caddie` : 'Rien dans le caddie pour l’instant'}
            valueLabel={checked > 0 ? formatEuros(list?.checkedEstimatedCents ?? 0) : undefined}
            aria-label={`${checked} articles cochés sur ${itemCount}`}
          />
        )}

        <div className="mt-3 flex flex-wrap gap-2">
          {listError ? (
            <Button variant="outline" size="sm" leftIcon={<RefreshCw />} onClick={onRetryList}>
              Réessayer
            </Button>
          ) : itemCount === 0 && hasMeals ? (
            <Button tone="basil" fullWidth leftIcon={<ListPlus />} onClick={runGenerate} loading={generate.isPending}>
              Générer la liste
            </Button>
          ) : (
            <LinkButton to="/courses" variant={itemCount > 0 ? 'primary' : 'outline'} tone="basil" fullWidth rightIcon={<ArrowRight />}>
              {itemCount > 0 ? 'Faire les courses' : 'Ouvrir la liste'}
            </LinkButton>
          )}
        </div>
      </div>
    </Card>
  );
}

export function BudgetShoppingSkeleton() {
  return (
    <Card padding="none" className="flex h-full flex-col overflow-hidden" aria-hidden="true">
      <div className="flex flex-col items-center gap-4 px-5 pt-5 pb-4">
        <Skeleton shape="text" className="h-5 w-44 self-start" />
        <Skeleton className="h-24 w-44 rounded-t-full rounded-b-none" />
        <Skeleton className="h-7 w-32 rounded-full" />
      </div>
      <div className="mt-auto flex flex-col gap-3 border-t border-line/70 px-5 py-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-11" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton shape="text" className="w-28" />
            <Skeleton shape="text" className="w-20" />
          </div>
        </div>
        <Skeleton className="h-11 w-full rounded-full" />
      </div>
    </Card>
  );
}
