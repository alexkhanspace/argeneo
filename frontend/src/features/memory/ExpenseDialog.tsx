import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import type { ExpenseDto } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useCreateExpense, useMenuWeeks } from '@/api/queries/memory';
import { Button, Dialog, Field, Input, SegmentedControl, Textarea } from '@/components/ui';
import { addDays, formatEuros, formatWeekRange, isIsoDate, mondayOf, NBSP, todayIso } from '@/lib/format';

/** Montant maximal accepté par le serveur (100 000 €). */
const MAX_CENTS = 10_000_000;
const STORE_MAX = 60;
const NOTE_MAX = 300;

/** « 87,40 », « 87.4 € », « 1 234,5 » → centimes ; vide → null ; illisible → NaN. */
export function parseAmountToCents(text: string): number | null {
  const t = text.replace(/[\s\u00A0\u202F€]/g, '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return Number.NaN;
  return Math.round(Number(t) * 100);
}

type WeekChoice = 'ticket' | 'next';

export interface ExpenseDialogProps {
  open: boolean;
  onClose: () => void;
  /** Magasins déjà utilisés (suggestions). */
  stores?: string[];
  onSaved?: (expense: ExpenseDto) => void;
}

/** Saisie d'une dépense réelle (montant du ticket, date, magasin, note, semaine comptée). */
export function ExpenseDialog({ open, onClose, stores = [], onSaved }: ExpenseDialogProps) {
  const create = useCreateExpense();
  const today = todayIso();

  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [store, setStore] = useState('Leclerc');
  const [note, setNote] = useState('');
  const [week, setWeek] = useState<WeekChoice>('ticket');
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  // Chaque ouverture repart d'un formulaire vierge (date du jour, Leclerc).
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setAmount('');
      setDate(todayIso());
      setStore(stores[0] ?? 'Leclerc');
      setNote('');
      setWeek('ticket');
      setSubmitted(false);
      setServerError(null);
    }
  }

  const cents = parseAmountToCents(amount);
  const amountError =
    cents === null
      ? submitted
        ? 'Indiquez le montant du ticket.'
        : null
      : Number.isNaN(cents)
        ? 'Montant invalide (ex. 87,40).'
        : cents <= 0
          ? 'Le montant doit être positif.'
          : cents > MAX_CENTS
            ? `100${NBSP}000${NBSP}€ au maximum.`
            : null;
  const dateValid = isIsoDate(date);
  const dateError = !dateValid ? (submitted ? 'Date invalide.' : null) : date > today ? 'La date ne peut pas être dans le futur.' : null;
  const storeError = submitted && !store.trim() ? 'Indiquez le magasin.' : null;
  const ticketMonday = dateValid ? mondayOf(date) : mondayOf(today);
  const nextMonday = addDays(ticketMonday, 7);
  const weekStart = week === 'next' ? nextMonday : ticketMonday;
  const busy = create.isPending;
  // Le serveur ne rattache la dépense à la semaine suivante que si son menu existe déjà.
  const menuWeeks = useMenuWeeks(ticketMonday, nextMonday, { enabled: open });
  const nextWeekMissing = week === 'next' && !!menuWeeks.data && !menuWeeks.data.some((w) => w.startDate === nextMonday);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setSubmitted(true);
    setServerError(null);
    if (cents === null || Number.isNaN(cents) || cents <= 0 || cents > MAX_CENTS || !dateValid || date > today || !store.trim() || busy) return;
    try {
      const saved = await create.mutateAsync({
        date,
        amountCents: cents,
        store: store.trim().slice(0, STORE_MAX),
        note: note.trim() ? note.trim().slice(0, NOTE_MAX) : null,
        weekStart,
      });
      toast.success(`Dépense de ${formatEuros(saved.amountCents)} enregistrée`);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && (err.status === 400 || err.status === 409)) setServerError(err.message);
      else toast.error(errorMessage(err));
    }
  };

  const storeOptions = Array.from(new Set(['Leclerc', ...stores])).slice(0, 8);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title="Ajouter une dépense"
      description="Le montant réel du ticket de caisse&nbsp;: il est comparé au budget et au coût estimé des menus."
      emoji="🧾"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button type="submit" form="expense-form" loading={busy} tone="basil">
            Enregistrer
          </Button>
        </>
      }
    >
      <form id="expense-form" onSubmit={(e) => void submit(e)} className="flex flex-col gap-5" noValidate>
        <Field label="Montant du ticket" required error={amountError ?? undefined}>
          <Input
            data-autofocus
            inputMode="decimal"
            autoComplete="off"
            inputSize="lg"
            placeholder="87,40"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            rightSlot={<span className="pr-2 text-base">€</span>}
          />
        </Field>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field label="Date du ticket" required error={dateError ?? undefined}>
            <Input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Magasin" required error={storeError ?? undefined}>
            <Input value={store} maxLength={STORE_MAX} list="expense-stores" autoComplete="off" onChange={(e) => setStore(e.target.value)} />
            <datalist id="expense-stores">
              {storeOptions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
        </div>

        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold text-ink">Compter dans le budget de</legend>
          <SegmentedControl<WeekChoice>
            aria-label="Semaine comptée"
            fullWidth
            value={week}
            onChange={setWeek}
            options={[
              { value: 'ticket', label: 'La semaine du ticket' },
              { value: 'next', label: 'La semaine suivante' },
            ]}
          />
          {nextWeekMissing ? (
            <p className="mt-2 rounded-2xl bg-saffron-soft px-3 py-2 text-[13px] leading-snug text-saffron-ink">
              Pas encore de menu pour la semaine du {formatWeekRange(nextMonday)}&nbsp;: la dépense sera comptée dans la semaine du ticket ({formatWeekRange(ticketMonday)}).
            </p>
          ) : (
            <p className="mt-2 text-[13px] text-ink-soft">
              Semaine du {formatWeekRange(weekStart)}
              {week === 'next' ? '\u00A0: pratique pour les courses du week-end faites pour le menu à venir.' : '.'}
            </p>
          )}
        </fieldset>

        <Field label="Note" optional labelAside={note.length > NOTE_MAX * 0.8 ? <span className="tabular">{`${note.length} / ${NOTE_MAX}`}</span> : undefined}>
          <Textarea rows={2} value={note} maxLength={NOTE_MAX} placeholder="Courses de la semaine, anniversaire de Léa…" onChange={(e) => setNote(e.target.value)} />
        </Field>

        {serverError && (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm font-medium text-danger-ink">
            {serverError}
          </p>
        )}
      </form>
    </Dialog>
  );
}
