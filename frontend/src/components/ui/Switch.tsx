import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Libellé visible (sinon fournir aria-label). */
  label?: ReactNode;
  description?: ReactNode;
  'aria-label'?: string;
  disabled?: boolean;
  tone?: 'tomato' | 'basil';
  className?: string;
  id?: string;
}

/** Interrupteur (role="switch") avec libellé et description optionnels, cible tactile pleine largeur. */
export function Switch({ checked, onChange, label, description, disabled, tone = 'basil', className, id, ...rest }: SwitchProps) {
  const autoId = useId();
  const switchId = id ?? autoId;
  const descId = description ? `${switchId}-desc` : undefined;
  const track = (
    <button
      id={switchId}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ? undefined : rest['aria-label']}
      aria-describedby={descId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 disabled:opacity-50 after:absolute after:-inset-2 after:content-['']",
        checked ? (tone === 'basil' ? 'bg-basil-strong' : 'bg-tomato-strong') : 'bg-line-strong',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-6 rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.25)] transition-transform duration-200 ease-[var(--ease-spring)]',
          checked ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </button>
  );
  if (!label) return <span className={className}>{track}</span>;
  return (
    <div className={cn('flex min-h-11 items-center justify-between gap-4', className)}>
      <label htmlFor={switchId} className={cn('min-w-0 flex-1', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
        <span className="block text-[15px] font-semibold text-ink">{label}</span>
        {description && (
          <span id={descId} className="mt-0.5 block text-[13px] text-ink-soft">
            {description}
          </span>
        )}
      </label>
      {track}
    </div>
  );
}
