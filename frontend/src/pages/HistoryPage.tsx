import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarPlus, Plus, Receipt, RefreshCw } from 'lucide-react';
import type { StatsResponse } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useExpenses, useStats } from '@/api/queries/memory';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, EmptyState, LinkButton, PageHeader, Section, SegmentedControl, Skeleton, StatTile, TabPanel, Tabs } from '@/components/ui';
import { ActivityTimeline } from '@/features/memory/ActivityTimeline';
import { BudgetChart } from '@/features/memory/BudgetChart';
import { ExpenseDialog } from '@/features/memory/ExpenseDialog';
import { ExpensesList } from '@/features/memory/ExpensesList';
import { HistoryHero } from '@/features/memory/HistoryHero';
import { RayonSpendDonut } from '@/features/memory/RayonSpendDonut';
import { skipHeadline, SkipWeekdayChart } from '@/features/memory/SkipWeekdayChart';
import { TopRecipes } from '@/features/memory/TopRecipes';
import { cn } from '@/lib/cn';
import { formatEuros, formatPercent, mondayOf, NBSP, plural, todayIso } from '@/lib/format';

type View = 'bilan' | 'depenses' | 'journal';
type Period = '4' | '12' | '26';

const VIEWS: View[] = ['bilan', 'depenses', 'journal'];
const PERIODS: { value: Period; label: string }[] = [
  { value: '4', label: '4 sem.' },
  { value: '12', label: '12 sem.' },
  { value: '26', label: '6 mois' },
];

/** Page « Historique » : bilan visuel (budget, repas, rayons, plats préférés), dépenses réelles et journal d'activité. */
export default function HistoryPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('vue') as View | null;
  const view: View = requested && VIEWS.includes(requested) ? requested : 'bilan';
  const setView = (v: View) => {
    const next = new URLSearchParams(params);
    if (v === 'bilan') next.delete('vue');
    else next.set('vue', v);
    setParams(next, { replace: true });
  };

  const [period, setPeriod] = useState<Period>('12');
  const [expenseOpen, setExpenseOpen] = useState(false);
  const expenses = useExpenses({ limit: 200 });
  const stores = useMemo(() => Array.from(new Set((expenses.data ?? []).map((e) => e.store))), [expenses.data]);

  return (
    <>
      <PageHeader
        title="Historique"
        emoji="📈"
        subtitle="Ce qu’on a mangé, ce qu’on a dépensé, et ce que ça nous apprend."
        actions={
          <Button leftIcon={<Receipt />} tone="basil" onClick={() => setExpenseOpen(true)}>
            Ajouter une dépense
          </Button>
        }
      />

      <Tabs<View>
        id="historique"
        value={view}
        onChange={setView}
        variant="pills"
        aria-label="Vues de l’historique"
        className="mb-6"
        items={[
          { value: 'bilan', label: 'Bilan', icon: <span aria-hidden="true">📊</span> },
          { value: 'depenses', label: 'Dépenses', icon: <span aria-hidden="true">🧾</span>, count: expenses.data?.length || undefined },
          { value: 'journal', label: 'Journal', icon: <span aria-hidden="true">📜</span> },
        ]}
      />

      <TabPanel tabsId="historique" value="bilan" active={view === 'bilan'}>
        <StatsView period={period} onPeriod={setPeriod} onAddExpense={() => setExpenseOpen(true)} />
      </TabPanel>

      <TabPanel tabsId="historique" value="depenses" active={view === 'depenses'}>
        <ExpensesView query={expenses} onAdd={() => setExpenseOpen(true)} />
      </TabPanel>

      <TabPanel tabsId="historique" value="journal" active={view === 'journal'}>
        <ActivityTimeline />
      </TabPanel>

      <ExpenseDialog open={expenseOpen} onClose={() => setExpenseOpen(false)} stores={stores} />
    </>
  );
}

// ---------------------------------------------------------------------------
// Bilan
// ---------------------------------------------------------------------------

function hasActivity(s: StatsResponse): boolean {
  return s.weeks.some((w) => w.mealsPlanned > 0 || w.estimatedCents !== null || w.actualCents !== null) || s.topRecipes.length > 0 || s.spendByRayon.length > 0;
}

