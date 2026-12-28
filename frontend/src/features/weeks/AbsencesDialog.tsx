import { useState, type FormEvent } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { AbsenceDto, IsoDate, MealSlot, Uuid } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useCreateAbsence, useDeleteAbsence } from '@/api/queries/weeks';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Button, Chip, Dialog, EmptyState, Field, IconButton, Input, LinkButton, useConfirm } from '@/components/ui';
import { cn } from '@/lib/cn';
import { addDays, daysBetween, formatDateFr, NBSP, slotLabel, SLOT_ORDER, todayIso } from '@/lib/format';
import { slotEmoji } from '@/lib/visual';
import type { PersonLite } from './meta';

/** « mer. 30 déc. », « mer. 30 – jeu. 31 déc. ». */
export function absenceRange(a: Pick<AbsenceDto, 'startDate' | 'endDate'>): string {
  if (a.startDate === a.endDate) return `${formatDateFr(a.startDate, 'dayShort')}${NBSP}${formatDateFr(a.startDate, 'short').split(NBSP)[1] ?? ''}`.trim();
  return `${formatDateFr(a.startDate, 'dayShort')} – ${formatDateFr(a.endDate, 'dayShort')}${NBSP}${formatDateFr(a.endDate, 'short').split(NBSP)[1] ?? ''}`.trim();
}

