import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface DividerProps {
  /** Texte centré (« ou », « Cette semaine »). */
  label?: ReactNode;
  /** Pointillés plutôt que trait plein. */
  dashed?: boolean;
  vertical?: boolean;
  className?: string;
}

/** Séparateur horizontal (ou vertical), avec libellé optionnel. */
export function Divider({ label, dashed, vertical, className }: DividerProps) {
  if (vertical) return <span role="separator" aria-orientation="vertical" className={cn('inline-block w-px self-stretch bg-line', className)} />;
  if (!label) return <hr className={cn('border-0 border-t border-line', dashed && 'border-dashed border-line-strong', className)} />;
  return (
    <div role="separator" className={cn('flex items-center gap-3 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase', className)}>
      <span className={cn('h-px flex-1 border-t border-line', dashed && 'border-dashed border-line-strong')} />
      <span className="shrink-0">{label}</span>
      <span className={cn('h-px flex-1 border-t border-line', dashed && 'border-dashed border-line-strong')} />
    </div>
  );
}
