import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { LayoutGrid, List, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { IsoDate, MealDto, MealSlot } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useAuthStatus } from '@/api/queries/auth';
import { useDeals } from '@/api/queries/deals';
import { useBudgetAdvice, useHousehold, usePersons } from '@/api/queries/household';
import { useRecipes } from '@/api/queries/recipes';
import { useMarkCooked, useMoveMeal, useWeek } from '@/api/queries/weeks';
import { Button, Card, EmptyState, PageHeader, SegmentedControl, WeekNav } from '@/components/ui';
import { AbsenceChips, AbsencesDialog } from '@/features/weeks/AbsencesDialog';
import { BudgetDialog } from '@/features/weeks/BudgetDialog';
import { GenerateDialog } from '@/features/weeks/GenerateDialog';
import { MealSheet } from '@/features/weeks/MealSheet';
import { allMeals, isoWeekNumber, isToPlan, mealMoment, mealTitle, weekSlots, weekStats, type PersonLite } from '@/features/weeks/meta';
import { MoveDialog } from '@/features/weeks/MoveDialog';
import { MealPromoProvider } from '@/features/weeks/promo';
import { QuickSwapProvider } from '@/features/weeks/QuickSwap';
import { SkipDialog } from '@/features/weeks/SkipDialog';
import { WeekEmpty, WeekSkeleton } from '@/features/weeks/WeekEmpty';
import { WeekGrid } from '@/features/weeks/WeekGrid';
import { WeekHero } from '@/features/weeks/WeekHero';
import { ExpiringCard, GenerationNotesCard } from '@/features/weeks/WeekInsights';
import { dayAnchor, DayStrip, WeekList } from '@/features/weeks/WeekList';
import { cn } from '@/lib/cn';
import { addDays, isIsoDate, mondayOf, NBSP, plural, todayIso } from '@/lib/format';
import { useIsDesktop, useLocalStorage, useMediaQuery } from '@/lib/hooks';

type View = 'grid' | 'list';

/** Page « Semaine » (/semaine et /semaine/:start) : menus, budget, absences, actions sur les repas. */
export default function WeekPage() {
  const { start } = useParams();
  if (start !== undefined && !isIsoDate(start)) return <Navigate to="/semaine" replace />;
  const today = todayIso();
  const monday = mondayOf(start ?? today);
  if (start !== undefined && start !== monday) return <Navigate to={monday === mondayOf(today) ? '/semaine' : `/semaine/${monday}`} replace />;
  return <WeekScreen key={monday} monday={monday} />;
}

