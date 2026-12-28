import type { ComponentProps, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { cn } from '@/lib/cn';

export type CardVariant = 'default' | 'soft' | 'outline' | 'ghost' | 'tinted';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';

interface CardStyleProps {
  variant?: CardVariant;
  padding?: CardPadding;
  /** Survol (élévation), pression et curseur : pour les cartes cliquables. */
  interactive?: boolean;
  /** Teinte de la variante `tinted`. */
  tone?: 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine';
}

const VARIANTS: Record<CardVariant, string> = {
  default: 'bg-surface border border-line/70 shadow-card',
  soft: 'bg-surface-2 border border-line/60',
  outline: 'bg-transparent border border-line-strong',
  ghost: 'bg-transparent',
  tinted: '',
};

const TINTS = {
  tomato: 'bg-tomato-soft border border-tomato/15',
  basil: 'bg-basil-soft border border-basil/15',
  saffron: 'bg-saffron-soft border border-saffron/25',
  blueberry: 'bg-blueberry-soft border border-blueberry/15',
  aubergine: 'bg-aubergine-soft border border-aubergine/15',
} as const;

const PADDINGS: Record<CardPadding, string> = { none: '', sm: 'p-3', md: 'p-4 sm:p-5', lg: 'p-5 sm:p-7' };

/** Classes d'une carte (réutilisables sur n'importe quel élément). */
export function cardClasses({ variant = 'default', padding = 'md', interactive, tone = 'tomato' }: CardStyleProps = {}): string {
  return cn(
    'relative rounded-3xl text-ink',
    variant === 'tinted' ? TINTS[tone] : VARIANTS[variant],
    PADDINGS[padding],
    interactive &&
      'cursor-pointer transition-[transform,box-shadow,border-color] duration-200 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 hover:shadow-lift active:translate-y-0 active:scale-[0.99]',
  );
}

export interface CardProps extends ComponentProps<'div'>, CardStyleProps {}

/**
 * Carte arrondie.
 *   <Card><CardHeader><CardTitle>Budget</CardTitle></CardHeader><CardContent>…</CardContent></Card>
 *   <Card interactive onClick={…} padding="none">…</Card>
 */
export function Card({ variant, padding, interactive, tone, className, ...rest }: CardProps) {
  return <div className={cn(cardClasses({ variant, padding, interactive, tone }), className)} {...rest} />;
}

export interface CardLinkProps extends LinkProps, Omit<CardStyleProps, 'interactive'> {}

/** Carte entièrement cliquable (lien react-router). */
export function CardLink({ variant, padding, tone, className, ...rest }: CardLinkProps) {
  return <Link className={cn(cardClasses({ variant, padding, tone, interactive: true }), 'block', className)} {...rest} />;
}

export interface CardHeaderProps extends Omit<ComponentProps<'div'>, 'title'> {
  /** Action à droite (bouton, lien). */
  action?: ReactNode;
}

export function CardHeader({ action, className, children, ...rest }: CardHeaderProps) {
  return (
    <div className={cn('mb-3 flex items-start justify-between gap-3', className)} {...rest}>
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export interface CardTitleProps extends ComponentProps<'h3'> {
  /** Emoji ou icône devant le titre. */
  icon?: ReactNode;
}

export function CardTitle({ icon, className, children, ...rest }: CardTitleProps) {
  return (
    <h3 className={cn('flex items-center gap-2 font-display text-lg font-semibold leading-tight tracking-[-0.01em] text-ink', className)} {...rest}>
      {icon && <span className="inline-flex shrink-0 text-xl leading-none [&_svg]:size-5">{icon}</span>}
      <span className="min-w-0">{children}</span>
    </h3>
  );
}

export function CardDescription({ className, ...rest }: ComponentProps<'p'>) {
  return <p className={cn('mt-1 text-sm text-ink-soft', className)} {...rest} />;
}

export function CardContent({ className, ...rest }: ComponentProps<'div'>) {
  return <div className={cn('min-w-0', className)} {...rest} />;
}

export function CardFooter({ className, ...rest }: ComponentProps<'div'>) {
  return <div className={cn('mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4', className)} {...rest} />;
}
