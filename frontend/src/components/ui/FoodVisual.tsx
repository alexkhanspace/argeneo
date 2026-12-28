import { cn } from '@/lib/cn';
import { foodEmojiFor, gradientFor, hashString } from '@/lib/visual';

export interface FoodVisualProps {
  /** Graine du dégradé (titre, id…) — aussi utilisée pour deviner l'emoji si `emoji` absent. */
  seed: string | number;
  /** Emoji imposé (sinon foodEmojiFor(seed)). */
  emoji?: string | null;
  /** Taille fixe, ou 'fill' pour remplir le parent (le parent fixe les dimensions/ratio). */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'fill';
  /** Arrondi (défaut adapté à la taille). */
  rounded?: 'none' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | 'full';
  /** Formes décoratives (désactivées automatiquement en xs/sm). */
  decorations?: boolean;
  /** Texte alternatif ; vide = décoratif. */
  label?: string;
  className?: string;
}

const SIZE = {
  xs: 'size-9 text-lg',
  sm: 'size-12 text-2xl',
  md: 'size-20 text-4xl',
  lg: 'size-32 text-6xl',
  xl: 'size-48 text-8xl',
  fill: 'size-full',
} as const;

const DEFAULT_ROUNDED = { xs: 'xl', sm: '2xl', md: '2xl', lg: '3xl', xl: '3xl', fill: 'none' } as const;

const ROUNDED = {
  none: '',
  md: 'rounded-md',
  lg: 'rounded-lg',
  xl: 'rounded-xl',
  '2xl': 'rounded-2xl',
  '3xl': 'rounded-3xl',
  full: 'rounded-full',
} as const;

/**
 * Visuel de repli (pas de photo) : dégradé chaud déterministe + gros emoji + formes organiques.
 *   <FoodVisual seed={recipe.title} size="fill" />                    // dans un conteneur aspect-[4/3]
 *   <FoodVisual seed={item.label} emoji={rayon.emoji} size="sm" />
 */
export function FoodVisual({ seed, emoji, size = 'md', rounded, decorations = true, label, className }: FoodVisualProps) {
  const g = gradientFor(seed);
  const h = hashString(String(seed));
  const glyph = emoji || foodEmojiFor(String(seed));
  const deco = decorations && size !== 'xs' && size !== 'sm';
  const rotate = ((h >>> 4) % 21) - 10; // −10° … +10°
  return (
    <div
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      className={cn('relative isolate flex shrink-0 items-center justify-center overflow-hidden select-none', SIZE[size], ROUNDED[rounded ?? DEFAULT_ROUNDED[size]], className)}
      style={{ background: g.background, containerType: size === 'fill' ? 'size' : undefined }}
    >
      {deco && (
        <>
          <span className="absolute -top-[18%] -right-[14%] size-[62%] rounded-full opacity-45 dark:opacity-25" style={{ background: g.accent }} aria-hidden="true" />
          <span className="absolute -bottom-[22%] -left-[16%] size-[70%] rounded-[42%] opacity-30 dark:opacity-20" style={{ background: g.to, transform: `rotate(${rotate * 3}deg)` }} aria-hidden="true" />
          <span className="bg-grain absolute inset-0 opacity-40 mix-blend-multiply dark:opacity-20" aria-hidden="true" />
        </>
      )}
      <span className="absolute inset-0 bg-black/0 dark:bg-black/15" aria-hidden="true" />
      <span
        className={cn('relative leading-none drop-shadow-[0_6px_10px_rgb(74_46_24/0.22)]', size === 'fill' && 'text-[length:clamp(1.75rem,38cqmin,7rem)]')}
        style={{ transform: `rotate(${rotate}deg)` }}
        aria-hidden="true"
      >
        {glyph}
      </span>
    </div>
  );
}
