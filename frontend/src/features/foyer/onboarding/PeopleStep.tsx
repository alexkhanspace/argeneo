import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import type { ActivityLevel, PersonDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useCreatePerson, useDeletePerson, useUpdatePerson } from '@/api/queries/household';
import { useReference } from '@/api/queries/reference';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Button, Card, Dialog, Field, Input, NumberStepper, Select } from '@/components/ui';
import { plural } from '@/lib/format';
import { AvatarPicker } from '../AvatarPicker';
import { FieldGroup } from '../FieldGroup';
import { LIMITS } from '../constants';
import { ageFromYearText, ageLabel, diffInput, draftToInput, emptyDraft, validateDraft, type DraftErrors, type PersonDraft } from '../personDraft';
import { SexPicker } from '../SexPicker';
import { StepFooter, StepHeader } from './WizardShell';

const MAX_PEOPLE = 12;
const FORM_ID = 'onboarding-people';

export interface PeopleStepProps {
  step: number;
  total: number;
  drafts: PersonDraft[];
  onDraftsChange: (drafts: PersonDraft[]) => void;
  /** Personnes déjà enregistrées (pour mettre à jour / supprimer plutôt que recréer). */
  saved: PersonDto[];
  onNext: () => void;
}

/** Étape « Combien êtes-vous à la maison ? » : nombre puis carte rapide par personne. */
export function PeopleStep({ step, total, drafts, onDraftsChange, saved, onNext }: PeopleStepProps) {
  const ref = useReference();
  const create = useCreatePerson();
  const update = useUpdatePerson();
  const remove = useDeletePerson();
  const [errors, setErrors] = useState<Record<number, DraftErrors>>({});
  const [avatarFor, setAvatarFor] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const setCount = (n: number) => {
    if (n > drafts.length) {
      const extra = Array.from({ length: n - drafts.length }, (_, i) => emptyDraft(drafts.length + i));
      onDraftsChange([...drafts, ...extra]);
    } else {
      onDraftsChange(drafts.slice(0, n));
    }
  };

  const patchDraft = (index: number, patch: Partial<PersonDraft>) => {
    onDraftsChange(drafts.map((d, i) => (i === index ? { ...d, ...patch } : d)));
    setErrors((e) => {
      if (!e[index]) return e;
      const next = { ...e[index] };
      for (const k of Object.keys(patch)) delete next[k as keyof DraftErrors];
      return { ...e, [index]: next };
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<number, DraftErrors> = {};
    drafts.forEach((d, i) => {
      const v = validateDraft(d);
      if (Object.keys(v).length) errs[i] = v;
    });
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error('Complétez les prénoms et vérifiez les années de naissance.');
      return;
    }
    setSaving(true);
    try {
      const next: PersonDraft[] = [];
      for (const d of drafts) {
        const input = draftToInput(d);
        const existing = d.id ? saved.find((p) => p.id === d.id) : undefined;
        if (existing) {
          const patch = diffInput(existing, input);
          if (Object.keys(patch).length) await update.mutateAsync({ id: existing.id, patch });
          next.push(d);
        } else {
          const created = await create.mutateAsync(input);
          next.push({ ...d, id: created.id });
        }
        // Enregistre au fil de l'eau : en cas d'erreur, les personnes créées ne le seront pas deux fois.
        onDraftsChange([...next, ...drafts.slice(next.length)]);
      }
      const keep = new Set(next.map((d) => d.id));
      for (const p of saved) if (!keep.has(p.id)) await remove.mutateAsync(p.id);
      onNext();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const activityOptions = (ref.data?.activityLevels ?? []).map((a) => ({ value: a.code, label: `${a.emoji}  ${a.label}` }));
  const editing = avatarFor !== null ? drafts[avatarFor] : null;

  return (
    <>
      <StepHeader
        step={step}
        total={total}
        emoji="🍽️"
        title="Combien êtes-vous à la maison ?"
        description="Chaque personne compte pour les portions et le budget. Vous pourrez en ajouter, en retirer ou les mettre en pause à tout moment."
      />
      <form id={FORM_ID} onSubmit={(e) => void submit(e)} noValidate>
        <Card variant="soft" className="mb-6 flex flex-col items-center gap-3 py-6 sm:flex-row sm:justify-between sm:px-7">
          <div className="text-center sm:text-left">
            <p className="font-display text-xl font-semibold text-ink">À table, nous sommes…</p>
            <p className="text-[13px] text-ink-soft">Adultes et enfants, invités réguliers compris.</p>
          </div>
          <div className="flex justify-center">
          <NumberStepper
            aria-label="Nombre de personnes du foyer"
            value={drafts.length}
            onChange={setCount}
            min={1}
            max={MAX_PEOPLE}
            size="lg"
            suffix={(n) => plural(n, 'personne')}
          />
          </div>
        </Card>

        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <AnimatePresence initial={false}>
            {drafts.map((d, i) => {
              const err = errors[i] ?? {};
              const age = ageFromYearText(d.birthYear);
              const activity = ref.data?.activityLevels.find((a) => a.code === d.activityLevel);
              return (
                <motion.li
                  key={d.id ?? `new-${i}`}
                  layout
                  initial={{ opacity: 0, y: 12, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                >
                  <Card className="@container flex h-full flex-col gap-4">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setAvatarFor(i)}
                        className="group relative shrink-0 rounded-full"
                        aria-label={`Changer l’avatar de ${d.name.trim() || `la personne ${i + 1}`}`}
                      >
                        <PersonAvatar person={{ name: d.name.trim() || `Personne ${i + 1}`, avatar: d.avatar, color: d.color }} size="lg" className="transition-transform group-active:scale-95" />
                        <span className="absolute -right-0.5 -bottom-0.5 inline-flex size-6 items-center justify-center rounded-full bg-surface text-ink-soft shadow-soft ring-1 ring-line">
                          <Pencil className="size-3" aria-hidden="true" />
                        </span>
                      </button>
                      <Field label={`Prénom${drafts.length > 1 ? ` (personne ${i + 1})` : ''}`} error={err.name} className="flex-1">
                        <Input
                          value={d.name}
                          onChange={(e) => patchDraft(i, { name: e.target.value })}
                          maxLength={LIMITS.nameMax}
                          placeholder={i === 0 ? 'Camille' : ['Léo', 'Inès', 'Hugo', 'Jade', 'Louis', 'Rose'][(i - 1) % 6]}
                          autoCapitalize="words"
                          autoComplete="off"
                        />
                      </Field>
                    </div>
                    <div className="grid grid-cols-1 gap-4 @md:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
                      <Field label="Année de naissance" optional error={err.birthYear} hint={age !== null ? ageLabel(age) : undefined}>
                        <Input
                          inputMode="numeric"
                          value={d.birthYear}
                          onChange={(e) => patchDraft(i, { birthYear: e.target.value.replace(/[^\d]/g, '').slice(0, 4) })}
                          placeholder="1988"
                          autoComplete="off"
                        />
                      </Field>
                      <FieldGroup label="Sexe" optional>
                        <SexPicker size="sm" value={d.sex} onChange={(sex) => patchDraft(i, { sex })} className="min-h-12 items-center" />
                      </FieldGroup>
                    </div>
                    <Field label="Activité" hint={activity?.description}>
                      <Select
                        value={d.activityLevel}
                        onChange={(e) => patchDraft(i, { activityLevel: e.target.value as ActivityLevel })}
                        options={activityOptions.length ? activityOptions : [{ value: d.activityLevel, label: 'Chargement…' }]}
                      />
                    </Field>
                  </Card>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      </form>

      <Dialog
        open={editing !== null}
        onClose={() => setAvatarFor(null)}
        size="md"
        title={editing ? `Avatar de ${editing.name.trim() || `la personne ${(avatarFor ?? 0) + 1}`}` : 'Avatar'}
        footer={<Button onClick={() => setAvatarFor(null)}>Valider</Button>}
      >
        {editing && avatarFor !== null && (
          <AvatarPicker name={editing.name || `Personne ${avatarFor + 1}`} avatar={editing.avatar} color={editing.color} onChange={(look) => patchDraft(avatarFor, look)} />
        )}
      </Dialog>

      <StepFooter formId={FORM_ID} loading={saving} nextLabel="Continuer" />
    </>
  );
}
