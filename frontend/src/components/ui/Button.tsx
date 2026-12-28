import type { ComponentProps, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'outline' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';
export type ButtonTone = 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine';

export interface ButtonStyleProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Teinte des variantes `soft` et `primary` (défaut tomato). */
  tone?: ButtonTone;
  fullWidth?: boolean;
}

const BASE =
  'relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold ' +
  'transition-[background-color,color,box-shadow,transform,opacity] duration-150 ease-out active:scale-[0.97] ' +
  'disabled:pointer-events-none disabled:opacity-50 ' +
  '[&_svg]:shrink-0';

const SIZES: Record<ButtonSize, string> = {
  // 36 px visibles, zone tactile étendue à 44 px.
  sm: "h-9 px-3.5 text-sm [&_svg]:size-4 after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']",
  md: 'h-11 px-5 text-[15px] [&_svg]:size-[18px]',
  lg: 'h-13 px-6 text-base [&_svg]:size-5',
};

const PRIMARY: Record<ButtonTone, string> = {
  tomato: 'bg-tomato-strong text-white shadow-glow hover:bg-[#c23a24]',
  basil: 'bg-basil-strong text-white shadow-[0_6px_18px_-6px_rgb(42_127_55/0.55)] hover:bg-[#246f30]',
  saffron: 'bg-saffron-strong text-[#2b2118] shadow-[0_6px_18px_-6px_rgb(242_177_52/0.6)] hover:bg-[#e6a224]',
  blueberry: 'bg-blueberry-strong text-white shadow-[0_6px_18px_-6px_rgb(69_96_224/0.55)] hover:bg-[#3a53c9]',
  aubergine: 'bg-aubergine-strong text-white shadow-[0_6px_18px_-6px_rgb(107_63_160/0.55)] hover:bg-[#5c358b]',
};

const SOFT: Record<ButtonTone, string> = {
  tomato: 'bg-tomato-soft text-tomato-ink hover:bg-[color-mix(in_oklab,var(--color-tomato-soft),var(--color-tomato)_12%)]',
  basil: 'bg-basil-soft text-basil-ink hover:bg-[color-mix(in_oklab,var(--color-basil-soft),var(--color-basil)_12%)]',
  saffron: 'bg-saffron-soft text-saffron-ink hover:bg-[color-mix(in_oklab,var(--color-saffron-soft),var(--color-saffron)_14%)]',
  blueberry: 'bg-blueberry-soft text-blueberry-ink hover:bg-[color-mix(in_oklab,var(--color-blueberry-soft),var(--color-blueberry)_12%)]',
  aubergine: 'bg-aubergine-soft text-aubergine-ink hover:bg-[color-mix(in_oklab,var(--color-aubergine-soft),var(--color-aubergine)_12%)]',
};

/** Classes d'un bouton (pour styliser un <a>, un <label>… comme un bouton). */
export function buttonClasses({ variant = 'primary', size = 'md', tone = 'tomato', fullWidth }: ButtonStyleProps = {}): string {
  const v =
    variant === 'primary'
      ? PRIMARY[tone] + ' shadow-[inset_0_1px_0_rgb(255_255_255/0.18)]'
      : variant === 'soft'
        ? SOFT[tone]
        : variant === 'secondary'
          ? 'bg-ink text-canvas hover:bg-[color-mix(in_oklab,var(--color-ink),var(--color-canvas)_14%)]'
          : variant === 'outline'
            ? 'border border-line-strong bg-surface text-ink shadow-soft hover:bg-surface-2 hover:border-ink-faint/60'
            : variant === 'danger'
              ? 'bg-danger-strong text-white hover:bg-[color-mix(in_oklab,var(--color-danger-strong),black_12%)]'
              : 'bg-transparent text-ink hover:bg-surface-3';
  return cn(BASE, SIZES[size], v, fullWidth && 'w-full');
}

interface ContentProps {
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  loading?: boolean;
  children?: ReactNode;
}

