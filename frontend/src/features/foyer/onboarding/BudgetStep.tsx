import { useState, type FormEvent } from 'react';
import { ChevronDown, Info, PencilLine } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage } from '@/api/client';
import { useBudgetAdvice, useUpdateHousehold } from '@/api/queries/household';
import { Button, Card, Field, Input } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros } from '@/lib/format';
import { BudgetLevelCards } from '../BudgetLevelCards';
import type { BudgetLevel } from '../constants';
import { budgetInputError, parseEurosToCents } from '../money';
import { StepFooter, StepHeader } from './WizardShell';

const FORM_ID = 'onboarding-budget';

export interface BudgetChoice {
  level: BudgetLevel;
  /** Montant saisi à la main (texte), utilisé si `custom` est vrai. */
  amount: string;
  custom: boolean;
}

export interface BudgetStepProps {
  step: number;
  total: number;
  value: BudgetChoice;
  onChange: (v: BudgetChoice) => void;
  onBack: () => void;
  onNext: (weeklyBudgetCents: number | null) => void;
}

/** Étape « Budget » : les trois niveaux du budget conseillé, ou un montant libre. */
export function BudgetStep({ step, total, value, onChange, onBack, onNext }: BudgetStepProps) {
  const advice = useBudgetAdvice();
  const update = useUpdateHousehold();
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  const amountError = value.custom ? (value.amount.trim() ? budgetInputError(value.amount) : 'Indiquez un montant, ou choisissez un niveau.') : null;
  const chosenCents = value.custom ? parseEurosToCents(value.amount) : (advice.data?.levels[value.level] ?? null);

  const save = async (cents: number | null, level: BudgetLevel) => {
    setSaving(true);
    try {
      await update.mutateAsync({ weeklyBudgetCents: cents, settings: { budgetLevel: level } });
      onNext(cents);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (amountError) return;
    if (!value.custom && !advice.data) {
      toast.error('Le budget conseillé n’est pas encore calculé : saisissez un montant ou réessayez.');
      return;
    }
    await save(chosenCents === null || Number.isNaN(chosenCents) ? null : chosenCents, value.level);
  };

  return (
    <>
      <StepHeader
        step={step}
        total={total}
        emoji="💶"
        title="Quel budget pour la semaine ?"
        description="Voici un repère calculé d’après vos repas et les besoins de chacun. Choisissez un niveau, ou fixez votre propre montant."
      />
      <form id={FORM_ID} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-5">
        {advice.isError ? (
          <Card variant="soft" className="text-sm text-ink-soft">
            Le budget conseillé est indisponible pour le moment ({errorMessage(advice.error)}). Vous pouvez saisir un montant ci-dessous.
          </Card>
        ) : (
          <BudgetLevelCards advice={advice.data} value={value.custom ? null : value.level} onChange={(level) => onChange({ ...value, level, custom: false })} />
        )}

        <Card variant={value.custom ? 'default' : 'soft'} className={cn('transition-colors', value.custom && 'ring-2 ring-tomato/40')}>
          {value.custom ? (
            <Field label="Notre budget par semaine" error={touched ? (amountError ?? undefined) : undefined} hint="Montant pour toute la famille, courses alimentaires et produits du quotidien.">
              <Input
                inputMode="decimal"
                value={value.amount}
                onChange={(e) => onChange({ ...value, amount: e.target.value.replace(/[^\d,.\s€]/g, '').slice(0, 10) })}
                placeholder="150"
                rightSlot={<span className="px-2">€</span>}
                data-autofocus
                autoFocus
              />
            </Field>
          ) : (
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-soft">Vous avez déjà un budget en tête ?</p>
              <Button variant="outline" size="sm" leftIcon={<PencilLine />} onClick={() => onChange({ ...value, custom: true })}>
                Saisir mon montant
              </Button>
            </div>
          )}
        </Card>

        {advice.data && (
          <details className="group rounded-2xl bg-surface-2 px-4 py-3 text-[13px] leading-relaxed text-ink-soft">
            <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-ink [&::-webkit-details-marker]:hidden">
              <Info className="size-4 shrink-0 text-blueberry-ink" aria-hidden="true" />
              Comment ce repère est-il calculé ?
              <ChevronDown className="ml-auto size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <p className="mt-2">{advice.data.explanation}</p>
          </details>
        )}

        {chosenCents !== null && !Number.isNaN(chosenCents) && !amountError && (
          <p className="text-center text-[15px] text-ink" aria-live="polite">
            Budget retenu : <strong className="tabular font-display text-lg">{formatEuros(chosenCents, { auto: true })}</strong> par semaine
          </p>
        )}
      </form>
      <StepFooter
        formId={FORM_ID}
        onBack={onBack}
        loading={saving}
        nextLabel="Valider le budget"
        aside={
          <Button variant="ghost" size="sm" disabled={saving} onClick={() => void save(null, value.level)}>
            Je verrai plus tard
          </Button>
        }
      />
    </>
  );
}
