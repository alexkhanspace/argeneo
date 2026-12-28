import type { PersonDto } from '@shared/api-types';
import { cn } from '@/lib/cn';
import { gradientFor } from '@/lib/visual';

/** Avatar d'une personne : emoji ou initiale sur la couleur de la personne (dégradé déterministe sinon). */
export interface PersonAvatarProps {
  person: Pick<PersonDto, 'name' | 'avatar' | 'color'>;
  /** xs 24 px · sm 32 px · md 40 px · lg 56 px · xl 80 px. */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  /** Grisé (absent du repas, personne désactivée). */
  dimmed?: boolean;
  /** Anneau de la couleur de surface (piles d'avatars, avatar posé sur une image). */
  ring?: boolean;
  className?: string;
}

const SIZES = {
  xs: 'size-6 text-[11px] [--emoji:13px]',
  sm: 'size-8 text-[13px] [--emoji:17px]',
  md: 'size-10 text-base [--emoji:21px]',
  lg: 'size-14 text-xl [--emoji:30px]',
  xl: 'size-20 text-3xl [--emoji:44px]',
} as const;

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function expandHex(hex: string): string {
  return hex.length === 4 ? '#' + [...hex.slice(1)].map((c) => c + c).join('') : hex;
}

/** Luminance relative (WCAG) d'une couleur hex. */
function luminance(hex: string): number {
  const h = expandHex(hex).slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Fond (dégradé doux autour de la couleur), couleur de texte lisible et teinte pleine d'une personne. */
export function personColors(person: Pick<PersonDto, 'name' | 'color'>): { background: string; text: string; solid: string } {
  if (person.color && HEX_RE.test(person.color)) {
    const c = expandHex(person.color);
    return {
      background: `linear-gradient(140deg, color-mix(in oklab, ${c} 52%, white) 0%, ${c} 100%)`,
      text: luminance(c) < 0.32 ? '#ffffff' : '#2b2118',
      solid: c,
    };
  }
  const g = gradientFor(person.name);
  return { background: g.background, text: '#2b2118', solid: g.to };
}

function initialOf(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase('fr-FR') : '?';
}

export function PersonAvatar({ person, size = 'md', dimmed, ring, className }: PersonAvatarProps) {
  const colors = personColors(person);
  return (
    <span
      title={person.name}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold select-none',
        'shadow-[inset_0_-2px_0_rgb(0_0_0/0.06),inset_0_1px_0_rgb(255_255_255/0.45)]',
        SIZES[size],
        ring && 'ring-2 ring-surface',
        dimmed && 'opacity-45 grayscale',
        className,
      )}
      style={{ background: colors.background, color: colors.text }}
    >
      {person.avatar ? (
        <span className="leading-none" style={{ fontSize: 'var(--emoji)' }} aria-hidden="true">
          {person.avatar}
        </span>
      ) : (
        <span className="leading-none" aria-hidden="true">
          {initialOf(person.name)}
        </span>
      )}
      <span className="sr-only">{person.name}</span>
    </span>
  );
}

const STACK_OVERLAP = { xs: '-ml-1.5', sm: '-ml-2', md: '-ml-2.5' } as const;
const MORE_SIZES = { xs: 'size-6 text-[10px]', sm: 'size-8 text-[11px]', md: 'size-10 text-xs' } as const;

/** Pile d'avatars (« présents à ce repas ») ; au-delà de `max`, une pastille « +N ». */
export function PersonAvatarStack({
  persons,
  max = 4,
  size = 'sm',
}: {
  persons: Pick<PersonDto, 'id' | 'name' | 'avatar' | 'color'>[];
  max?: number;
  size?: 'xs' | 'sm' | 'md';
}) {
  if (!persons.length) return null;
  const limit = Math.max(1, max);
  const shown = persons.length > limit ? persons.slice(0, limit - 1) : persons;
  const rest = persons.length - shown.length;
  const label = persons.map((p) => p.name).join(', ');
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex items-center">
      {shown.map((p, i) => (
        <PersonAvatar key={p.id} person={p} size={size} ring className={i > 0 ? STACK_OVERLAP[size] : undefined} />
      ))}
      {rest > 0 && (
        <span
          aria-hidden="true"
          className={cn(
            'tabular relative inline-flex shrink-0 items-center justify-center rounded-full bg-surface-3 font-bold text-ink-soft ring-2 ring-surface',
            MORE_SIZES[size],
            STACK_OVERLAP[size],
          )}
        >
          +{rest}
        </span>
      )}
    </span>
  );
}
