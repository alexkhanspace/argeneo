import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import type { BudgetAdvice, IsoDate } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useUpdateHousehold } from '@/api/queries/household';
import { useUpdateWeek } from '@/api/queries/weeks';
import { Button, Checkbox, Chip, Dialog, Field, Input } from '@/components/ui';
import { formatEuros, formatWeekRange, NBSP } from '@/lib/format';

export interface BudgetDialogProps {
  open: boolean;
  onClose: () => void;
  weekStart: IsoDate;
  budgetCents: number | null;
  estimatedCents: number | null;
  householdBudgetCents: number | null;
  advice: BudgetAdvice | undefined;
}

function toEurosText(cents: number | null): string {
  return cents === null ? '' : String(Math.round(cents) / 100).replace('.', ',');
}

function parseEuros(text: string): number | null | 'invalid' {
  const t = text.trim().replace(/\s/g, '').replace('€', '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 10_000) return 'invalid';
  return Math.round(n * 100);
}

/** Budget de la semaine (avec repères : budget habituel, budget conseillé). */
export function BudgetDialog(props: BudgetDialogProps) {
  return (
    <Dialog open={props.open} onClose={props.onClose} title="Budget de la semaine" description={`Semaine du ${formatWeekRange(props.weekStart)}`} emoji="💶" size="sm">
      {props.open && <BudgetForm {...props} />}
    </Dialog>
  );
}

function BudgetForm({ onClose, weekStart, budgetCents, estimatedCents, householdBudgetCents, advice }: BudgetDialogProps) {
  const [text, setText] = useState(toEurosText(budgetCents ?? householdBudgetCents));
  const [asDefault, setAsDefault] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const updateWeek = useUpdateWeek();
  const updateHousehold = useUpdateHousehold();
  const pending = updateWeek.isPending || updateHousehold.isPending;

  const suggestions: { label: string; cents: number; emoji: string }[] = [];
  if (householdBudgetCents) suggestions.push({ label: 'Habituel', cents: householdBudgetCents, emoji: '🏠' });
  if (advice) {
    suggestions.push({ label: 'Économique', cents: advice.levels.economique, emoji: '🪙' });
    suggestions.push({ label: 'Équilibré', cents: advice.levels.equilibre, emoji: '⚖️' });
    suggestions.push({ label: 'Confort', cents: advice.levels.confort, emoji: '🌟' });
  }
  const parsed = parseEuros(text);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (parsed === 'invalid') {
      setError('Indiquez un montant entre 0 et 10 000 €.');
      return;
    }
    try {
      await updateWeek.mutateAsync({ start: weekStart, patch: { budgetCents: parsed } });
      if (asDefault) await updateHousehold.mutateAsync({ weeklyBudgetCents: parsed });
      toast.success(parsed === null ? 'Budget retiré pour cette semaine.' : `Budget fixé à ${formatEuros(parsed, { auto: true })}.`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <Field
        label="Montant"
        hint={estimatedCents !== null ? `Menu estimé à ${formatEuros(estimatedCents)} pour l’instant.` : 'Laissez vide pour ne pas fixer de budget.'}
        error={error}
      >
        <Input
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          placeholder="Ex. 120"
          rightSlot={<span className="text-sm font-semibold text-ink-soft">€</span>}
          inputSize="lg"
          data-autofocus="true"
        />
      </Field>
      {suggestions.length > 0 && (
        <div>
          <p className="mb-2 text-[13px] font-semibold text-ink-soft">Repères</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <Chip key={s.label} size="sm" icon={s.emoji} selected={parsed === s.cents} tone="basil" onClick={() => setText(toEurosText(s.cents))}>
                {s.label}
                {NBSP}· {formatEuros(s.cents, { compact: true })}
              </Chip>
            ))}
          </div>
          {advice && <p className="mt-2 text-xs text-ink-soft">Niveaux conseillés d’après les besoins de chaque personne du foyer.</p>}
        </div>
      )}
      <Checkbox checked={asDefault} onChange={setAsDefault} label="Utiliser aussi pour les prochaines semaines" description="Devient le budget habituel du foyer." />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose} disabled={pending}>
          Annuler
        </Button>
        <Button type="submit" loading={pending}>
          Enregistrer
        </Button>
      </div>
    </form>
  );
}
