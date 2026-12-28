import { ChevronRight } from 'lucide-react';
import { Blob } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { BrandTone } from '@/lib/visual';

export interface ShortcutAction {
  key: string;
  title: string;
  description: string;
  /** Trois emojis : principal, puis deux « stickers ». */
  art: [string, string, string];
  tone: BrandTone;
  onSelect: () => void;
  disabled?: boolean;
}

const TONE: Record<BrandTone, { card: string; ink: string }> = {
  tomato: { card: 'bg-tomato-soft/70 hover:bg-tomato-soft', ink: 'text-tomato-ink' },
  basil: { card: 'bg-basil-soft/70 hover:bg-basil-soft', ink: 'text-basil-ink' },
  saffron: { card: 'bg-saffron-soft/70 hover:bg-saffron-soft', ink: 'text-saffron-ink' },
  blueberry: { card: 'bg-blueberry-soft/70 hover:bg-blueberry-soft', ink: 'text-blueberry-ink' },
  aubergine: { card: 'bg-aubergine-soft/70 hover:bg-aubergine-soft', ink: 'text-aubergine-ink' },
};

/** Illustration d'un raccourci : grand emoji sur une forme organique, deux stickers. */
export function ShortcutArt({ art, size = 'md' }: { art: [string, string, string]; size?: 'md' | 'lg' }) {
  return (
    <span className={cn('relative flex shrink-0 items-center justify-center', size === 'lg' ? 'size-24' : 'size-16 sm:size-20')} aria-hidden="true">
      <Blob className="absolute inset-0 size-full scale-110 opacity-90 dark:opacity-60" color="var(--color-surface)" seed={art.join('')} />
      <span className={cn('relative leading-none drop-shadow-[0_6px_10px_rgb(74_46_24/0.2)]', size === 'lg' ? 'text-5xl' : 'text-[34px] sm:text-[40px]')}>{art[0]}</span>
      <span className={cn('absolute -top-1 -right-1 rotate-12 leading-none', size === 'lg' ? 'text-2xl' : 'text-lg sm:text-xl')}>{art[1]}</span>
      <span className={cn('absolute bottom-0 -left-1 -rotate-12 leading-none', size === 'lg' ? 'text-xl' : 'text-base sm:text-lg')}>{art[2]}</span>
    </span>
  );
}

/** Raccourcis illustrés (générer la semaine, dicter une recette, ajouter des DLC, faire les courses). */
export function Shortcuts({ actions }: { actions: ShortcutAction[] }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      {actions.map((a) => {
        const look = TONE[a.tone];
        return (
          <li key={a.key}>
            <button
              type="button"
              onClick={a.onSelect}
              disabled={a.disabled}
              className={cn(
                'group relative flex h-full w-full flex-col items-start gap-3 overflow-hidden rounded-3xl p-4 text-left transition-[background-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 sm:p-5',
                look.card,
              )}
            >
              <ShortcutArt art={a.art} />
              <span className="min-w-0">
                <span className="flex items-center gap-1 font-semibold text-ink">
                  {a.title}
                  <ChevronRight className={cn('size-4 shrink-0 transition-transform group-hover:translate-x-0.5', look.ink)} aria-hidden="true" />
                </span>
                <span className="mt-0.5 block text-[13px] leading-snug text-ink-soft">{a.description}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
