import { Chip } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface ChipGroupOption<T extends string> {
  value: T;
  label: string;
  emoji?: string;
}

export interface ChipGroupProps<T extends string> {
  options: ChipGroupOption<T>[];
  value: T[];
  onChange: (value: T[]) => void;
  'aria-label': string;
  tone?: 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine';
  size?: 'sm' | 'md';
  className?: string;
}

/** Choix multiple en puces (allergènes, régimes) ; l'ordre des options est conservé dans la valeur. */
export function ChipGroup<T extends string>({ options, value, onChange, tone = 'tomato', size = 'md', className, ...rest }: ChipGroupProps<T>) {
  const selected = new Set(value);
  const toggle = (v: T) => {
    const next = new Set(selected);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    onChange(options.map((o) => o.value).filter((code) => next.has(code)));
  };
  return (
    <div role="group" aria-label={rest['aria-label']} className={cn('flex flex-wrap gap-2', className)}>
      {options.map((o) => (
        <Chip key={o.value} size={size} tone={tone} selected={selected.has(o.value)} icon={o.emoji} onClick={() => toggle(o.value)}>
          {o.label}
        </Chip>
      ))}
    </div>
  );
}
