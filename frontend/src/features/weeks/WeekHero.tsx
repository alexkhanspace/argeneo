import type { ReactNode } from 'react';
import { CalendarCheck2, ChefHat, Pencil, ShoppingBasket, Sparkles, UserMinus } from 'lucide-react';
import type { BudgetAdvice, WeekDetail } from '@shared/api-types';
import { WeekPdfButton } from '@/components/pdf/PdfButtons';
import { BudgetGauge, Button, Card, LinkButton, RingProgress } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, NBSP } from '@/lib/format';
import { weekStats, type PersonLite } from './meta';
import { WeekNutritionSummary, weekNutritionByPerson } from './WeekNutrition';

export interface WeekHeroProps {
  week: WeekDetail;
  advice: BudgetAdvice | undefined;
  /** Semaine entièrement passée : pas de génération. */
  past: boolean;
  onGenerate: () => void;
  onEditBudget: () => void;
  onAbsences: () => void;
  /** Bandeau sous le contenu (absences de la semaine). */
  footer?: ReactNode;
  /** Personnes du foyer : moyenne des apports de la semaine de chacun (avatars). */
  persons?: PersonLite[];
}

function StatLine({ icon, value, label, className }: { icon: ReactNode; value: ReactNode; label: ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2.5', className)}>
      <span className="inline-flex size-10 shrink-0 items-center justify-center">{icon}</span>
      <div className="min-w-0 leading-tight">
        <div className="tabular font-display text-[19px] font-semibold tracking-[-0.01em] text-ink">{value}</div>
        <div className="truncate text-xs font-semibold text-ink-soft">{label}</div>
      </div>
    </div>
  );
}

/** Bandeau de la semaine : jauge de budget (cliquable), compteurs, actions principales. */
export function WeekHero({ week, advice, past, onGenerate, onEditBudget, onAbsences, footer, persons }: WeekHeroProps) {
  const stats = weekStats(week);
  const estimated = week.estimatedCostCents ?? 0;
  const ratio = stats.total ? stats.planned / stats.total : 0;
  const absences = week.absences.length;

  return (
    <Card padding="none" className="overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(70%_60%_at_0%_0%,color-mix(in_oklab,var(--color-saffron-soft)_90%,transparent),transparent_70%),radial-gradient(60%_60%_at_100%_100%,color-mix(in_oklab,var(--color-tomato-soft)_80%,transparent),transparent_70%)]"
        aria-hidden="true"
      />
      <div className="relative grid gap-4 p-4 sm:p-5 md:grid-cols-[auto_minmax(0,1fr)] md:items-center md:gap-6">
        <div className="flex items-center gap-3 sm:gap-5">
          <button
            type="button"
            onClick={onEditBudget}
            className="group relative -m-1 shrink-0 rounded-3xl p-1 transition-colors hover:bg-surface/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            aria-label={`Modifier le budget de la semaine (actuellement ${week.budgetCents !== null ? formatEuros(week.budgetCents, { auto: true }) : 'non défini'})`}
          >
            <BudgetGauge
              label="Estimé"
              valueCents={estimated}
              budgetCents={week.budgetCents}
              markerCents={advice?.recommendedCents ?? null}
              markerLabel="Conseillé"
              size="sm"
            />
            <span className="absolute top-0 right-0 inline-flex size-8 items-center justify-center rounded-full bg-surface text-ink-soft shadow-soft transition-colors group-hover:text-tomato-ink" aria-hidden="true">
              <Pencil className="size-3.5" />
            </span>
          </button>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 md:hidden">
            <HeroStats stats={stats} ratio={ratio} />
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="hidden grid-cols-3 gap-3 md:grid">
            <HeroStats stats={stats} ratio={ratio} />
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {!past && !stats.empty && (
              <Button size="lg" leftIcon={<Sparkles />} onClick={onGenerate} className="sm:w-auto" fullWidth>
                Générer la semaine
              </Button>
            )}
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 sm:flex">
              <LinkButton to="/courses" variant="outline" leftIcon={<ShoppingBasket />} aria-label="Liste de courses">
                <span className="sm:hidden">Courses</span>
                <span className="hidden sm:inline">Liste de courses</span>
              </LinkButton>
              <Button variant="outline" leftIcon={<UserMinus />} onClick={onAbsences} aria-label={absences ? `Absences (${absences})` : 'Absences'}>
                {/* Libellé court sur mobile (colonne étroite à côté de « Courses ») : « Absences » y était tronqué. */}
                <span className="sm:hidden">Absents</span>
                <span className="hidden sm:inline">Absences</span>
                {absences > 0 && (
                  <span className="tabular absolute -top-1.5 -right-1 inline-flex min-w-5 items-center justify-center rounded-full bg-tomato-strong px-1.5 text-[11px] leading-5 font-bold text-white ring-2 ring-surface" aria-hidden="true">
                    {absences}
                  </span>
                )}
              </Button>
              <WeekPdfButton weekStart={week.startDate} variant="icon" />
            </div>
          </div>
        </div>
      </div>
      {persons && weekNutritionByPerson(week).length > 0 && (
        <div className="relative border-t border-line/70 px-4 pt-3.5 pb-4 sm:px-5">
          <WeekNutritionSummary week={week} persons={persons} />
        </div>
      )}
      {footer && <div className="relative border-t border-line/70 bg-surface/50 px-4 py-2.5 sm:px-5">{footer}</div>}
    </Card>
  );
}

function HeroStats({ stats, ratio }: { stats: ReturnType<typeof weekStats>; ratio: number }) {
  return (
    <>
      <StatLine
        icon={
          <RingProgress value={ratio} size={40} thickness={5} tone={ratio >= 1 ? 'basil' : 'saffron'} aria-label={`${stats.planned} repas planifiés sur ${stats.total}`}>
            <CalendarCheck2 className="size-4 text-ink-soft" aria-hidden="true" />
          </RingProgress>
        }
        value={
          <>
            {stats.planned}
            <span className="text-[15px] text-ink-soft">/{stats.total}</span>
          </>
        }
        label="repas planifiés"
      />
      <StatLine
        icon={
          <span className="inline-flex size-10 items-center justify-center rounded-full bg-basil-soft text-basil-ink">
            <ChefHat className="size-5" aria-hidden="true" />
          </span>
        }
        value={stats.cooked}
        label={stats.cooked > 1 ? 'repas cuisinés' : 'repas cuisiné'}
      />
      <StatLine
        icon={<span className="inline-flex size-10 items-center justify-center rounded-full bg-saffron-soft text-lg leading-none">💶</span>}
        value={stats.perPortionCents !== null ? formatEuros(stats.perPortionCents) : '—'}
        label={`par portion${NBSP}(moy.)`}
      />
    </>
  );
}
