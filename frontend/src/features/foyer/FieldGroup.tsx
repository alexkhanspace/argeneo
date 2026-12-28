import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface FieldGroupProps {
  label: ReactNode;
  hint?: ReactNode;
  optional?: boolean;
  /** Élément à droite du libellé (valeur courante, compteur). */
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * Libellé + aide pour un contrôle composite (puces, cartes, segments) qui porte lui-même son
 * aria-label : le libellé visible est décoratif pour les lecteurs d'écran (pas de doublon).
 */
export function FieldGroup({ label, hint, optional, aside, className, children }: FieldGroupProps) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-2" aria-hidden="true">
        <p className="text-sm font-semibold text-ink">
          {label}
          {optional && <span className="ml-1.5 text-xs font-medium text-ink-soft">facultatif</span>}
        </p>
        {aside && <div className="text-xs text-ink-soft">{aside}</div>}
      </div>
      {children}
      {hint && <p className="text-[13px] text-ink-soft">{hint}</p>}
    </div>
  );
}
