import { useRef, type ComponentProps } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface SearchInputProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'size'> {
  value: string;
  onChange: (value: string) => void;
  /** Appelé après l'effacement (en plus de onChange('')). */
  onClear?: () => void;
  /** Libellé accessible (défaut : placeholder ou « Rechercher »). */
  label?: string;
  size?: 'md' | 'lg';
}

/** Champ de recherche avec loupe et bouton d'effacement. Échap efface. */
export function SearchInput({ value, onChange, onClear, label, placeholder = 'Rechercher…', size = 'md', className, onKeyDown, ...rest }: SearchInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const clear = () => {
    onChange('');
    onClear?.();
    ref.current?.focus();
  };
  return (
    <div className={cn('relative flex items-center', className)}>
      <Search className="pointer-events-none absolute left-4 size-[18px] text-ink-faint" aria-hidden="true" />
      <input
        ref={ref}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        aria-label={label ?? rest['aria-label'] ?? placeholder ?? 'Rechercher'}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            clear();
          }
          onKeyDown?.(e);
        }}
        className={cn(
          'w-full min-w-0 rounded-full border border-line-strong bg-surface pr-12 pl-11 text-[16px] text-ink shadow-[inset_0_1px_2px_rgb(74_46_24/0.04)] transition-[border-color,box-shadow] duration-150 placeholder:text-ink-faint hover:border-ink-faint/60 focus:border-tomato focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-tomato)_18%,transparent)] focus-visible:outline-none',
          size === 'lg' ? 'h-13' : 'h-12',
        )}
        {...rest}
      />
      {value && (
        <button
          type="button"
          onClick={clear}
          aria-label="Effacer la recherche"
          className="absolute right-1.5 inline-flex size-9 items-center justify-center rounded-full text-ink-soft transition-colors hover:bg-surface-3 hover:text-ink"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
