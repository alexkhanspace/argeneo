import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import type { MemoryCategory, MemoryFactDto, MemoryFactSource, PersonDto, Uuid } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useCreateFact, useUpdateFact } from '@/api/queries/memory';
import { Button, Dialog, Field, Switch, Textarea } from '@/components/ui';
import { CategoryChooser, PersonChooser } from './Choosers';
import { CATEGORY_BY_VALUE, FACT_TEXT_MAX, FACT_TEXT_MIN } from './meta';

/** Valeurs de départ de l'éditeur (fait existant, proposition à ajuster, personne présélectionnée). */
export interface FactDraft {
  text?: string;
  personId?: Uuid | null;
  category?: MemoryCategory | null;
  source?: MemoryFactSource;
  active?: boolean;
}

export interface FactEditorDialogProps {
  open: boolean;
  onClose: () => void;
  persons: PersonDto[];
  /** Fait modifié (sinon création). */
  fact?: MemoryFactDto | null;
  /** Valeurs initiales d'une création (personne de la carte, proposition à ajuster…). */
  draft?: FactDraft | null;
  /** Appelé après l'enregistrement réussi (ex. retirer la proposition acceptée). */
  onSaved?: (fact: MemoryFactDto) => void;
}

/** Espaces normalisés, comme le serveur (longueur réellement comptée). */
function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Création ou modification d'un fait : texte, personne concernée, catégorie, transmission à l'assistant. */
export function FactEditorDialog({ open, onClose, persons, fact, draft, onSaved }: FactEditorDialogProps) {
  const create = useCreateFact();
  const update = useUpdateFact();
  const editing = !!fact;

  const [text, setText] = useState('');
  const [personId, setPersonId] = useState<Uuid | null>(null);
  const [category, setCategory] = useState<MemoryCategory | null>(null);
  const [active, setActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  // Chaque ouverture repart des valeurs du fait (ou du brouillon).
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setText(fact?.text ?? draft?.text ?? '');
      setPersonId(fact ? fact.personId : (draft?.personId ?? null));
      setCategory(fact ? fact.category : (draft?.category ?? null));
      setActive(fact ? fact.active : (draft?.active ?? true));
      setError(null);
      setTouched(false);
    }
  }

  const cleaned = clean(text);
  const tooShort = cleaned.length < FACT_TEXT_MIN;
  const tooLong = cleaned.length > FACT_TEXT_MAX;
  const localError = touched && tooShort ? `Écrivez au moins ${FACT_TEXT_MIN}\u00A0caractères.` : tooLong ? `${FACT_TEXT_MAX}\u00A0caractères au maximum.` : null;
  const busy = create.isPending || update.isPending;
  const example = CATEGORY_BY_VALUE[category ?? 'preference'].example;

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (tooShort || tooLong || busy) return;
    setError(null);
    try {
      let saved: MemoryFactDto;
      if (fact) {
        const patch: { text?: string; personId?: Uuid | null; category?: MemoryCategory; active?: boolean } = {};
        if (cleaned !== fact.text) patch.text = cleaned;
        if (personId !== fact.personId) patch.personId = personId;
        if (category && category !== fact.category) patch.category = category;
        if (active !== fact.active) patch.active = active;
        saved = Object.keys(patch).length ? await update.mutateAsync({ id: fact.id, patch }) : fact;
        toast.success('Fait mis à jour');
      } else {
        saved = await create.mutateAsync({
          text: cleaned,
          personId,
          ...(category ? { category } : {}),
          active,
          source: draft?.source ?? 'user',
        });
        toast.success(active ? 'C’est noté\u00A0: Kourses s’en souviendra.' : 'Fait enregistré (mis en pause).');
      }
      onSaved?.(saved);
      onClose();
    } catch (err) {
      // Doublon ou texte refusé : message affiché sous le champ, la saisie est conservée.
      if (err instanceof ApiError && (err.status === 409 || err.status === 400)) setError(err.message);
      else toast.error(errorMessage(err));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!busy}
      title={editing ? 'Modifier le fait' : 'Retenir un fait'}
      description={editing ? undefined : 'Une phrase simple et durable\u00A0: Kourses la transmet à l’assistant pour personnaliser les menus.'}
      emoji={editing ? '✏️' : '🧠'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Annuler
          </Button>
          <Button type="submit" form="fact-editor" loading={busy} disabled={touched && (tooShort || tooLong)}>
            {editing ? 'Enregistrer' : 'Retenir'}
          </Button>
        </>
      }
    >
      <form id="fact-editor" onSubmit={(e) => void submit(e)} className="flex flex-col gap-6" noValidate>
        <Field
          label="Le fait"
          required
          error={error ?? localError ?? undefined}
          hint={`Par exemple\u00A0: «\u00A0${example}\u00A0»`}
          labelAside={cleaned.length > FACT_TEXT_MAX * 0.7 ? <span className="tabular">{`${cleaned.length} / ${FACT_TEXT_MAX}`}</span> : undefined}
        >
          <Textarea
            data-autofocus
            value={text}
            rows={3}
            maxLength={FACT_TEXT_MAX + 40}
            placeholder="Léa ne mange pas de champignons"
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            onBlur={() => cleaned.length > 0 && setTouched(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            enterKeyHint="done"
          />
        </Field>

        <fieldset className="min-w-0">
          <legend className="mb-2.5 text-sm font-semibold text-ink">Qui est concerné&nbsp;?</legend>
          <PersonChooser persons={persons} value={personId} onChange={setPersonId} disabled={busy} size="sm" />
        </fieldset>

        <fieldset className="min-w-0">
          <legend className="mb-2.5 text-sm font-semibold text-ink">Catégorie</legend>
          <CategoryChooser value={category} onChange={setCategory} allowAuto={!editing} disabled={busy} size="sm" />
          {!editing && category === null && <p className="mt-2 text-[13px] text-ink-soft">Kourses la devine d’après le texte (allergie → santé, «&nbsp;le mardi&nbsp;» → habitude…).</p>}
        </fieldset>

        <Switch
          checked={active}
          onChange={setActive}
          disabled={busy}
          label="Transmettre à l’assistant"
          description={active ? 'Pris en compte dès la prochaine génération de menu.' : 'Conservé ici, mais ignoré par l’assistant.'}
        />
      </form>
    </Dialog>
  );
}
