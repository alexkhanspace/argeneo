import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MotionConfig, motion } from 'motion/react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { MealDto, MealSlot } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useAuthStatus, useMe } from '@/api/queries/auth';
import { useBudgetAdvice, useHousehold, usePersons } from '@/api/queries/household';
import { useHistory } from '@/api/queries/memory';
import { useExpiring } from '@/api/queries/pantry';
import { useRecipes, useStarterPack } from '@/api/queries/recipes';
import { useCurrentList, useGenerateList } from '@/api/queries/shopping';
import { useWeek, useWeeks } from '@/api/queries/weeks';
import { Button, Card, EmptyState, PageHeader, Section, Skeleton } from '@/components/ui';
import { addDays, formatDateFr, formatEuros, mondayOf, NBSP, plural, todayIso } from '@/lib/format';
import { BudgetShoppingCard, BudgetShoppingSkeleton } from '@/features/dashboard/BudgetShoppingCard';
import { EmptyWeekCard } from '@/features/dashboard/EmptyWeekCard';
import { ExpiringCard } from '@/features/dashboard/ExpiringCard';
import { GettingStarted } from '@/features/dashboard/GettingStarted';
import { chronologicalMeals, currentMoment, firstName, greetingFor, needsNextWeek, nextMealAfter, onboardingProgress, parisHour, pickHeroMeal } from '@/features/dashboard/moment';
import { RecentActivity } from '@/features/dashboard/RecentActivity';
import { Shortcuts, type ShortcutAction } from '@/features/dashboard/Shortcuts';
import { TonightHero, TonightHeroSkeleton } from '@/features/dashboard/TonightHero';
import { WeekRibbon, WeekRibbonSkeleton } from '@/features/dashboard/WeekRibbon';
import { DealsSection } from '@/features/deals/DealsSection';
import { PantryQuickAdd } from '@/features/pantry/PantryQuickAdd';
import { useAddRecipeFlows } from '@/features/recipes/AddRecipeFlows';
import { GenerateDialog } from '@/features/weeks/GenerateDialog';
import { capitalize, mealTitle, weekSlots } from '@/features/weeks/meta';

const DEFAULT_SLOTS: MealSlot[] = ['lunch', 'dinner'];

/** Horloge à la minute (salutation, repas du moment, passage à minuit). */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

const reveal = (delay: number) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.24, delay, ease: [0.22, 1, 0.36, 1] as const } });

/** « Au menu aujourd'hui : Croque-monsieur et Curry de lentilles. » */
function todayLine(meals: MealDto[]): string | null {
  const titles = meals.filter((m) => (m.kind === 'recipe' ? !!m.recipe : m.kind === 'leftovers') && m.status !== 'skipped').map(mealTitle);
  if (titles.length === 0) return null;
  const list = titles.length === 1 ? titles[0] : `${titles.slice(0, -1).join(', ')} et ${titles[titles.length - 1]}`;
  return `Au menu aujourd’hui${NBSP}: ${list}`;
}

