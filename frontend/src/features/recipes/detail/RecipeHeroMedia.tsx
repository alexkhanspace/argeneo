import { useRef, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Camera, ImagePlus, Sparkles, Trash2 } from 'lucide-react';
import type { RecipeDetail } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useDeleteRecipeImage, useGenerateRecipeImage, useUploadRecipeImage } from '@/api/queries/recipes';
import { RecipeVisual } from '@/components/recipes/RecipeImage';
import { Button, DropdownMenu, useConfirm, type DropdownItem } from '@/components/ui';
import { cn } from '@/lib/cn';

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];

export interface RecipeHeroMediaProps {
  recipe: RecipeDetail;
  aiReady: boolean;
  /** Boutons superposés en haut (retour, favori…). */
  overlay?: ReactNode;
  className?: string;
  imageClassName?: string;
}

/** Grande photo de la fiche, avec ses actions : générer (Gemini), importer, supprimer. */
export function RecipeHeroMedia({ recipe, aiReady, overlay, className, imageClassName }: RecipeHeroMediaProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const generate = useGenerateRecipeImage();
  const upload = useUploadRecipeImage();
  const remove = useDeleteRecipeImage();
  const busy = generate.isPending || upload.isPending || remove.isPending;

  const onGenerate = async () => {
    if (recipe.imageUrl) {
      const ok = await confirm({
        title: 'Remplacer la photo ?',
        description: 'Gemini va créer une nouvelle photo du plat. La photo actuelle sera supprimée.',
        confirmLabel: 'Générer une photo',
        tone: 'primary',
        emoji: '✨',
      });
      if (!ok) return;
    }
    generate.mutate(recipe.id, {
      onSuccess: () => toast.success('Nouvelle photo prête'),
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (/heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)) {
      toast.error('Les photos HEIC ne sont pas acceptées\u00A0: choisissez «\u00A0Plus compatible\u00A0» dans les réglages de l’appareil photo, ou envoyez un JPEG.');
      return;
    }
    if (file.type && !ACCEPTED.includes(file.type)) {
      toast.error('Format non pris en charge\u00A0: JPEG, PNG ou WebP uniquement.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error('Photo trop lourde\u00A0: 8\u00A0Mo au maximum.');
      return;
    }
    upload.mutate(
      { id: recipe.id, file },
      {
        onSuccess: () => toast.success('Photo enregistrée'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const onRemove = async () => {
    const ok = await confirm({ title: 'Supprimer la photo ?', description: 'Le visuel illustré de la recette la remplacera.', confirmLabel: 'Supprimer', emoji: '🗑️' });
    if (!ok) return;
    remove.mutate(recipe.id, {
      onSuccess: () => toast.success('Photo supprimée'),
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const items: DropdownItem[] = [
    { label: recipe.imageUrl ? 'Nouvelle photo avec l’IA' : 'Générer une photo avec l’IA', icon: <Sparkles />, onSelect: () => void onGenerate(), disabled: !aiReady, hint: aiReady ? undefined : 'IA requise' },
    { label: 'Importer une photo', icon: <ImagePlus />, onSelect: () => fileRef.current?.click() },
  ];
  if (recipe.imageUrl) items.push('separator', { label: 'Supprimer la photo', icon: <Trash2 />, tone: 'danger', onSelect: () => void onRemove() });

  const status = generate.isPending ? 'Gemini dresse l’assiette…' : upload.isPending ? 'Envoi de la photo…' : remove.isPending ? 'Suppression…' : null;

  return (
    <div className={cn('relative overflow-hidden', className)}>
      <RecipeVisual recipe={recipe} eager alt={recipe.imageUrl ? `Photo\u00A0: ${recipe.title}` : ''} className={cn('size-full', imageClassName)} />
      <span className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/25 to-transparent" aria-hidden="true" />
      {status && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/35 text-white backdrop-blur-[2px]" role="status" aria-live="polite">
          <span className="relative flex size-14 items-center justify-center">
            <span className="absolute inset-0 animate-ping rounded-full bg-white/30" />
            <Sparkles className="relative size-7" aria-hidden="true" />
          </span>
          <span className="text-[15px] font-semibold drop-shadow">{status}</span>
        </div>
      )}
      {overlay}
      <div className="absolute right-3 bottom-3 z-[2] sm:right-4 sm:bottom-4">
        <DropdownMenu
          label="Photo de la recette"
          align="end"
          items={items}
          trigger={
            <Button size="sm" variant="outline" className="border-transparent bg-surface/90 shadow-soft backdrop-blur hover:bg-surface" leftIcon={<Camera />} disabled={busy}>
              {recipe.imageUrl ? 'Photo' : 'Ajouter une photo'}
            </Button>
          }
        />
      </div>
      {!recipe.imageUrl && !status && aiReady && (
        <button
          type="button"
          onClick={() => void onGenerate()}
          className="absolute bottom-3 left-3 z-[2] inline-flex h-9 items-center gap-1.5 rounded-full bg-aubergine-strong/95 px-3.5 text-sm font-semibold text-white shadow-soft backdrop-blur transition-transform active:scale-95 sm:bottom-4 sm:left-4"
        >
          <Sparkles className="size-4" aria-hidden="true" />
          Photo IA
        </button>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          onFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </div>
  );
}
