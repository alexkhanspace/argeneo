import type { Sex } from '@shared/api-types';
import { Chip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { SEX_OPTIONS } from './constants';

/** Sexe (facultatif) : puces exclusives, un second appui retire le choix. */
export function SexPicker({ value, onChange, size = 'md', className }: { value: Sex | null; onChange: (sex: Sex | null) => void; size?: 'sm' | 'md'; className?: string }) {
  return (
    <div role="group" aria-label="Sexe" className={cn('flex flex-wrap gap-2', className)}>
      {SEX_OPTIONS.map((o) => (
        <Chip key={o.value} size={size} tone="blueberry" selected={value === o.value} onClick={() => onChange(value === o.value ? null : o.value)}>
          {o.label}
        </Chip>
      ))}
    </div>
  );
}
