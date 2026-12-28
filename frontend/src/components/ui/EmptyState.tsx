import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { Blob } from './Blob';

export interface EmptyStateProps {
  /** Grand emoji illustratif (défaut 🧺). */
  emoji?: string;
  /** Petits emojis « stickers » flottant autour (2 max conseillés). */
  stickers?: [string, string?];
  title: ReactNode;
  description?: ReactNode;
  /** Action principale (Button/LinkButton). */
  action?: ReactNode;
  secondaryAction?: ReactNode;
  tone?: 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const BLOB_COLOR = {
  tomato: 'var(--color-tomato-soft)',
  basil: 'var(--color-basil-soft)',
  saffron: 'var(--color-saffron-soft)',
  blueberry: 'var(--color-blueberry-soft)',
  aubergine: 'var(--color-aubergine-soft)',
} as const;

/**
 * État vide illustré :
 *   <EmptyState emoji="📖" title="Aucune recette pour l’instant" description="…" action={<LinkButton to="/recettes/nouvelle">Ajouter</LinkButton>} />
 */
export function EmptyState({ emoji = '🧺', stickers, title, description, action, secondaryAction, tone = 'tomato', size = 'md', className }: EmptyStateProps) {
  const art = size === 'sm' ? 'size-24 text-5xl' : size === 'lg' ? 'size-44 text-[88px]' : 'size-36 text-7xl';
  return (
    <div className={cn('flex flex-col items-center px-4 text-center', size === 'sm' ? 'py-6' : 'py-10 sm:py-14', className)}>
      <div className={cn('relative mb-5 flex items-center justify-center', art)} aria-hidden="true">
        <Blob className="absolute inset-0 size-full" color={BLOB_COLOR[tone]} seed={String(title)} />
        <Blob className="absolute -inset-3 size-[calc(100%+1.5rem)] rotate-45 opacity-50" color={BLOB_COLOR[tone]} seed={String(title) + 'b'} />
        <span className="relative animate-float leading-none drop-shadow-[0_8px_12px_rgb(74_46_24/0.18)]">{emoji}</span>
        {stickers?.[0] && <span className="absolute -top-1 -right-2 rotate-12 text-2xl animate-float [animation-delay:-2s]">{stickers[0]}</span>}
        {stickers?.[1] && <span className="absolute bottom-1 -left-3 -rotate-12 text-xl animate-float [animation-delay:-4s]">{stickers[1]}</span>}
      </div>
      <h3 className={cn('font-display font-semibold tracking-[-0.01em] text-ink', size === 'sm' ? 'text-lg' : 'text-2xl')}>{title}</h3>
      {description && <p className={cn('mt-2 max-w-md text-ink-soft', size === 'sm' ? 'text-sm' : 'text-[15px]')}>{description}</p>}
      {(action || secondaryAction) && (
        <div className="mt-6 flex flex-col items-center gap-2 sm:flex-row">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}
