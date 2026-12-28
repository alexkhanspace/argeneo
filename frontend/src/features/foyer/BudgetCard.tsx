import { useEffect, useState } from 'react';
import { ChevronDown, Info, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { BudgetAdvice, HouseholdDto, PersonDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useBudgetAdvice, useUpdateHousehold } from '@/api/queries/household';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Badge, BudgetGauge, Button, Card, CardDescription, CardHeader, CardTitle, Divider, Field, Input, SegmentedControl, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, pluralize } from '@/lib/format';
import { BUDGET_LEVELS, SETTINGS_DEFAULTS, type BudgetLevel } from './constants';
import { budgetInputError, centsToInput, parseEurosToCents } from './money';
import { portionLabel } from './personDraft';

function GaugeCaption({ budget, recommended }: { budget: number | null; recommended: number }) {
  if (budget === null || budget <= 0) {
    return (
      <span className="tabular inline-flex items-center rounded-full bg-surface-3 px-3 py-1 text-[13px] font-semibold text-ink-soft">
        Aucun budget défini
      </span>
    );
  }
  const gap = budget - recommended;
  if (gap >= 0) {
    return (
      <span className="tabular inline-flex items-center rounded-full bg-basil-soft px-3 py-1 text-[13px] font-semibold text-basil-ink">
        {gap === 0 ? 'Budget aligné sur le repère' : `Marge de ${formatEuros(gap, { compact: true })} sur le repère`}
      </span>
    );
  }
  return (
    <span className="tabular inline-flex items-center rounded-full bg-saffron-soft px-3 py-1 text-[13px] font-semibold text-saffron-ink">
      {formatEuros(-gap, { compact: true })} sous le repère conseillé
    </span>
  );
}