function WeekScreen({ monday }: { monday: IsoDate }) {
  const navigate = useNavigate();
  const today = todayIso();
  const week = useWeek(monday);
  const persons = usePersons();
  const household = useHousehold();
  const advice = useBudgetAdvice();
  const auth = useAuthStatus();
  const markCooked = useMarkCooked();
  const move = useMoveMeal();

  const wide = useMediaQuery('(min-width: 1280px)');
  const desktop = useIsDesktop();
  const [preferredView, setPreferredView] = useLocalStorage<View>('kourses-week-view', 'grid');
  const view: View = wide ? preferredView : 'list';

  const [openMealId, setOpenMealId] = useState<string | null>(null);
  const [moveId, setMoveId] = useState<string | null>(null);
  const [skipId, setSkipId] = useState<string | null>(null);
  const [generate, setGenerate] = useState<{ open: boolean; key: number }>({ open: false, key: 0 });
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [absencesOpen, setAbsencesOpen] = useState(false);
  const [manual, setManual] = useState(false);
  const [cookingId, setCookingId] = useState<string | null>(null);

  const data = week.data;
  const stats = data ? weekStats(data) : null;
  const sunday = addDays(monday, 6);
  const pastWeek = sunday < today;
  const isCurrent = monday === mondayOf(today);
  const emptyWeek = !!stats?.empty && !manual;
  const recipes = useRecipes({}, { enabled: emptyWeek && !pastWeek });
  // Pastilles 🏷️ des repas à venir dont la recette profite des promotions de la semaine.
  const deals = useDeals({}, { enabled: !pastWeek });
  const hasRecipes = recipes.data ? recipes.data.length > 0 : undefined;

  const personList: PersonLite[] = useMemo(
    () => (persons.data ?? []).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, color: p.color, isActive: p.isActive, portionFactor: p.portionFactor })),
    [persons.data],
  );
  const activeCount = personList.filter((p) => p.isActive).length;
  const slots: MealSlot[] = data ? weekSlots(data) : (household.data?.mealSlots ?? ['lunch', 'dinner']);
  const findMeal = useCallback((id: string | null): MealDto | null => (id && data ? (allMeals(data).find((m) => m.id === id) ?? null) : null), [data]);
  const weekMeals = useMemo(() => (data ? allMeals(data) : []), [data]);
  const openMeal = findMeal(openMealId);

  const goWeek = (m: IsoDate) => navigate(m === mondayOf(today) ? '/semaine' : `/semaine/${m}`, { replace: true });
  const openGenerate = () => setGenerate((g) => ({ open: true, key: g.key + 1 }));

  // Mobile : défilement automatique jusqu'au jour courant (sauf lundi, déjà en tête de liste).
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !data || !isCurrent || emptyWeek || view !== 'list') return;
    scrolled.current = true;
    if (today === monday) return;
    if (!window.matchMedia?.('(max-width: 767.98px)').matches) return;
    const t = window.setTimeout(() => document.getElementById(dayAnchor(today))?.scrollIntoView({ behavior: 'auto', block: 'start' }), 120);
    return () => window.clearTimeout(t);
  }, [data, isCurrent, emptyWeek, view, today, monday]);

  const toggleCooked = (meal: MealDto) => {
    const cooked = meal.status !== 'cooked';
    setCookingId(meal.id);
    markCooked.mutate(
      { id: meal.id, cooked },
      {
        onSuccess: () =>
          toast.success(cooked ? `« ${mealTitle(meal)} » : cuisiné, bon appétit !` : `« ${mealTitle(meal)} » remis à « prévu ».`, {
            action: cooked ? { label: 'Donner un avis', onClick: () => setOpenMealId(meal.id) } : undefined,
          }),
        onError: (err) => toast.error(errorMessage(err)),
        onSettled: () => setCookingId((cur) => (cur === meal.id ? null : cur)),
      },
    );
  };

  const dropMove = (meal: MealDto, toDate: IsoDate, toSlot: MealSlot) => {
    const target = data ? allMeals(data).find((m) => m.date === toDate && m.slot === toSlot) : undefined;
    const swapped = !!target && target.id !== meal.id && !isToPlan(target);
    move.mutate(
      { fromMealId: meal.id, toDate, toSlot },
      {
        onSuccess: () => toast.success(swapped && target ? `« ${mealTitle(meal)} » et « ${mealTitle(target)} » ont été échangés.` : `« ${mealTitle(meal)} » est déplacé ${mealMoment(toDate, toSlot)}.`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const subtitle = stats
    ? `${activeCount} ${plural(activeCount, 'personne')} à table · ${stats.total}${NBSP}repas${stats.toPlan && !stats.empty ? ` · ${stats.toPlan} à planifier` : ''}`
    : 'Les repas de la semaine, le budget et les absences.';

  return (
    <>
      <PageHeader
        eyebrow={`Semaine ${isoWeekNumber(monday)}`}
        title="Menus de la semaine"
        emoji="🗓️"
        subtitle={subtitle}
        actions={
          desktop ? (
            <>
              {wide && data && !emptyWeek && (
                <SegmentedControl
                  aria-label="Affichage"
                  value={view}
                  onChange={setPreferredView}
                  size="sm"
                  options={[
                    { value: 'grid', label: 'Grille', icon: <LayoutGrid /> },
                    { value: 'list', label: 'Liste', icon: <List /> },
                  ]}
                />
              )}
              <WeekNav monday={monday} onChange={goWeek} />
            </>
          ) : undefined
        }
      />

      {!desktop && <WeekNav monday={monday} onChange={goWeek} className="mb-5" />}

      {week.isPending ? (
        <WeekSkeleton />
      ) : week.isError || !data ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="📡"
            title="Semaine injoignable"
            description={errorMessage(week.error)}
            action={
              <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void week.refetch()}>
                Réessayer
              </Button>
            }
          />
        </Card>
      ) : (
        <MealPromoProvider deals={pastWeek ? undefined : deals.data} weekStart={monday} today={today}>
          <QuickSwapProvider findMeal={findMeal} meals={weekMeals} prefetchEnabled={!pastWeek && !emptyWeek}>
            <div className="flex flex-col gap-5">
              <WeekHero
                week={data}
                advice={advice.data}
                past={pastWeek}
                onGenerate={openGenerate}
                onEditBudget={() => setBudgetOpen(true)}
                onAbsences={() => setAbsencesOpen(true)}
                footer={data.absences.length ? <AbsenceChips absences={data.absences} persons={personList} slots={slots} onOpen={() => setAbsencesOpen(true)} /> : undefined}
                persons={emptyWeek ? undefined : personList}
              />

              {(data.usesExpiringItems.length > 0 || (data.generatedBy && data.generatedBy !== 'manual')) && (
                <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-4 lg:items-start [&>*]:min-w-0', data.usesExpiringItems.length > 0 && data.generatedBy && data.generatedBy !== 'manual' && 'lg:grid-cols-[repeat(2,minmax(0,1fr))]')}>
                  <ExpiringCard items={data.usesExpiringItems} />
                  <GenerationNotesCard week={data} />
                </div>
              )}

              {persons.isSuccess && activeCount === 0 && (
                <Card variant="tinted" tone="blueberry" padding="sm" className="flex items-center gap-3 px-4">
                  <span className="text-2xl" aria-hidden="true">
                    👨‍👩‍👧
                  </span>
                  <p className="flex-1 text-[14px] text-blueberry-ink">Ajoutez les membres du foyer pour calculer les portions et respecter les allergies.</p>
                  <Button size="sm" variant="soft" tone="blueberry" onClick={() => navigate('/foyer')}>
                    Foyer
                  </Button>
                </Card>
              )}

              {emptyWeek ? (
                <WeekEmpty mealCount={stats?.total ?? 14} onGenerate={openGenerate} onManual={() => setManual(true)} hasRecipes={hasRecipes} past={pastWeek} onToday={() => goWeek(mondayOf(today))} />
              ) : (
                <div className="mt-1">
                  {view === 'grid' ? (
                    <WeekGrid week={data} slots={slots} persons={personList} today={today} onOpen={(m) => setOpenMealId(m.id)} onToggleCooked={toggleCooked} cookingId={cookingId} onMove={dropMove} />
                  ) : (
                    <>
                      <DayStrip week={data} today={today} />
                      <div className="mt-4">
                        <WeekList week={data} persons={personList} today={today} onOpen={(m) => setOpenMealId(m.id)} onToggleCooked={toggleCooked} cookingId={cookingId} />
                      </div>
                    </>
                  )}
                </div>
              )}

              <MealSheet meal={openMeal} persons={personList} onClose={() => setOpenMealId(null)} onMove={(m) => setMoveId(m.id)} onSkip={(m) => setSkipId(m.id)} />
              <MoveDialog open={!!moveId} onClose={() => setMoveId(null)} meal={findMeal(moveId)} week={data} slots={slots} />
              <SkipDialog open={!!skipId} onClose={() => setSkipId(null)} onDone={() => setOpenMealId(null)} meal={findMeal(skipId)} week={data} slots={slots} />
              <GenerateDialog
                key={generate.key}
                open={generate.open}
                onClose={() => setGenerate((g) => ({ ...g, open: false }))}
                week={data}
                settings={household.data?.settings}
                householdBudgetCents={household.data?.weeklyBudgetCents ?? null}
                aiConfigured={!!auth.data?.geminiConfigured}
                advice={advice.data}
              />
              <BudgetDialog
                open={budgetOpen}
                onClose={() => setBudgetOpen(false)}
                weekStart={monday}
                budgetCents={data.budgetCents}
                estimatedCents={data.estimatedCostCents}
                householdBudgetCents={household.data?.weeklyBudgetCents ?? null}
                advice={advice.data}
              />
              <AbsencesDialog open={absencesOpen} onClose={() => setAbsencesOpen(false)} weekStart={monday} absences={data.absences} persons={personList} slots={household.data?.mealSlots ?? slots} />
            </div>
          </QuickSwapProvider>
        </MealPromoProvider>
      )}
    </>
  );
}