/** Page « Accueil » : repas du moment, budget et courses, bons plans de la semaine, semaine, placard, raccourcis. */
export default function DashboardPage() {
  const navigate = useNavigate();
  const now = useMinuteClock();
  const today = todayIso(now);
  const monday = mondayOf(today);

  const me = useMe();
  const status = useAuthStatus();
  const household = useHousehold();
  const persons = usePersons();
  const advice = useBudgetAdvice();
  const week = useWeek(monday);
  const weeks = useWeeks();
  const recipes = useRecipes({});
  const list = useCurrentList();
  const expiring = useExpiring(3);
  const history = useHistory({}, { pageSize: 3 });

  const flows = useAddRecipeFlows();
  const starter = useStarterPack();
  const generateList = useGenerateList(monday);
  const [pantryOpen, setPantryOpen] = useState(false);
  const [generate, setGenerate] = useState({ open: false, key: 0 });
  const openGenerate = () => setGenerate((g) => ({ open: true, key: g.key + 1 }));

  const slots = useMemo<MealSlot[]>(() => (week.data ? weekSlots(week.data) : (household.data?.mealSlots ?? DEFAULT_SLOTS)), [week.data, household.data?.mealSlots]);
  const moment = useMemo(() => currentMoment(slots, now), [slots, now]);
  const currentMeals = useMemo(() => chronologicalMeals([week.data]), [week.data]);
  const heroInCurrent = useMemo(() => pickHeroMeal(currentMeals, moment, slots), [currentMeals, moment, slots]);
  const nextMonday = addDays(monday, 7);
  const wantNextWeek = !!week.data && (needsNextWeek(moment, today) || !heroInCurrent);
  const nextWeek = useWeek(nextMonday, { enabled: wantNextWeek });
  const allMeals = useMemo(() => chronologicalMeals([week.data, wantNextWeek ? nextWeek.data : null]), [week.data, nextWeek.data, wantNextWeek]);
  const hero = useMemo(() => pickHeroMeal(allMeals, moment, slots), [allMeals, moment, slots]);
  const heroWeek = hero && nextWeek.data && hero.date >= nextMonday ? nextWeek.data : (week.data ?? null);
  const nextMeal = useMemo(() => nextMealAfter(allMeals, hero, slots), [allMeals, hero, slots]);

  const recipeCount = recipes.data?.length ?? 0;
  const listItems = list.data?.itemCount ?? 0;
  const progress = onboardingProgress(recipeCount, week.data, listItems);
  const plannedElsewhere = (weeks.data ?? []).some((w) => w.startDate !== week.data?.startDate && w.mealCount > 0);
  const loadingCore = week.isPending || recipes.isPending;
  const isNew = !loadingCore && (recipeCount === 0 || (!progress.weekPlanned && !plannedElsewhere && !weeks.isPending));

  const name = firstName(me.data?.user.displayName);
  const greeting = greetingFor(parisHour(now));
  const todayMeals = week.data?.days.find((d) => d.date === today)?.meals ?? [];
  const subtitle = (week.data && todayLine(todayMeals)) ?? me.data?.household.name ?? undefined;

  const runStarterPack = () => {
    const id = toast.loading('Ajout des classiques et chiffrage avec les prix Leclerc…');
    starter.mutate(undefined, {
      onSuccess: (res) =>
        toast.success(res.created === 0 ? 'Tous les classiques sont déjà dans vos recettes.' : `${res.created}${NBSP}${plural(res.created, 'recette ajoutée', 'recettes ajoutées')} à votre carnet.`, { id }),
      onError: (err) => toast.error(errorMessage(err), { id }),
    });
  };

  const runGenerateList = () => {
    generateList.mutate(
      {},
      {
        onSuccess: (res) => toast.success(`Liste prête${NBSP}: ${res.itemCount}${NBSP}${plural(res.itemCount, 'article')}, ${formatEuros(res.estimatedCents)} estimés.`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const shortcuts: ShortcutAction[] = [
    {
      key: 'generate',
      title: 'Générer la semaine',
      description: 'Un menu complet en quelques secondes',
      art: ['🗓️', '🪄', '✨'],
      tone: 'saffron',
      onSelect: () => (week.data ? openGenerate() : navigate('/semaine')),
      disabled: !recipes.isPending && recipeCount === 0,
    },
    { key: 'dictate', title: 'Dicter une recette', description: 'Racontez-la, Kourses la met en forme', art: ['🎙️', '📖', '🍲'], tone: 'tomato', onSelect: () => flows.start('dictate') },
    { key: 'pantry', title: 'Ajouter des DLC', description: '« Les yaourts périment le 5… »', art: ['🧊', '🥛', '📅'], tone: 'blueberry', onSelect: () => setPantryOpen(true) },
    { key: 'shopping', title: 'Faire les courses', description: 'La liste rangée par rayon', art: ['🧺', '🥕', '🧀'], tone: 'basil', onSelect: () => navigate('/courses') },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <PageHeader
        eyebrow={capitalize(formatDateFr(today, 'long'))}
        title={name ? `${greeting.text} ${name}` : greeting.text}
        emoji={greeting.emoji}
        subtitle={subtitle}
      />

      {week.isError ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="📡"
            title="Accueil injoignable"
            description={errorMessage(week.error)}
            action={
              <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void week.refetch()}>
                Réessayer
              </Button>
            }
          />
        </Card>
      ) : loadingCore ? (
        <div aria-busy="true" aria-label="Chargement de l’accueil">
          <div className="grid gap-4 lg:grid-cols-12 lg:gap-6">
            <div className="lg:col-span-7">
              <TonightHeroSkeleton />
            </div>
            <div className="lg:col-span-5">
              <BudgetShoppingSkeleton />
            </div>
          </div>
          <div className="mt-4 lg:mt-6">
            <WeekRibbonSkeleton slots={slots.length} />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:mt-6 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-40 rounded-3xl" />
            ))}
          </div>
        </div>
      ) : isNew ? (
        <>
          <motion.div {...reveal(0)}>
            <GettingStarted
              name={name}
              progress={progress}
              recipeCount={recipeCount}
              plannedCount={week.data?.mealCount ?? 0}
              listItemCount={listItems}
              starterPending={starter.isPending}
              generatingList={generateList.isPending}
              onStarterPack={runStarterPack}
              onDictate={() => flows.start('dictate')}
              onGenerateWeek={openGenerate}
              onGenerateList={runGenerateList}
              weekReady={!!week.data}
              activePersonCount={(persons.data ?? []).filter((p) => p.isActive).length}
            />
          </motion.div>
          {recipeCount > 0 && (
            <motion.div className="mt-6" {...reveal(0.08)}>
              <DealsSection variant="dashboard" onIdeas={() => flows.start('promoIdeas')} />
            </motion.div>
          )}
          <Section title="Raccourcis" className="mt-8">
            <Shortcuts actions={shortcuts} />
          </Section>
        </>
      ) : (
        week.data && (
          <>
            <div className="grid gap-4 lg:grid-cols-12 lg:gap-6">
              <motion.div className="lg:col-span-7" {...reveal(0)}>
                {progress.weekPlanned ? (
                  <TonightHero meal={hero} week={heroWeek} slots={slots} persons={persons.data ?? []} next={nextMeal} today={today} />
                ) : (
                  <EmptyWeekCard weekStart={week.data.startDate} onGenerate={openGenerate} />
                )}
              </motion.div>
              <motion.div className="lg:col-span-5" {...reveal(0.05)}>
                <BudgetShoppingCard
                  week={week.data}
                  householdBudgetCents={household.data?.weeklyBudgetCents ?? null}
                  advice={advice.data}
                  list={list.data}
                  listLoading={list.isPending}
                  listError={list.isError && !list.data ? list.error : null}
                  onRetryList={() => void list.refetch()}
                />
              </motion.div>
            </div>

            <motion.div className="mt-4 lg:mt-6" {...reveal(0.08)}>
              <DealsSection variant="dashboard" onIdeas={() => flows.start('promoIdeas')} />
            </motion.div>

            <motion.div className="mt-4 lg:mt-6" {...reveal(0.1)}>
              <WeekRibbon week={week.data} slots={slots} today={today} />
            </motion.div>

            <div className="mt-4 grid gap-4 lg:mt-6 lg:grid-cols-2 lg:gap-6">
              <motion.div {...reveal(0.14)}>
                <ExpiringCard items={expiring.data} loading={expiring.isPending} error={expiring.isError} onAdd={() => setPantryOpen(true)} />
              </motion.div>
              <motion.div {...reveal(0.18)}>
                <RecentActivity events={history.data?.pages[0]} loading={history.isPending} error={history.isError} />
              </motion.div>
            </div>

            <Section title="Raccourcis">
              <Shortcuts actions={shortcuts} />
            </Section>
          </>
        )
      )}

      {flows.dialogs}
      <PantryQuickAdd open={pantryOpen} onClose={() => setPantryOpen(false)} />
      {week.data && (
        <GenerateDialog
          key={generate.key}
          open={generate.open}
          onClose={() => setGenerate((g) => ({ ...g, open: false }))}
          week={week.data}
          settings={household.data?.settings}
          householdBudgetCents={household.data?.weeklyBudgetCents ?? null}
          aiConfigured={status.data?.geminiConfigured ?? false}
          advice={advice.data}
        />
      )}
    </MotionConfig>
  );
}
