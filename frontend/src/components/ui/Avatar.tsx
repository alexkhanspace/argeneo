import { cn } from '@/lib/cn';
import { gradientFor } from '@/lib/visual';

export interface AvatarProps {
  /** Nom (initiale + couleur déterministe). */
  name: string;
  /** Emoji à la place de l'initiale. */
  emoji?: string | null;
  /** Couleur de fond (hex) ; sinon dégradé déterministe. */
  color?: string | null;
  /** Photo (prioritaire). */
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  /** Grisé (personne absente/inactive). */
  dimmed?: boolean;
  /** Anneau autour (piles d'avatars). */
  ring?: boolean;
  className?: string;
}

const SIZES = {
  xs: 'size-6 text-[11px]',
  sm: 'size-8 text-sm',
  md: 'size-10 text-base',
  lg: 'size-14 text-2xl',
  xl: 'size-20 text-4xl',
} as const;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** Avatar générique : photo, emoji ou initiales sur dégradé/couleur. */
export function Avatar({ name, emoji, color, src, size = 'md', dimmed, ring, className }: AvatarProps) {
  const g = gradientFor(name);
  return (
    <span
      title={name}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold text-[#2b2118] select-none',
        SIZES[size],
        ring && 'ring-2 ring-surface',
        dimmed && 'opacity-45 grayscale',
        className,
      )}
      style={src ? undefined : { background: color ?? g.background }}
    >
      {src ? (
        <img src={src} alt="" className="size-full object-cover" loading="lazy" />
      ) : emoji ? (
        <span className="leading-none" aria-hidden="true">
          {emoji}
        </span>
      ) : (
        <span aria-hidden="true" className="leading-none">
          {initials(name).slice(0, size === 'xs' ? 1 : 2)}
        </span>
      )}
      <span className="sr-only">{name}</span>
    </span>
  );
}
