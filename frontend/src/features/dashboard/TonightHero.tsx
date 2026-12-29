import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { ArrowRight, BookOpen, CalendarDays, Check, RotateCcw, Undo2, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { MealDto, MealSlot, PersonDto, WeekDetail } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useMarkCooked, useMealFeedback } from '@/api/queries/weeks';
import { PersonAvatarStack } from '@/components/persons/PersonAvatar';
import { Badge, Button, Card, EmptyState, LinkButton, MinutesBadge, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, mondayOf, NBSP, slotLabelLong } from '@/lib/format';
import { MealKcal } from '@/features/weeks/MealCard';
import { MealVisual } from '@/features/weeks/MealVisual';
import { capitalize, isToPlan, mealMinutes, mealMoment, mealTitle, RATINGS, servingsText } from '@/features/weeks/meta';
import { SkipDialog } from '@/features/weeks/SkipDialog';

export interface TonightHeroProps {
  meal: MealDto | null;
  /** Semaine contenant le repas (dialogue « Pas cuisiné »). */
  week: WeekDetail | null;
  slots: MealSlot[];
  persons: PersonDto[];
  /** Repas suivant (« Ensuite »). */
  next: MealDto | null;
  today: string;
}

const SLOT_TEXT: Record<MealSlot, string> = { breakfast: 'text-saffron-ink', lunch: 'text-basil-ink', dinner: 'text-aubergine-ink' };

const SLOT_PILL: Record<MealSlot, string> = {
  breakfast: 'bg-saffron-strong text-[#2b2118]',
  lunch: 'bg-basil-strong text-white',
  dinner: 'bg-aubergine-strong text-white',
};