function StatsView({ period, onPeriod, onAddExpense }: { period: Period; onPeriod: (p: Period) => void; onAddExpense: () => void }) {
  const stats = useStats(Number(period));

  if (stats.isPending) return <StatsSkeleton />;
  if (stats.isError || !stats.data) {
    return (
      <Card variant="soft">
        <EmptyState
          size="sm"
          emoji="📡"
          title="Statistiques injoignables"
          description={errorMessage(stats.error)}
          action={
            <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void stats.refetch()}>
              Réessayer
            </Button>
          }
        />
      </Card>
    );
  }

  const s = stats.data;
  if (!hasActivity(s)) {
    return (
      <Card variant="tinted" tone="basil">
        <EmptyState
          emoji="📊"
          stickers={['🧾', '🍽️']}
          tone="basil"
          title="Pas encore d’historique"
          description="Générez un menu, cochez les repas cuisinés et saisissez vos tickets de caisse&nbsp;: Kourses dessinera ici l’évolution de votre budget, vos plats préférés et les jours où l’on cuisine le moins."
          action={
            <LinkButton to="/semaine" size="lg" leftIcon={<CalendarPlus />}>
              Préparer la semaine
            </LinkButton>
          }
          secondaryAction={
            <Button variant="outline" size="lg" leftIcon={<Plus />} onClick={onAddExpense}>
              Ajouter une dépense
            </Button>
          }
        />
      </Card>
    );
  }

  const t = s.totals;
  const planned = t?.mealsPlanned ?? s.weeks.reduce((a, w) => a + w.mealsPlanned, 0);
  const cooked = t?.mealsCooked ?? s.weeks.reduce((a, w) => a + w.mealsCooked, 0);
  const skipped = t?.mealsSkipped ?? s.weeks.reduce((a, w) => a + w.mealsSkipped, 0);
  const decided = cooked + skipped;
  const skipRate = decided ? skipped / decided : null;
  const headline = skipHeadline(s.skipRateByWeekday);
  const hasSkipData = s.skipRateByWeekday.some((d) => d.planned > 0);
  const hasBudgetData = s.weeks.some((w) => w.estimatedCents !== null || w.actualCents !== null || w.budgetCents !== null);
  const thisMonday = mondayOf(todayIso());
  const current = s.weeks.find((w) => w.weekStart === thisMonday);

  return (
    <div className={cn('transition-opacity', stats.isPlaceholderData && 'opacity-60')} aria-busy={stats.isFetching || undefined}>
      <div className="mb-4 flex justify-end">
        <SegmentedControl<Period> aria-label="Période" size="sm" value={period} onChange={onPeriod} options={PERIODS} />
      </div>

      <HistoryHero stats={s} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile icon="🍽️" tone="tomato" label="Coût par repas" value={formatEuros(s.avgCostPerMealCents)} hint="en moyenne" />
        <StatTile icon="🥄" tone="saffron" label="Coût par portion" value={formatEuros(s.avgCostPerPortionCents)} hint="en moyenne" />
        <StatTile
          icon="✅"
          tone="basil"
          label="Repas cuisinés"
          value={
            <>
              {cooked}
              <span className="text-lg text-ink-soft">
                {NBSP}/{NBSP}
                {planned}
              </span>
            </>
          }
          hint={planned ? `${formatPercent(cooked / planned)} des prévus` : 'aucun repas prévu'}
        />
        <StatTile
          icon="⏭️"
          tone="aubergine"
          label="Non cuisinés"
          value={skipRate === null ? '—' : formatPercent(skipRate)}
          hint={decided ? `${skipped}${NBSP}repas sur ${decided}` : 'aucun repas passé'}
        />
      </div>

      <Section title="Budget semaine après semaine" icon="💶" description="Ce que prévoyaient les menus, ce que disent les tickets.">
        <Card>
          {hasBudgetData ? (
            <>
              {current && current.budgetCents !== null && (
                <p className="mb-3 text-sm text-ink-soft">
                  Cette semaine&nbsp;: <span className="font-semibold text-ink">{formatEuros(current.actualCents ?? current.estimatedCents)}</span>
                  {current.actualCents !== null ? ' dépensés' : ' prévus'} pour un budget de <span className="font-semibold text-ink">{formatEuros(current.budgetCents)}</span>.
                </p>
              )}
              <BudgetChart weeks={s.weeks} />
            </>
          ) : (
            <EmptyState
              size="sm"
              emoji="💶"
              tone="saffron"
              title="Aucun montant pour l’instant"
              description="Les coûts estimés apparaissent dès qu’un menu est généré, les dépenses dès qu’un ticket est saisi."
            />
          )}
        </Card>
      </Section>

      <div className="mt-8 grid grid-cols-1 gap-4 sm:mt-10 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle icon="⏭️">Les jours sans cuisiner</CardTitle>
            <CardDescription>{headline ?? 'Repas prévus mais finalement pas cuisinés, par jour.'}</CardDescription>
          </CardHeader>
          {hasSkipData ? (
            <>
              <SkipWeekdayChart skipRateByWeekday={s.skipRateByWeekday} />
              {s.skipReasons && s.skipReasons.length > 0 && (
                <div className="mt-4 border-t border-line/70 pt-4">
                  <p className="mb-2 text-xs font-bold tracking-[0.06em] text-ink-soft uppercase">Raisons les plus fréquentes</p>
                  <ul className="flex flex-wrap gap-1.5">
                    {s.skipReasons.map((r) => (
                      <li key={r.reason}>
                        <Badge size="md" tone="saffron">
                          {r.reason}
                          <span className="tabular ml-1 opacity-75">×{r.count}</span>
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <EmptyState
              size="sm"
              emoji="🗓️"
              tone="aubergine"
              title="Rien à signaler"
              description="Les repas passés de la période apparaîtront ici dès qu’ils seront cochés «&nbsp;cuisiné&nbsp;» ou «&nbsp;pas cuisiné&nbsp;»."
            />
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle icon="🛒">Où part l’argent</CardTitle>
            <CardDescription>Articles cochés des listes de courses terminées, par rayon.</CardDescription>
          </CardHeader>
          {s.spendByRayon.length > 0 ? (
            <RayonSpendDonut spendByRayon={s.spendByRayon} />
          ) : (
            <EmptyState
              size="sm"
              emoji="🥧"
              tone="blueberry"
              title="Pas encore de liste terminée"
              description="Cochez vos articles en magasin puis terminez la liste&nbsp;: la répartition par rayon s’affichera ici."
              action={
                <LinkButton to="/courses" variant="outline" size="sm">
                  Ouvrir la liste de courses
                </LinkButton>
              }
            />
          )}
        </Card>
      </div>

      <Section title="Vos plats préférés" icon="🏆" description="Les recettes les plus cuisinées sur la période.">
        {s.topRecipes.length > 0 ? (
          <TopRecipes topRecipes={s.topRecipes} />
        ) : (
          <Card variant="soft">
            <EmptyState
              size="sm"
              emoji="🍲"
              tone="tomato"
              title="Aucun plat cuisiné sur la période"
              description="Cochez «&nbsp;cuisiné&nbsp;» sur les repas de la semaine pour faire monter vos recettes sur le podium."
            />
          </Card>
        )}
      </Section>
    </div>
  );
}

function StatsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement du bilan">
      <Skeleton className="mb-6 h-[220px] w-full rounded-[32px]" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[136px] rounded-3xl" />
        ))}
      </div>
      <Skeleton className="mt-10 h-[340px] w-full rounded-3xl" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dépenses
// ---------------------------------------------------------------------------

function ExpensesView({ query, onAdd }: { query: ReturnType<typeof useExpenses>; onAdd: () => void }) {
  const list = useMemo(() => query.data ?? [], [query.data]);
  const today = todayIso();
  const month = today.slice(0, 7);
  const monthTotal = list.filter((e) => e.date.startsWith(month)).reduce((a, e) => a + e.amountCents, 0);
  const monthCount = list.filter((e) => e.date.startsWith(month)).length;
  const thisMonday = mondayOf(today);
  const weekTotal = list.filter((e) => (e.countedWeekStart ?? mondayOf(e.date)) === thisMonday).reduce((a, e) => a + e.amountCents, 0);

  if (query.isPending) {
    return (
      <div aria-busy="true" aria-label="Chargement des dépenses">
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-[120px] rounded-3xl" />
          <Skeleton className="h-[120px] rounded-3xl" />
        </div>
        <Skeleton className="mt-6 h-[280px] rounded-3xl" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <Card variant="soft">
        <EmptyState
          size="sm"
          emoji="📡"
          title="Dépenses injoignables"
          description={errorMessage(query.error)}
          action={
            <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void query.refetch()}>
              Réessayer
            </Button>
          }
        />
      </Card>
    );
  }
  if (!list.length) {
    return (
      <Card variant="tinted" tone="basil">
        <EmptyState
          emoji="🧾"
          stickers={['🛒', '💶']}
          tone="basil"
          title="Aucun ticket saisi"
          description="Notez le montant de chaque passage en caisse&nbsp;: Kourses le compare au budget et au coût estimé des menus, et affine le budget conseillé."
          action={
            <Button size="lg" tone="basil" leftIcon={<Plus />} onClick={onAdd}>
              Ajouter une dépense
            </Button>
          }
        />
      </Card>
    );
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <StatTile icon="📅" tone="basil" label="Cette semaine" value={formatEuros(weekTotal)} hint="au budget de la semaine" />
        <StatTile icon="🗓️" tone="saffron" label="Ce mois-ci" value={formatEuros(monthTotal)} hint={`${monthCount}${NBSP}${plural(monthCount, 'ticket')}`} />
      </div>
      <Section
        title="Tickets de caisse"
        icon="🧾"
        action={
          <Button variant="ghost" size="sm" leftIcon={<Plus />} onClick={onAdd}>
            Ajouter
          </Button>
        }
      >
        <Card className="py-1 sm:py-2">
          <ExpensesList expenses={list} />
        </Card>
      </Section>
    </>
  );
}
