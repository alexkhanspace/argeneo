import { cn } from '@/lib/cn';

export interface SpinnerProps {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
  /** Libellé lu par les lecteurs d'écran (défaut « Chargement… »). Vide = décoratif. */
  label?: string;
}

const SIZE = { xs: 'size-3.5', sm: 'size-4', md: 'size-6', lg: 'size-10' } as const;

/** Indicateur de chargement circulaire (hérite de la couleur du texte). */
export function Spinner({ size = 'md', className, label = 'Chargement…' }: SpinnerProps) {
  return (
    <span role={label ? 'status' : undefined} className={cn('inline-flex shrink-0', className)}>
      <svg className={cn('animate-spin', SIZE[size])} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeOpacity=".2" strokeWidth="3" />
        <path d="M21.5 12A9.5 9.5 0 0 0 12 2.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}
