import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { PersonDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useCreatePerson, useDeletePerson, useUpdatePerson } from '@/api/queries/household';
import { Button, Dialog, useConfirm } from '@/components/ui';
import { PersonForm } from './PersonForm';
import { diffInput, draftFromPerson, draftToInput, emptyDraft, validateDraft, type DraftErrors, type PersonDraft } from './personDraft';

export interface PersonEditorDialogProps {
  open: boolean;
  onClose: () => void;
  /** Personne à modifier ; absente = création. */
  person?: PersonDto | null;
  /** Rang de la nouvelle personne (couleur et emoji par défaut). */
  newIndex?: number;
}

/** Fenêtre d'ajout / modification d'une personne du foyer (avec suppression définitive). */
export function PersonEditorDialog({ open, onClose, person, newIndex = 0 }: PersonEditorDialogProps) {
  const initial = useMemo(() => (person ? draftFromPerson(person) : emptyDraft(newIndex)), [person, newIndex]);
  const [draft, setDraft] = useState<PersonDraft>(initial);
  const [errors, setErrors] = useState<DraftErrors>({});
  const create = useCreatePerson();
  const update = useUpdatePerson();
  const remove = useDeletePerson();
  const confirm = useConfirm();

  // Réinitialise le formulaire à l'ouverture (ou si l'on passe à une autre personne), mais pas
  // quand la liste est simplement rafraîchie en arrière-plan pendant l'édition.
  const sessionKey = open ? (person?.id ?? 'new') : null;
  useEffect(() => {
    if (sessionKey !== null) {
      setDraft(initial);
      setErrors({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const saving = create.isPending || update.isPending;

  const onChange = (patch: Partial<PersonDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k as keyof DraftErrors];
      return next;
    });
  };

  const requestClose = async () => {
    if (saving) return;
    if (dirty && !(await confirm({ title: 'Abandonner les modifications ?', description: 'Les changements apportés à ce profil ne seront pas enregistrés.', confirmLabel: 'Abandonner', cancelLabel: 'Continuer l’édition', emoji: '📝' }))) return;
    onClose();
  };

  const save = async () => {
    const errs = validateDraft(draft);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error('Vérifiez les champs signalés.');
      return;
    }
    const input = draftToInput(draft);
    try {
      if (person) {
        const patch = diffInput(person, input);
        if (Object.keys(patch).length) await update.mutateAsync({ id: person.id, patch });
        toast.success(`Profil de ${input.name} enregistré`);
      } else {
        await create.mutateAsync(input);
        toast.success(`${input.name} rejoint le foyer 🎉`);
      }
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const destroy = async () => {
    if (!person) return;
    const ok = await confirm({
      title: `Supprimer ${person.name} ?`,
      description:
        'Suppression définitive : ses absences et ce que l’app a retenu à son sujet disparaissent (ses avis sur les repas sont conservés sans nom). Pour la retirer temporairement des menus, désactivez-la plutôt.',
      confirmLabel: 'Supprimer définitivement',
      emoji: '🗑️',
    });
    if (!ok) return;
    try {
      await remove.mutateAsync(person.id);
      toast.success(`Profil de ${person.name} supprimé`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => void requestClose()}
      size="lg"
      title={person ? `Modifier ${person.name}` : 'Nouvelle personne'}
      description={person ? undefined : 'Seul le prénom est obligatoire : le reste affine les portions et les menus.'}
      footer={
        <>
          {person && (
            <Button variant="ghost" className="text-danger-ink hover:bg-danger-soft sm:mr-auto" leftIcon={<Trash2 />} onClick={() => void destroy()} loading={remove.isPending} disabled={saving}>
              Supprimer
            </Button>
          )}
          <Button variant="outline" onClick={() => void requestClose()} disabled={saving}>
            Annuler
          </Button>
          <Button onClick={() => void save()} loading={saving}>
            {person ? 'Enregistrer' : 'Ajouter au foyer'}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        noValidate
      >
        <PersonForm draft={draft} onChange={onChange} errors={errors} saved={person ?? undefined} />
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}