/** Carte héro « Ce soir / Ce midi » : grand visuel du plat, présents, actions rapides. */
export function TonightHero({ meal, week, slots, persons, next, today }: TonightHeroProps) {
  const markCooked = useMarkCooked();
  const feedback = useMealFeedback();
  const [skipOpen, setSkipOpen] = useState(false);

  if (!meal) {
    return (
      <Card padding="none" className="overflow-hidden">
        <EmptyState
          emoji="🍽️"
          stickers={['🥕', '🧀']}
          tone="saffron"
          title="Rien de prévu pour l’instant"
          description="La semaine n’a plus de repas à venir. Planifiez la suivante pour savoir quoi cuisiner."
          action={
            <LinkButton to="/semaine" leftIcon={<CalendarDays />}>
              Voir la semaine
            </LinkButton>
          }
        />
      </Card>
    );
  }

  const moment = capitalize(mealMoment(meal.date, meal.slot, today));
  const weekLink = `/semaine/${mondayOf(meal.date)}`;
  const title = mealTitle(meal);
  const toPlan = isToPlan(meal);
  const minutes = mealMinutes(meal);
  const present = persons.filter((p) => meal.presentPersonIds.includes(p.id));
  const cooked = meal.status === 'cooked';
  const canCook = meal.kind === 'recipe' && !!meal.recipe && meal.status !== 'skipped';
  // Le héros peut montrer le repas de demain (soir passé, repas du soir annulé) : « Cuisiné » et
  // « Pas cuisiné » n'ont de sens qu'une fois le jour venu (même règle que la fiche repas).
  const reached = meal.date <= today;
  const pending = markCooked.isPending;
  const familyRating = meal.feedback.find((f) => f.personId === null)?.rating ?? null;

  const toggleCooked = (value: boolean) => {
    markCooked.mutate(
      { id: meal.id, cooked: value },
      {
        onSuccess: () => toast.success(value ? `« ${title} » : cuisiné, bon appétit${NBSP}!` : `« ${title} » remis à « prévu ».`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const rate = (rating: 1 | 2 | 3 | 4) => {
    feedback.mutate(
      { id: meal.id, input: { rating } },
      {
        onSuccess: () => toast.success(rating >= 3 ? 'Merci, c’est noté : on le reproposera.' : 'Merci, c’est noté pour les prochains menus.'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <Card padding="none" className="relative overflow-hidden">
      <div className="relative">
        {/* Visuel du plat en grand */}
        <div className={cn('relative w-full', toPlan ? 'aspect-[16/9] lg:aspect-[16/8]' : 'aspect-[4/3] sm:aspect-[16/9] lg:aspect-[16/10]')}>
          {toPlan ? <PlanVisual /> : <MealVisual meal={meal} className="absolute inset-0 size-full" />}
          {!toPlan && <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" aria-hidden="true" />}
          <div className="absolute top-3 left-3 flex flex-wrap items-center gap-2">
            <span className={cn('inline-flex h-7 items-center rounded-full px-3 text-xs font-bold tracking-[0.06em] uppercase shadow-soft', SLOT_PILL[meal.slot])}>{moment}</span>
            {cooked && (
              <Badge tone="basil" variant="solid" icon={<Check />} className="shadow-soft">
                Cuisiné
              </Badge>
            )}
          </div>
          {!toPlan && (
            <div className="absolute inset-x-0 bottom-0 p-4 sm:p-6">
              <p className="text-[13px] font-semibold text-white/85">{slotLabelLong(meal.slot)}</p>
              <h2 className="mt-0.5 font-display text-[28px] leading-[1.08] font-semibold tracking-[-0.02em] text-balance text-white drop-shadow-[0_2px_10px_rgb(0_0_0/0.35)] sm:text-[36px]">
                {title}
              </h2>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <MinutesBadge minutes={minutes} variant="surface" size="md" />
                {meal.servings > 0 && meal.kind === 'recipe' && meal.recipe && (
                  <span className="inline-flex h-7 items-center gap-1 rounded-full bg-surface/90 px-2.5 text-[13px] font-semibold text-ink shadow-soft backdrop-blur">
                    <Users className="size-4" aria-hidden="true" />
                    {servingsText(meal.servings)}
                  </span>
                )}
                {meal.estimatedCostCents !== null && meal.estimatedCostCents > 0 && (
                  <span className="tabular inline-flex h-7 items-center rounded-full bg-surface/90 px-2.5 text-[13px] font-semibold text-ink shadow-soft backdrop-blur">
                    ≈{NBSP}
                    {formatEuros(meal.estimatedCostCents)}
                  </span>
                )}
                <MealKcal meal={meal} size="md" className="shadow-soft" />
                {present.length > 0 && (
                  <span className="ml-auto inline-flex items-center rounded-full bg-surface/90 p-1 pr-2.5 shadow-soft backdrop-blur">
                    <PersonAvatarStack persons={present} size="xs" max={5} />
                    <span className="ml-1.5 text-xs font-semibold text-ink">{present.length > 1 ? `${present.length}${NBSP}à table` : 'à table'}</span>
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-3 p-4 sm:p-5">
          {toPlan ? (
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-2xl font-semibold tracking-[-0.015em] text-ink">Rien de prévu {mealMoment(meal.date, meal.slot, today)}</h2>
                <p className="mt-1 text-sm text-ink-soft">Choisissez un plat dans la semaine, ou laissez Kourses proposer le menu.</p>
              </div>
              <LinkButton to={weekLink} leftIcon={<CalendarDays />} className="shrink-0">
                Choisir un plat
              </LinkButton>
            </div>
          ) : cooked ? (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-basil-soft text-xl" aria-hidden="true">
                  😋
                </span>
                <div>
                  <p className="font-semibold text-ink">Bon appétit{NBSP}!</p>
                  <p className="text-sm text-ink-soft">{familyRating ? 'Merci pour votre avis.' : 'Ça vous a plu ?'}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div role="group" aria-label="Donner un avis sur ce repas" className="flex items-center gap-1">
                  {RATINGS.map((r) => (
                    <button
                      key={r.value}
                      type="button"
                      onClick={() => rate(r.value)}
                      disabled={feedback.isPending}
                      aria-pressed={familyRating === r.value}
                      aria-label={r.label}
                      title={r.label}
                      className={cn(
                        'flex size-11 items-center justify-center rounded-full text-xl transition-[transform,background-color] duration-150 hover:bg-surface-3 active:scale-90 disabled:opacity-60',
                        familyRating === r.value && 'bg-saffron-soft ring-2 ring-saffron',
                      )}
                    >
                      <span aria-hidden="true">{r.emoji}</span>
                    </button>
                  ))}
                </div>
                <Button variant="ghost" size="sm" leftIcon={<Undo2 />} onClick={() => toggleCooked(false)} loading={pending}>
                  Annuler
                </Button>
              </div>
            </motion.div>
          ) : canCook && reached ? (
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              <Button tone="basil" leftIcon={<Check />} onClick={() => toggleCooked(true)} loading={pending} className="sm:min-w-40">
                Cuisiné
              </Button>
              <Button variant="outline" leftIcon={<RotateCcw />} onClick={() => setSkipOpen(true)} disabled={!week}>
                Pas cuisiné
              </Button>
              {meal.recipe && (
                <LinkButton to={`/recettes/${meal.recipe.id}`} variant="ghost" leftIcon={<BookOpen />} className="col-span-2 sm:ml-auto">
                  Voir la recette
                </LinkButton>
              )}
            </div>
          ) : canCook ? (
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-soft">Au menu {mealMoment(meal.date, meal.slot, today)} : vous pourrez le marquer comme cuisiné le jour venu.</p>
              <div className="flex flex-wrap items-center gap-2">
                {meal.recipe && (
                  <LinkButton to={`/recettes/${meal.recipe.id}`} variant="ghost" size="sm" leftIcon={<BookOpen />}>
                    Voir la recette
                  </LinkButton>
                )}
                <LinkButton to={weekLink} variant="outline" size="sm" rightIcon={<ArrowRight />}>
                  Voir la semaine
                </LinkButton>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-soft">
                {meal.kind === 'leftovers'
                  ? 'On finit le plat d’un repas précédent : rien à cuisiner.'
                  : meal.kind === 'out'
                    ? 'Repas pris à l’extérieur : rien à préparer.'
                    : meal.status === 'skipped'
                      ? 'Ce repas n’a pas été cuisiné.'
                      : 'Chacun s’organise : rien n’est prévu.'}
              </p>
              <LinkButton to={weekLink} variant="outline" size="sm" rightIcon={<ArrowRight />}>
                Voir la semaine
              </LinkButton>
            </div>
          )}

          {next && (
            <Link
              to={`/semaine/${mondayOf(next.date)}`}
              className="group -mx-1 flex min-h-11 items-center gap-3 rounded-2xl px-1 py-1 transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <MealVisual meal={next} compact className="size-11 shrink-0 rounded-xl" />
              <span className="min-w-0 flex-1">
                <span className={cn('block text-[11px] font-bold tracking-[0.08em] uppercase', SLOT_TEXT[next.slot])}>
                  Ensuite · {mealMoment(next.date, next.slot, today)}
                </span>
                <span className="block truncate text-[15px] font-semibold text-ink">{mealTitle(next)}</span>
              </span>
              <ArrowRight className="size-5 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>

      {week && <SkipDialog open={skipOpen} onClose={() => setSkipOpen(false)} meal={meal} week={week} slots={slots} />}
    </Card>
  );
}

/** Visuel d'un créneau encore vide : assiette à remplir entourée d'ingrédients. */
function PlanVisual() {
  const stickers = [
    { e: '🥕', c: 'top-[14%] left-[12%] -rotate-12 text-3xl' },
    { e: '🍝', c: 'top-[18%] right-[14%] rotate-12 text-4xl' },
    { e: '🥗', c: 'bottom-[14%] left-[20%] rotate-6 text-4xl' },
    { e: '🧀', c: 'bottom-[18%] right-[22%] -rotate-6 text-3xl' },
    { e: '🍅', c: 'top-[48%] left-[4%] rotate-12 text-2xl' },
    { e: '🌿', c: 'top-[44%] right-[5%] -rotate-12 text-2xl' },
  ];
  return (
    <div className="absolute inset-0 overflow-hidden bg-gradient-to-br from-saffron-soft via-surface-2 to-tomato-soft" aria-hidden="true">
      {stickers.map((s) => (
        <span key={s.e} className={cn('absolute leading-none opacity-80 drop-shadow-[0_6px_10px_rgb(74_46_24/0.18)] motion-safe:animate-float', s.c)}>
          {s.e}
        </span>
      ))}
      <span className="absolute top-1/2 left-1/2 flex size-28 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-4 border-dashed border-line-strong bg-surface shadow-card sm:size-32">
        <span className="text-4xl leading-none opacity-80">🍽️</span>
      </span>
    </div>
  );
}

/** Squelette de la carte héro. */
export function TonightHeroSkeleton() {
  return (
    <Card padding="none" className="overflow-hidden" aria-hidden="true">
      <Skeleton className="aspect-[4/3] w-full rounded-none sm:aspect-[16/9] lg:aspect-[16/10]" />
      <div className="grid grid-cols-2 gap-2 p-4 sm:p-5">
        <Skeleton className="h-11 rounded-full" />
        <Skeleton className="h-11 rounded-full" />
      </div>
    </Card>
  );
}
