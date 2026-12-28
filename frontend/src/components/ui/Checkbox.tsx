import { useId, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/lib/cn';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  'aria-label'?: string;
  /** État intermédiaire (une partie cochée). */
  indeterminate?: boolean;
  disabled?: boolean;
  tone?: 'basil' | 'tomato';
  /** round = case ronde (liste de courses), square = case classique. */
  shape?: 'square' | 'round';
  size?: 'md' | 'lg';
  className?: string;
  id?: string;
}

/**
 * Case à cocher animée (coche dessinée). Cible tactile ≥ 44 px.
 *   <Checkbox shape="round" size="lg" checked={item.checked} onChange={toggle} aria-label={item.label} />
 */
export function Checkbox({ checked, onChange, label, description, indeterminate, disabled, tone = 'basil', shape = 'square', size = 'md', className, id, ...rest }: CheckboxProps) {
  const autoId = useId();
  const boxId = id ?? autoId;
  const descId = description ? `${boxId}-desc` : undefined;
  const on = checked || indeterminate;
  const box = (
    <button
      id={boxId}
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? 'mixed' : checked}
      aria-label={label ? undefined : rest['aria-label']}
      aria-describedby={descId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center border-2 transition-[background-color,border-color,transform] duration-150 active:scale-90 disabled:opacity-50 after:absolute after:-inset-2.5 after:content-['']",
        size === 'lg' ? 'size-7' : 'size-6',
        shape === 'round' ? 'rounded-full' : size === 'lg' ? 'rounded-[9px]' : 'rounded-lg',
        on ? (tone === 'basil' ? 'border-basil-strong bg-basil-strong text-white' : 'border-tomato-strong bg-tomato-strong text-white') : 'border-line-strong bg-surface hover:border-ink-faint',
      )}
    >
      <svg viewBox="0 0 24 24" className={size === 'lg' ? 'size-5' : 'size-4'} fill="none" aria-hidden="true">
        {indeterminate ? (
          <motion.path d="M6 12h12" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" initial={false} animate={{ pathLength: 1 }} />
        ) : (
          <motion.path
            d="M5 12.5l4.5 4.5L19 7.5"
            stroke="currentColor"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={false}
            animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
          />
        )}
      </svg>
    </button>
  );
  if (!label) return <span className={cn('inline-flex', className)}>{box}</span>;
  return (
    <div className={cn('flex min-h-11 items-center gap-3', className)}>
      {box}
      <label htmlFor={boxId} className={cn('min-w-0 flex-1', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
        <span className="block text-[15px] font-medium text-ink">{label}</span>
        {description && (
          <span id={descId} className="block text-[13px] text-ink-soft">
            {description}
          </span>
        )}
      </label>
    </div>
  );
}
