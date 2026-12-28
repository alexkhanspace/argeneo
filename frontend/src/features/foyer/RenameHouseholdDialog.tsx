import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { errorMessage } from '@/api/client';
import { useUpdateHousehold } from '@/api/queries/household';
import { Button, Dialog, Field, Input } from '@/components/ui';
import { LIMITS } from './constants';

export function RenameHouseholdDialog({ open, onClose, name }: { open: boolean; onClose: () => void; name: string }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const update = useUpdateHousehold();

  useEffect(() => {
    if (open) {
      setValue(name);
      setError(null);
    }
  }, [open, name]);

  const save = async () => {
    const trimmed = value.trim();
    if (!trimmed) {
      setError('Le nom du foyer est obligatoire.');
      return;
    }
    if (trimmed === name) {
      onClose();
      return;
    }
    try {
      await update.mutateAsync({ name: trimmed });
      toast.success('Nom du foyer modifié');
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      emoji="🏡"
      title="Renommer le foyer"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={update.isPending}>
            Annuler
          </Button>
          <Button onClick={() => void save()} loading={update.isPending}>
            Enregistrer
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
        <Field label="Nom du foyer" error={error ?? undefined}>
          <Input
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            maxLength={LIMITS.householdNameMax}
            data-autofocus
            autoComplete="off"
          />
        </Field>
      </form>
    </Dialog>
  );
}
