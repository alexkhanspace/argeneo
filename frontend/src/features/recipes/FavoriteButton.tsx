import { Heart } from 'lucide-react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { errorMessage } from '@/api/client';
import { usePatchRecipe } from '@/api/queries/recipes';
import { cn } from '@/lib/cn';
import { quoted } from './format';

export interface FavoriteButtonProps {
  recipeId: string;
  title: string;
  isFavorite: boolean;
  /** surface = pastille sur photo ; outline = bouton de barre d'actions. */
  variant?: 'surface' | 'outline';
  size?: 'sm' | 'md';
  className?: string;
}

/** Cœur « favori » (mise à jour immédiate, annulée si le serveur refuse). */
export function FavoriteButton({ recipeId, title, isFavorite, variant = 'surface', size = 'md', className }: FavoriteButtonProps) {
  const patch = usePatchRecipe();
  const toggle = () => {
    const next = !isFavorite;
    patch.mutate({ id: recipeId, patch: { isFavorite: next } }, { onError: (err) => toast.error(errorMessage(err)) });
  };
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle();
      }}
      aria-pressed={isFavorite}
      aria-label={isFavorite ? `Retirer ${quoted(title)} des favoris` : `Ajouter ${quoted(title)} aux favoris`}
      title={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-full transition-[background-color,transform,color] duration-150 active:scale-90 after:absolute after:-inset-1 after:content-['']",
        size === 'sm' ? 'size-9' : 'size-11',
        variant === 'surface' ? 'bg-surface/90 shadow-soft backdrop-blur hover:bg-surface' : 'border border-line-strong bg-surface hover:bg-surface-2',
        isFavorite ? 'text-tomato-strong' : 'text-ink-soft hover:text-tomato-ink',
        className,
      )}
    >
      <motion.span key={String(isFavorite)} initial={isFavorite ? { scale: 0.6 } : false} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 520, damping: 14 }} className="inline-flex">
        <Heart className={size === 'sm' ? 'size-[18px]' : 'size-5'} fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={2.2} aria-hidden="true" />
      </motion.span>
    </button>
  );
}
