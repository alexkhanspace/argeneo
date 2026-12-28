import { useCallback } from 'react';
import { toast } from 'sonner';
import type { PantryItemDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useDeletePantryItem, useUpdatePantryItem } from '@/api/queries/pantry';
import { useConfirm } from '@/components/ui';

/** Actions rapides sur un article : utilisé / jeté (avec « Annuler » dans la notification), suppression confirmée. */
export function usePantryActions() {
  const update = useUpdatePantryItem();
  const del = useDeletePantryItem();
  const confirm = useConfirm();

  const setStatus = useCallback(
    (item: PantryItemDto, status: 'used' | 'thrown') => {
      update.mutate(
        { id: item.id, patch: { status } },
        {
          onSuccess: () => {
            const text = status === 'used' ? `${item.label} : utilisé, bien joué\u00A0!` : `${item.label} : jeté.`;
            toast.success(text, {
              action: {
                label: 'Annuler',
                onClick: () =>
                  update.mutate(
                    { id: item.id, patch: { status: 'available' } },
                    {
                      onSuccess: () => toast.success(`${item.label} est de retour au placard.`),
                      onError: (err) => toast.error(errorMessage(err)),
                    },
                  ),
              },
            });
          },
          onError: (err) => toast.error(errorMessage(err)),
        },
      );
    },
    [update],
  );

  const remove = useCallback(
    async (item: PantryItemDto): Promise<boolean> => {
      const ok = await confirm({
        title: `Supprimer « ${item.label} » ?`,
        description: 'À utiliser pour une erreur de saisie : l’article disparaît sans compter comme utilisé ni jeté.',
        confirmLabel: 'Supprimer',
        emoji: '🗑️',
      });
      if (!ok) return false;
      try {
        await del.mutateAsync(item.id);
        toast.success(`${item.label} supprimé.`);
        return true;
      } catch (err) {
        toast.error(errorMessage(err));
        return false;
      }
    },
    [confirm, del],
  );

  return {
    markUsed: (item: PantryItemDto) => setStatus(item, 'used'),
    markThrown: (item: PantryItemDto) => setStatus(item, 'thrown'),
    remove,
    pendingId: update.isPending ? update.variables?.id : undefined,
  };
}
