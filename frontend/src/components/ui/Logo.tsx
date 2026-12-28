import { useId } from 'react';
import { cn } from '@/lib/cn';

export interface LogoMarkProps {
  /** Taille en px (carré). Défaut 40. */
  size?: number;
  className?: string;
  /** Libellé accessible ; vide = décoratif. */
  title?: string;
}

/** Monogramme Kourses : K crème sur tomate, bras supérieur en feuille de basilic. */
export function LogoMark({ size = 40, className, title }: LogoMarkProps) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={cn('shrink-0', className)}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <defs>
        <linearGradient id={`${id}b`} x1="6" y1="2" x2="58" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F57A5A" />
          <stop offset=".55" stopColor="#E8553D" />
          <stop offset="1" stopColor="#D23F28" />
        </linearGradient>
        <radialGradient id={`${id}h`} cx="16" cy="8" r="34" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity=".28" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}l`} x1="27" y1="35" x2="50" y2="10" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2F9140" />
          <stop offset="1" stopColor="#6FCB7B" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill={`url(#${id}b)`} />
      <rect width="64" height="64" rx="18" fill={`url(#${id}h)`} />
      <rect x="16" y="13" width="10.5" height="38" rx="5.25" fill="#FFF8F1" />
      <path d="M27 33.5 L43.5 50" stroke="#FFF8F1" strokeWidth="10.5" strokeLinecap="round" />
      <path d="M25.5 35 Q26 16.5 49.5 11 Q47 32.5 25.5 35 Z" fill={`url(#${id}l)`} stroke="#FFF8F1" strokeWidth="2" strokeLinejoin="round" />
      <path d="M28.5 32 Q37.5 24.5 46 14.5" stroke="#FFF8F1" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity=".5" />
    </svg>
  );
}

export interface LogoProps {
  /** 'full' = monogramme + « Kourses » ; 'mark' = monogramme seul ; 'wordmark' = texte seul. */
  variant?: 'full' | 'mark' | 'wordmark';
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Petite accroche sous le nom. */
  tagline?: string;
  className?: string;
}

const SIZES = {
  sm: { mark: 28, text: 'text-lg', tag: 'text-[10px]' },
  md: { mark: 36, text: 'text-[22px]', tag: 'text-[11px]' },
  lg: { mark: 48, text: 'text-3xl', tag: 'text-xs' },
  xl: { mark: 72, text: 'text-5xl', tag: 'text-sm' },
} as const;

/** Logo Kourses (marque + wordmark Fraunces). */
export function Logo({ variant = 'full', size = 'md', tagline, className }: LogoProps) {
  const s = SIZES[size];
  if (variant === 'mark') return <LogoMark size={s.mark} className={className} title="Kourses" />;
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)} aria-label="Kourses" role="img">
      {variant === 'full' && <LogoMark size={s.mark} />}
      <span className="flex flex-col leading-none" aria-hidden="true">
        <span className={cn('font-display font-semibold tracking-[-0.02em] text-ink', s.text)}>
          K<span className="text-tomato">o</span>urses
        </span>
        {tagline && <span className={cn('mt-1 font-medium tracking-wide text-ink-soft', s.tag)}>{tagline}</span>}
      </span>
    </span>
  );
}
