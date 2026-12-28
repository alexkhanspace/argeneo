import { Sparkles } from 'lucide-react';
import type { MemoryCategory, PersonDto, Uuid } from '@shared/api-types';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Chip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { CATEGORIES } from './meta';

/** Pastille « maison » qui représente tout le foyer (même gabarit qu'un PersonAvatar). */
export function HouseholdBadge({ size = 'md', className }: { size?: 'xs' | 'sm' | 'md' | 'lg'; className?: string }) {
  const dims = { xs: 'size-6 text-[13px]', sm: 'size-8 text-[17px]', md: 'size-10 text-[21px]', lg: 'size-14 text-[30px]' }[size];
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-[linear-gradient(140deg,var(--color-saffron-soft),color-mix(in_oklab,var(--color-saffron)_55%,var(--color-surface)))] leading-none',
        'shadow-[inset_0_-2px_0_rgb(0_0_0/0.06),inset_0_1px_0_rgb(255_255_255/0.45)]',
        dims,
        className,
      )}
    >
      🏠
    </span>
  );
}

export interface PersonChooserProps {
  persons: PersonDto[];
  value: Uuid | null;
  onChange: (personId: Uuid | null) => void;
  /** Libellé du groupe (lecteurs d'écran). */
  label?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/** Choix de la personne concernée (ou « Tout le foyer ») : puces avec avatar, choix exclusif. */
export function PersonChooser({ persons, value, onChange, label = 'Personne concernée', disabled, size = 'md', className }: PersonChooserProps) {
  // Une personne désactivée reste choisissable si le fait la concerne déjà.
  const shown = persons.filter((p) => p.isActive || p.id === value);
  return (
    <div role="group" aria-label={label} className={cn('flex flex-wrap gap-2', className)}>
      <Chip size={size} tone="saffron" selected={value === null} disabled={disabled} onClick={() => onChange(null)} icon={<HouseholdBadge size="xs" />}>
        Tout le foyer
      </Chip>
      {shown.map((p) => (
        <Chip key={p.id} size={size} tone="tomato" selected={value === p.id} disabled={disabled} onClick={() => onChange(p.id)} icon={<PersonAvatar person={p} size="xs" />}>
          {p.name}
        </Chip>
      ))}
    </div>
  );
}

export interface CategoryChooserProps {
  value: MemoryCategory | null;
  onChange: (category: MemoryCategory | null) => void;
  /** Propose « Automatique » (catégorie devinée par le serveur d'après le texte). */
  allowAuto?: boolean;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/** Choix de la catégorie d'un fait (puces avec emoji). */
export function CategoryChooser({ value, onChange, allowAuto, disabled, size = 'md', className }: CategoryChooserProps) {
  return (
    <div role="group" aria-label="Catégorie" className={cn('flex flex-wrap gap-2', className)}>
      {allowAuto && (
        <Chip size={size} tone="aubergine" selected={value === null} disabled={disabled} onClick={() => onChange(null)} icon={<Sparkles />}>
          Automatique
        </Chip>
      )}
      {CATEGORIES.map((c) => (
        <Chip key={c.value} size={size} tone="blueberry" selected={value === c.value} disabled={disabled} onClick={() => onChange(c.value)} icon={<span aria-hidden="true">{c.emoji}</span>}>
          {c.label}
        </Chip>
      ))}
    </div>
  );
}
