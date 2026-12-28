import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import type { MealSlot } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useUpdateHousehold } from '@/api/queries/household';
import { Card, Chip } from '@/components/ui';
import { formatMinutes } from '@/lib/format';
import { FieldGroup } from '../FieldGroup';
import { MealSlotsPicker } from '../MealSlotsPicker';
import { MINUTES_PRESETS } from '../constants';
import { StepFooter, StepHeader } from './WizardShell';

const FORM_ID = 'onboarding-meals';

export interface MealsChoice {
  slots: MealSlot[];
  weekdayMaxMinutes: number;
  weekendMaxMinutes: number;
}

function MinutesChips({ value, onChange, label, presets = MINUTES_PRESETS }: { value: number; onChange: (v: number) => void; label: string; presets?: number[] }) {
  const options = presets.includes(value) ? presets : [...presets, value].sort((a, b) => a - b);
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((m) => (
        <Chip key={m} role="radio" aria-checked={m === value} aria-pressed={undefined} selected={m === value} tone="saffron" onClick={() => onChange(m)}>
          {formatMinutes(m)}
        </Chip>
      ))}
    </div>
  );
}

export interface MealsStepProps {
  step: number;
  total: number;
  value: MealsChoice;
  onChange: (v: MealsChoice) => void;
  onBack: () => void;
  onNext: () => void;
}

/** Étape « Repas à planifier » : créneaux et temps disponible. */
export function MealsStep({ step, total, value, onChange, onBack, onNext }: MealsStepProps) {
  const update = useUpdateHousehold();
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await update.mutateAsync({
        mealSlots: value.slots,
        settings: { weekdayMaxMinutes: value.weekdayMaxMinutes, weekendMaxMinutes: value.weekendMaxMinutes },
      });
      onNext();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <StepHeader
        step={step}
        total={total}
        emoji="⏱️"
        title="Quels repas planifier ?"
        description="Kourses prépare les menus de ces repas, chaque jour de la semaine, en respectant le temps que vous avez."
      />
      <form id={FORM_ID} onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-6">
        <MealSlotsPicker value={value.slots} onChange={(slots) => onChange({ ...value, slots })} />
        <Card className="flex flex-col gap-6">
          <FieldGroup label="En semaine, on cuisine au maximum…" hint="Préparation et cuisson comprises, pour les soirs de semaine.">
            <MinutesChips label="Temps maximal en semaine" value={value.weekdayMaxMinutes} onChange={(m) => onChange({ ...value, weekdayMaxMinutes: m })} />
          </FieldGroup>
          <FieldGroup label="Le week-end…" hint="Plus de temps ? Place aux plats mijotés et aux recettes à quatre mains.">
            <MinutesChips
              label="Temps maximal le week-end"
              value={value.weekendMaxMinutes}
              onChange={(m) => onChange({ ...value, weekendMaxMinutes: m })}
              presets={[30, 45, 60, 90, 120, 180]}
            />
          </FieldGroup>
        </Card>
      </form>
      <StepFooter formId={FORM_ID} onBack={onBack} loading={saving} />
    </>
  );
}