function ButtonContent({ leftIcon, rightIcon, loading, children }: ContentProps) {
  return (
    <>
      {loading ? <Spinner size="sm" label="" /> : leftIcon}
      {children !== undefined && children !== null && <span className="truncate">{children}</span>}
      {!loading && rightIcon}
      {loading && <span className="sr-only">Chargement…</span>}
    </>
  );
}

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'children'>, ButtonStyleProps, ContentProps {}

/**
 * Bouton.
 *   <Button leftIcon={<Plus />} onClick={…}>Ajouter</Button>
 *   <Button variant="soft" tone="basil" size="sm" loading={m.isPending}>Cuisiné</Button>
 */
export function Button({ variant, size, tone, fullWidth, leftIcon, rightIcon, loading, children, className, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonClasses({ variant, size, tone, fullWidth }), loading && 'pointer-events-none cursor-wait', className)}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      {...rest}
      onClick={loading ? undefined : rest.onClick}
    >
      <ButtonContent leftIcon={leftIcon} rightIcon={rightIcon} loading={loading}>
        {children}
      </ButtonContent>
    </button>
  );
}

export interface LinkButtonProps extends Omit<LinkProps, 'children'>, ButtonStyleProps, Omit<ContentProps, 'loading'> {}

/** Lien react-router stylé en bouton : <LinkButton to="/recettes/nouvelle" leftIcon={<Plus />}>Nouvelle recette</LinkButton> */
export function LinkButton({ variant, size, tone, fullWidth, leftIcon, rightIcon, children, className, ...rest }: LinkButtonProps) {
  return (
    <Link className={cn(buttonClasses({ variant, size, tone, fullWidth }), className)} {...rest}>
      <ButtonContent leftIcon={leftIcon} rightIcon={rightIcon}>
        {children}
      </ButtonContent>
    </Link>
  );
}

export type IconButtonVariant = 'ghost' | 'soft' | 'outline' | 'primary' | 'secondary' | 'danger' | 'surface';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  /** Libellé accessible OBLIGATOIRE (aussi affiché en info-bulle native). */
  'aria-label': string;
  icon: ReactNode;
  variant?: IconButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  tone?: ButtonTone;
  loading?: boolean;
  /** Pastille (compteur) en haut à droite. */
  badge?: ReactNode;
}

const ICON_SIZES = {
  sm: "size-9 [&_svg]:size-[18px] after:absolute after:-inset-1 after:content-['']",
  md: 'size-11 [&_svg]:size-5',
  lg: 'size-13 [&_svg]:size-6',
} as const;

/** Bouton icône rond : <IconButton aria-label="Supprimer" icon={<Trash2 />} variant="ghost" /> */
export function IconButton({ icon, variant = 'ghost', size = 'md', tone = 'tomato', loading, badge, className, disabled, type = 'button', title, ...rest }: IconButtonProps) {
  const v =
    variant === 'primary'
      ? PRIMARY[tone]
      : variant === 'soft'
        ? SOFT[tone]
        : variant === 'secondary'
          ? 'bg-ink text-canvas hover:opacity-90'
          : variant === 'outline'
            ? 'border border-line-strong bg-surface text-ink hover:bg-surface-2'
            : variant === 'surface'
              ? 'bg-surface/90 text-ink shadow-soft backdrop-blur hover:bg-surface'
              : variant === 'danger'
                ? 'bg-transparent text-danger-ink hover:bg-danger-soft'
                : 'bg-transparent text-ink-soft hover:bg-surface-3 hover:text-ink';
  return (
    <button
      type={type}
      title={title ?? rest['aria-label']}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-full transition-[background-color,color,transform,opacity] duration-150 active:scale-[0.92] disabled:pointer-events-none disabled:opacity-45',
        ICON_SIZES[size],
        v,
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner size="sm" label="" /> : icon}
      {badge !== undefined && badge !== null && badge !== false && (
        <span className="absolute -top-0.5 -right-0.5 flex min-w-[18px] items-center justify-center rounded-full bg-tomato-strong px-1 text-[10px] leading-[18px] font-bold text-white ring-2 ring-canvas">
          {badge}
        </span>
      )}
    </button>
  );
}
