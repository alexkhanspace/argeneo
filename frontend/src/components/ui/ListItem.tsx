import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface ListItemProps {
  /** Visuel à gauche (FoodVisual, Avatar, icône…). */
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Zone droite (prix, badge, bouton). */
  trailing?: ReactNode;
  /** Lien react-router (affiche un chevron si pas de trailing). */
  to?: string;
  onClick?: () => void;
  /** Atténué (élément inactif, absent). */
  muted?: boolean;
  /** Titre barré + atténué (article coché dans la liste de courses). */
  struck?: boolean;
  selected?: boolean;
  /** Ligne de séparation en bas (listes en carte). */
  divider?: boolean;
  className?: string;
}

/**
 * Ligne de liste (≥ 56 px) : visuel, titre/sous-titre, zone droite.
 * Cliquable si `to` ou `onClick` ; les boutons dans `trailing` restent utilisables.
 */
export function ListItem({ leading, title, subtitle, trailing, to, onClick, muted, struck, selected, divider, className }: ListItemProps) {
  const interactive = !!to || !!onClick;
  const inner = (
    <>
      {leading && <div className="flex shrink-0 items-center">{leading}</div>}
      <div className={cn('min-w-0 flex-1 transition-opacity', (muted || struck) && 'opacity-55')}>
        <div className={cn('truncate text-[15px] font-semibold text-ink', struck && 'line-through decoration-ink-soft decoration-2')}>{title}</div>
        {subtitle && <div className="mt-0.5 truncate text-[13px] text-ink-soft">{subtitle}</div>}
      </div>
    </>
  );
  const rowCls = cn(
    'group relative flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left',
    divider && 'border-b border-line/70 last:border-b-0',
    selected && 'bg-tomato-soft/60',
    className,
  );
  const hoverCls = 'rounded-2xl transition-colors duration-150 hover:bg-surface-2 active:bg-surface-3';

  if (!interactive) {
    return (
      <div className={rowCls}>
        {inner}
        {trailing && <div className="flex shrink-0 items-center gap-2">{trailing}</div>}
      </div>
    );
  }

  // Lien/bouton « étiré » sur toute la ligne ; le contenu de droite reste cliquable au-dessus.
  return (
    <div className={cn(rowCls, hoverCls)}>
      {to ? (
        <Link to={to} className="absolute inset-0 z-0 rounded-2xl" aria-label={typeof title === 'string' ? title : undefined} />
      ) : (
        <button type="button" onClick={onClick} className="absolute inset-0 z-0 rounded-2xl" aria-label={typeof title === 'string' ? title : undefined} />
      )}
      <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-center gap-3">{inner}</div>
      <div className="relative z-[1] flex shrink-0 items-center gap-2">
        {trailing}
        {to && !trailing && <ChevronRight className="size-5 text-ink-faint transition-transform group-hover:translate-x-0.5" aria-hidden="true" />}
      </div>
    </div>
  );
}