/** « toute la journée », « midi », « midi et soir ». */
export function absenceSlots(slots: MealSlot[], householdSlots: MealSlot[]): string {
  const relevant = householdSlots.length ? householdSlots : SLOT_ORDER;
  if (relevant.every((s) => slots.includes(s))) return 'tous les repas';
  const names = SLOT_ORDER.filter((s) => slots.includes(s)).map((s) => slotLabel(s).toLowerCase());
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}` : (names[0] ?? '');
}

export interface AbsencesDialogProps {
  open: boolean;
  onClose: () => void;
  weekStart: IsoDate;
  absences: AbsenceDto[];
  persons: PersonLite[];
  slots: MealSlot[];
}

/** Absences : qui ne mange pas à la maison (personnes, période, créneaux, note) + liste de la semaine. */
export function AbsencesDialog(props: AbsencesDialogProps) {
  return (
    <Dialog open={props.open} onClose={props.onClose} title="Absences" description="Qui ne mange pas à la maison ? Les portions, les coûts et la liste de courses s’ajustent tout seuls." emoji="🧳" size="md">
      {props.open && <AbsencesBody {...props} />}
    </Dialog>
  );
}

function AbsencesBody({ onClose, weekStart, absences, persons, slots }: AbsencesDialogProps) {
  const today = todayIso();
  const sunday = addDays(weekStart, 6);
  const firstDay = today > weekStart && today <= sunday ? today : weekStart;
  const [selected, setSelected] = useState<Uuid[]>([]);
  const [start, setStart] = useState<IsoDate>(firstDay);
  const [end, setEnd] = useState<IsoDate>(firstDay);
  const householdSlots = slots.length ? slots : (['lunch', 'dinner'] as MealSlot[]);
  const [chosenSlots, setChosenSlots] = useState<MealSlot[]>(householdSlots);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const create = useCreateAbsence();
  const remove = useDeleteAbsence();
  const confirm = useConfirm();
  const active = persons.filter((p) => p.isActive);

  const presets: { label: string; start: IsoDate; end: IsoDate }[] = [];
  if (today >= weekStart && today <= sunday) presets.push({ label: 'Aujourd’hui', start: today, end: today });
  if (addDays(today, 1) >= weekStart && addDays(today, 1) <= sunday) presets.push({ label: 'Demain', start: addDays(today, 1), end: addDays(today, 1) });
  if (addDays(weekStart, 6) >= today) presets.push({ label: 'Ce week-end', start: addDays(weekStart, 5) < today ? today : addDays(weekStart, 5), end: sunday });
  presets.push({ label: 'Toute la semaine', start: firstDay, end: sunday });

  const togglePerson = (id: Uuid) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const toggleSlot = (s: MealSlot) => setChosenSlots((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!selected.length) return setError('Choisissez au moins une personne.');
    if (!start || !end) return setError('Indiquez les dates.');
    if (end < start) return setError('La date de fin doit suivre la date de début.');
    if (daysBetween(start, end) > 366) return setError('Une absence dure un an au plus.');
    if (!chosenSlots.length) return setError('Choisissez au moins un repas.');
    setError(null);
    const allSlots = householdSlots.every((s) => chosenSlots.includes(s));
    create.mutate(
      { personIds: selected, startDate: start, endDate: end, slots: allSlots ? undefined : SLOT_ORDER.filter((s) => chosenSlots.includes(s)), note: note.trim() || null },
      {
        onSuccess: () => {
          const names = active.filter((p) => selected.includes(p.id)).map((p) => p.name);
          toast.success(`Absence enregistrée pour ${names.join(', ')}${NBSP}: portions ajustées.`);
          setSelected([]);
          setNote('');
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const del = async (a: AbsenceDto) => {
    const ok = await confirm({ title: 'Supprimer cette absence ?', description: `${a.personName ?? 'Cette personne'} sera de nouveau comptée aux repas du ${absenceRange(a)}.`, confirmLabel: 'Supprimer' });
    if (!ok) return;
    remove.mutate(a.id, { onSuccess: () => toast.success('Absence supprimée.'), onError: (err) => toast.error(errorMessage(err)) });
  };

  if (!active.length) {
    return (
      <EmptyState
        size="sm"
        emoji="👨‍👩‍👧"
        title="Aucune personne dans le foyer"
        description="Ajoutez les membres du foyer pour gérer leurs absences."
        action={
          <LinkButton to="/foyer" onClick={onClose}>
            Gérer le foyer
          </LinkButton>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {absences.length > 0 && (
        <section aria-label="Absences de la semaine">
          <h3 className="mb-2 text-sm font-bold text-ink">Cette semaine</h3>
          <ul className="flex flex-col gap-2">
            {absences.map((a) => {
              const p = persons.find((x) => x.id === a.personId);
              return (
                <li key={a.id} className="flex items-center gap-3 rounded-2xl border border-line/70 bg-surface-2/50 py-2 pr-2 pl-3">
                  {p ? <PersonAvatar person={p} size="md" /> : <span className="size-10 rounded-full bg-surface-3" />}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-semibold text-ink">{a.personName ?? p?.name ?? 'Personne'}</div>
                    <div className="truncate text-[13px] text-ink-soft">
                      {absenceRange(a)} · {absenceSlots(a.slots, householdSlots)}
                      {a.note ? ` · ${a.note}` : ''}
                    </div>
                  </div>
                  <IconButton aria-label={`Supprimer l’absence de ${a.personName ?? p?.name ?? 'cette personne'}`} icon={<Trash2 />} variant="danger" onClick={() => void del(a)} />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <form onSubmit={submit} className="flex flex-col gap-5">
        <h3 className="-mb-2 text-sm font-bold text-ink">{absences.length ? 'Ajouter une absence' : 'Nouvelle absence'}</h3>
        <div role="group" aria-label="Personnes absentes" className="flex flex-wrap gap-3">
          {active.map((p) => {
            const on = selected.includes(p.id);
            return (
              <button key={p.id} type="button" aria-pressed={on} onClick={() => togglePerson(p.id)} className="group flex w-[68px] flex-col items-center gap-1.5 rounded-2xl p-1 focus-visible:outline-2 focus-visible:outline-ring">
                <span className={cn('relative rounded-full p-0.5 ring-2 transition-[box-shadow,transform] duration-150 group-active:scale-95', on ? 'ring-tomato' : 'ring-transparent')}>
                  <PersonAvatar person={p} size="lg" dimmed={!on && selected.length > 0} />
                  {on && (
                    <span className="absolute -right-0.5 -bottom-0.5 inline-flex size-6 items-center justify-center rounded-full bg-tomato-strong text-white ring-2 ring-surface">
                      <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
                    </span>
                  )}
                </span>
                <span className={cn('max-w-full truncate text-[13px] font-semibold', on ? 'text-tomato-ink' : 'text-ink')}>{p.name}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Périodes rapides">
            {presets.map((pr) => (
              <Chip
                key={pr.label}
                size="sm"
                tone="blueberry"
                selected={start === pr.start && end === pr.end}
                onClick={() => {
                  setStart(pr.start);
                  setEnd(pr.end);
                }}
              >
                {pr.label}
              </Chip>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Du">
              <Input
                type="date"
                value={start}
                onChange={(e) => {
                  const v = e.target.value;
                  setStart(v);
                  if (v && end < v) setEnd(v);
                }}
                required
              />
            </Field>
            <Field label="Au">
              <Input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required />
            </Field>
          </div>
        </div>

        <Field label="Repas concernés">
          <div className="flex flex-wrap gap-2">
            {householdSlots.map((s) => (
              <Chip key={s} size="sm" icon={slotEmoji(s)} selected={chosenSlots.includes(s)} onClick={() => toggleSlot(s)} tone="aubergine">
                {slotLabel(s)}
              </Chip>
            ))}
          </div>
        </Field>

        <Field label="Note" optional>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Ex. chez mamie, voyage scolaire…" />
        </Field>

        {error && (
          <p className="text-sm font-semibold text-danger-ink" role="alert">
            {error}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={onClose}>
            Fermer
          </Button>
          <Button type="submit" leftIcon={<Plus />} loading={create.isPending} disabled={!selected.length}>
            Ajouter l’absence
          </Button>
        </div>
      </form>
    </div>
  );
}

/** Puces des absences de la semaine (avec suppression). */
export function AbsenceChips({ absences, persons, slots, onOpen }: { absences: AbsenceDto[]; persons: PersonLite[]; slots: MealSlot[]; onOpen: () => void }) {
  const remove = useDeleteAbsence();
  const confirm = useConfirm();
  if (!absences.length) return null;
  const del = async (a: AbsenceDto) => {
    const ok = await confirm({ title: 'Supprimer cette absence ?', description: `${a.personName ?? 'Cette personne'} sera de nouveau comptée aux repas du ${absenceRange(a)}.`, confirmLabel: 'Supprimer' });
    if (ok) remove.mutate(a.id, { onSuccess: () => toast.success('Absence supprimée.'), onError: (err) => toast.error(errorMessage(err)) });
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Absences de la semaine">
      <span className="text-[13px] font-semibold text-ink-soft">Absences{NBSP}:</span>
      {absences.map((a) => {
        const p = persons.find((x) => x.id === a.personId);
        return (
          <span key={a.id} className="inline-flex h-10 max-w-full items-center gap-2 rounded-full border border-line-strong bg-surface pr-1 pl-1 text-[13px] font-semibold text-ink shadow-soft">
            {p && <PersonAvatar person={p} size="sm" />}
            <button type="button" onClick={onOpen} className="min-w-0 truncate text-left">
              {a.personName ?? p?.name} · {absenceRange(a)}
              <span className="font-normal text-ink-soft"> · {absenceSlots(a.slots, slots)}</span>
            </button>
            <IconButton aria-label={`Supprimer l’absence de ${a.personName ?? p?.name ?? 'cette personne'}`} icon={<Trash2 />} size="sm" variant="ghost" onClick={() => void del(a)} />
          </span>
        );
      })}
    </div>
  );
}