function PerPersonDetail({ advice, persons }: { advice: BudgetAdvice; persons: PersonDto[] }) {
  if (!advice.perPerson.length) {
    return <p className="text-sm text-ink-soft">Ajoutez au moins une personne active pour calculer le budget conseillé.</p>;
  }
  const max = Math.max(...advice.perPerson.map((p) => p.weeklyCents), 1);
  return (
    <ul className="flex flex-col gap-2.5">
      {advice.perPerson.map((row) => {
        const person = persons.find((p) => p.id === row.personId);
        return (
          <li key={row.personId} className="flex items-center gap-3">
            <PersonAvatar person={person ?? { name: row.name, avatar: null, color: null }} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-semibold text-ink">
                  {row.name} <span className="tabular font-medium text-ink-soft">· portion {portionLabel(row.portionFactor)}</span>
                </span>
                <span className="tabular shrink-0 font-display text-[15px] font-semibold text-ink">{formatEuros(row.weeklyCents, { compact: true })}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                <div className="h-full rounded-full bg-aubergine/70" style={{ width: `${Math.max(4, (row.weeklyCents / max) * 100)}%` }} />
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export interface BudgetCardProps {
  household: HouseholdDto;
  persons: PersonDto[];
  className?: string;
}

/** Budget de la semaine : notre montant, le repère conseillé (3 niveaux), le détail par personne. */
export function BudgetCard({ household, persons, className }: BudgetCardProps) {
  const adviceQuery = useBudgetAdvice();
  const update = useUpdateHousehold();
  const advice = adviceQuery.data;
  const saved = household.weeklyBudgetCents;
  const [text, setText] = useState(centsToInput(saved));
  const [pendingField, setPendingField] = useState<'budget' | 'level' | 'apply' | 'clear' | null>(null);
  const level: BudgetLevel = household.settings.budgetLevel ?? SETTINGS_DEFAULTS.budgetLevel;

  useEffect(() => {
    setText(centsToInput(saved));
  }, [saved]);

  const error = budgetInputError(text);
  const typed = parseEurosToCents(text);
  const changed = !error && (typed ?? null) !== saved;

  const patchBudget = async (cents: number | null, field: 'budget' | 'apply' | 'clear') => {
    setPendingField(field);
    try {
      await update.mutateAsync({ weeklyBudgetCents: cents });
      toast.success(cents === null ? 'Budget retiré' : `Budget de la semaine : ${formatEuros(cents, { auto: true })}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPendingField(null);
    }
  };

  const changeLevel = async (next: BudgetLevel) => {
    if (next === level) return;
    setPendingField('level');
    try {
      await update.mutateAsync({ settings: { budgetLevel: next } });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPendingField(null);
    }
  };

  const recommended = advice?.recommendedCents ?? 0;

  return (
    <Card className={className}>
      <CardHeader action={<Badge tone="aubergine" className="max-sm:hidden">Repère indicatif</Badge>}>
        <CardTitle icon="💶">Budget de la semaine</CardTitle>
        <CardDescription>Fixez votre budget ; Kourses le compare à un repère calculé d’après les besoins de chacun.</CardDescription>
      </CardHeader>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-[auto_minmax(0,1fr)] md:items-center">
        <div className="flex justify-center">
          {advice ? (
            <BudgetGauge
              label="Conseillé"
              valueCents={recommended}
              budgetCents={saved}
              markerCents={advice.historyAvgCents}
              markerLabel="Moyenne observée"
              caption={<GaugeCaption budget={saved} recommended={recommended} />}
            />
          ) : adviceQuery.isError ? (
            <p className="max-w-56 text-center text-sm text-ink-soft">Le budget conseillé est indisponible pour le moment.</p>
          ) : (
            <Skeleton className="h-36 w-56 rounded-[28px]" />
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (changed) void patchBudget(typed, 'budget');
            }}
            noValidate
          >
            <Field label="Notre budget hebdomadaire" error={error ?? undefined} hint={saved === null ? 'Laissez vide pour ne pas fixer de budget.' : undefined}>
              <Input
                inputMode="decimal"
                value={text}
                onChange={(e) => setText(e.target.value.replace(/[^\d,.\s€]/g, '').slice(0, 10))}
                placeholder={advice ? centsToInput(Math.round(recommended / 100) * 100) : '120'}
                rightSlot={<span className="px-2">€</span>}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={!changed} loading={pendingField === 'budget'}>
                Enregistrer
              </Button>
              {advice && recommended > 0 && recommended !== saved && (
                <Button type="button" size="sm" variant="soft" tone="aubergine" leftIcon={<Sparkles />} loading={pendingField === 'apply'} onClick={() => void patchBudget(recommended, 'apply')}>
                  Utiliser le conseillé ({formatEuros(recommended, { compact: true })})
                </Button>
              )}
              {saved !== null && (
                <Button type="button" size="sm" variant="ghost" loading={pendingField === 'clear'} onClick={() => void patchBudget(null, 'clear')}>
                  Retirer
                </Button>
              )}
            </div>
          </form>

          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-semibold text-ink" aria-hidden="true">
              Niveau du repère
            </p>
            <SegmentedControl<BudgetLevel>
              aria-label="Niveau du budget conseillé"
              fullWidth
              size="sm"
              value={level}
              onChange={(v) => void changeLevel(v)}
              options={BUDGET_LEVELS.map((l) => ({
                value: l.code,
                label: l.label,
                disabled: pendingField === 'level',
              }))}
              className="[&_button]:px-2"
            />
            <p className="text-[13px] text-ink-soft">
              {advice && (
                <strong className="tabular font-semibold text-ink">
                  {formatEuros(advice.levels[level], { compact: true })} par semaine.{' '}
                </strong>
              )}
              {BUDGET_LEVELS.find((l) => l.code === level)?.description}
            </p>
          </div>
        </div>
      </div>

      {advice && (
        <>
          <Divider className="my-5" />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div>
              <h4 className="mb-3 text-sm font-bold text-ink">Détail par personne</h4>
              <PerPersonDetail advice={advice} persons={persons} />
            </div>
            <div className="flex flex-col gap-3">
              <h4 className="text-sm font-bold text-ink">Historique et méthode</h4>
              <p className={cn('text-[13px]', advice.historyAvgCents !== null ? 'text-ink' : 'text-ink-soft')}>
                {advice.historyAvgCents !== null ? (
                  <>
                    Moyenne observée : <strong className="tabular">{formatEuros(advice.historyAvgCents, { compact: true })}</strong> par semaine
                    {advice.historyWeeks ? ` sur ${pluralize(advice.historyWeeks, 'semaine')}` : ''}
                    {advice.historySource === 'expenses' ? ' (tickets de caisse).' : advice.historySource === 'estimated' ? ' (coût estimé des menus).' : '.'}
                  </>
                ) : (
                  'Pas encore d’historique : la moyenne observée apparaîtra après vos premières semaines de menus ou de courses.'
                )}
              </p>
              <details className="group rounded-2xl bg-surface-2 px-3.5 py-3 text-[13px] leading-relaxed text-ink-soft">
                <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-ink [&::-webkit-details-marker]:hidden">
                  <Info className="size-4 shrink-0 text-blueberry-ink" aria-hidden="true" />
                  Comment le repère est-il calculé ?
                  <ChevronDown className="ml-auto size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="mt-2">{advice.explanation}</p>
                {advice.method && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <Badge tone="neutral">{pluralize(advice.method.mealsPerWeek, 'repas')} / pers. / sem.</Badge>
                    <Badge tone="neutral">Plat {formatEuros(advice.method.mainPortionCents)}</Badge>
                    {household.mealSlots.includes('breakfast') && <Badge tone="neutral">Petit-déj {formatEuros(advice.method.breakfastPortionCents)}</Badge>}
                    <Badge tone="neutral">+{advice.method.extrasPercent}{'\u00a0'}% de base</Badge>
                  </div>
                )}
              </details>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
