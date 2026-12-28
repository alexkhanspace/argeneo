import { BookOpen, CalendarDays, Hand, Sparkles } from 'lucide-react';
import { Button, Card, FoodVisual, LinkButton, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP } from '@/lib/format';

const COLLAGE = [
  { seed: 'Lasagnes bolognaise', emoji: '🍝', cls: 'left-[4%] top-8 -rotate-12', delay: '0s' },
  { seed: 'Soupe de légumes', emoji: '🍲', cls: 'left-[22%] top-1 rotate-6', delay: '-1.5s' },
  { seed: 'Poulet rôti', emoji: '🍗', cls: 'left-[40%] top-6 -rotate-3 z-10 scale-110', delay: '-3s' },
  { seed: 'Salade niçoise', emoji: '🥗', cls: 'left-[58%] top-0 rotate-[10deg]', delay: '-4.5s' },
  { seed: 'Crêpes', emoji: '🥞', cls: 'left-[76%] top-9 rotate-12', delay: '-2.2s' },
];

export interface WeekEmptyProps {
  mealCount: number;
  onGenerate: () => void;
  onManual: () => void;
  /** false : aucune recette dans le foyer (la génération ne pourrait rien proposer). */
  hasRecipes: boolean | undefined;
  past: boolean;
  onToday: () => void;
}

/** Semaine vide : illustration, « Générer ma semaine » et « Planifier à la main ». */
export function WeekEmpty({ mealCount, onGenerate, onManual, hasRecipes, past, onToday }: WeekEmptyProps) {
  return (
    <Card padding="lg" className="overflow-hidden text-center">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,color-mix(in_oklab,var(--color-saffron-soft)_95%,transparent),transparent_75%)]" aria-hidden="true" />
      <div className="relative mx-auto mb-6 h-40 w-full max-w-md" aria-hidden="true">
        {COLLAGE.map((c) => (
          <div key={c.seed} className={cn('absolute size-24 sm:size-28', c.cls)}>
            <div className="size-full animate-float overflow-hidden rounded-[26px] shadow-lift ring-4 ring-surface" style={{ animationDelay: c.delay }}>
              <FoodVisual seed={c.seed} emoji={c.emoji} size="fill" decorations={false} />
            </div>
          </div>
        ))}
      </div>
      <div className="relative">
        {past ? (
          <>
            <h2 className="font-display text-[26px] leading-tight font-semibold tracking-[-0.02em] text-ink">Rien de noté cette semaine-là</h2>
            <p className="mx-auto mt-2 max-w-md text-[15px] text-ink-soft">Les repas passés apparaissent ici quand ils ont été planifiés ou cuisinés.</p>
            <div className="mt-6 flex justify-center">
              <Button leftIcon={<CalendarDays />} onClick={onToday}>
                Revenir à cette semaine
              </Button>
            </div>
          </>
        ) : (
          <>
            <h2 className="font-display text-[26px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-[30px]">Votre semaine est encore vide</h2>
            <p className="mx-auto mt-2 max-w-md text-[15px] text-ink-soft">
              Kourses compose vos {mealCount}
              {NBSP}repas en quelques secondes, à partir de vos recettes, de vos goûts, des allergies et de votre budget. Vous gardez la main sur chaque plat.
            </p>
            {hasRecipes === false && (
              <p className="mx-auto mt-4 max-w-md rounded-2xl bg-saffron-soft px-4 py-3 text-[14px] text-saffron-ink">
                Aucune recette pour l’instant{NBSP}: ajoutez vos plats de famille (ou le pack de démarrage) pour que Kourses puisse les proposer.
              </p>
            )}
            <div className="mt-6 flex flex-col items-stretch justify-center gap-2 sm:flex-row sm:items-center">
              {hasRecipes === false ? (
                <LinkButton to="/recettes" size="lg" leftIcon={<BookOpen />}>
                  Ajouter des recettes
                </LinkButton>
              ) : (
                <Button size="lg" leftIcon={<Sparkles />} onClick={onGenerate}>
                  Générer ma semaine
                </Button>
              )}
              <Button size="lg" variant="outline" leftIcon={<Hand />} onClick={onManual}>
                Planifier à la main
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

/** Squelette de chargement de la page Semaine. */
export function WeekSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Chargement de la semaine">
      <Skeleton className="h-14 w-full rounded-full sm:w-96" />
      <div className="flex flex-col gap-4 rounded-3xl border border-line/70 bg-surface p-4 sm:flex-row sm:items-center sm:p-5">
        <div className="flex items-center gap-4">
          <Skeleton className="h-[104px] w-[168px] rounded-t-full rounded-b-2xl" />
          <div className="flex flex-1 flex-col gap-3 sm:hidden">
            <Skeleton shape="text" className="h-5 w-24" />
            <Skeleton shape="text" className="h-5 w-20" />
            <Skeleton shape="text" className="h-5 w-24" />
          </div>
        </div>
        <div className="flex flex-1 flex-col gap-3">
          <Skeleton className="h-13 w-full rounded-full" />
          <div className="flex gap-2">
            <Skeleton className="h-11 flex-1 rounded-full" />
            <Skeleton className="h-11 flex-1 rounded-full" />
          </div>
        </div>
      </div>
      {[0, 1, 2].map((d) => (
        <div key={d} className="flex flex-col gap-2.5">
          <Skeleton shape="text" className="h-6 w-40" />
          {[0, 1].map((m) => (
            <div key={m} className="flex items-center gap-3 rounded-3xl border border-line/70 bg-surface p-2.5">
              <Skeleton className="size-[84px] rounded-2xl" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton shape="text" className="h-4 w-16" />
                <Skeleton shape="text" className="h-4 w-4/5" />
                <Skeleton shape="text" className="w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
