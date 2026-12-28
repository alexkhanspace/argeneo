import { useState } from 'react';
import { Wand2 } from 'lucide-react';
import { Button, Dialog } from '@/components/ui';
import { cn } from '@/lib/cn';
import { gradientFor } from '@/lib/visual';
import { FOOD_EMOJI_GROUPS } from '../constants';

export interface EmojiPickerProps {
  /** Emoji choisi ('' = automatique). */
  value: string;
  onChange: (emoji: string) => void;
  /** Emoji deviné d'après le titre (mode automatique). */
  suggested: string;
  /** Graine du dégradé d'aperçu (titre). */
  seed: string;
  className?: string;
}

/** Pastille emoji de la recette ; ouvre un sélecteur d'emojis culinaires par famille. */
export function EmojiPicker({ value, onChange, suggested, seed, className }: EmojiPickerProps) {
  const [open, setOpen] = useState(false);
  const shown = value || suggested;
  const g = gradientFor(seed || 'recette');
  const pick = (e: string) => {
    onChange(e);
    setOpen(false);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={value ? `Emoji de la recette\u00A0: ${value}. Changer` : 'Choisir l’emoji de la recette (automatique pour l’instant)'}
        className={cn(
          'group relative inline-flex size-[72px] shrink-0 items-center justify-center rounded-3xl text-[40px] leading-none shadow-soft ring-1 ring-line/70 transition-transform duration-150 hover:scale-[1.03] active:scale-95',
          className,
        )}
        style={{ background: g.background }}
      >
        <span className="drop-shadow-[0_4px_8px_rgb(74_46_24/0.25)]" aria-hidden="true">
          {shown}
        </span>
        <span className="absolute -right-1.5 -bottom-1.5 rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-bold text-ink-soft shadow-soft ring-1 ring-line/70">{value ? 'Changer' : 'Auto'}</span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Emoji de la recette" description="Il illustre la recette quand elle n’a pas de photo." size="md">
        <button
          type="button"
          onClick={() => pick('')}
          className={cn(
            'mb-4 flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors',
            !value ? 'border-tomato/40 bg-tomato-soft' : 'border-line hover:bg-surface-2',
          )}
          aria-pressed={!value}
        >
          <span className="text-3xl leading-none" aria-hidden="true">
            {suggested}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
              <Wand2 className="size-4 text-tomato-ink" aria-hidden="true" />
              Automatique
            </span>
            <span className="block text-[13px] text-ink-soft">Deviné d’après le titre et les ingrédients.</span>
          </span>
        </button>
        <div className="space-y-4">
          {FOOD_EMOJI_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="mb-1.5 text-xs font-bold tracking-[0.06em] text-ink-soft uppercase">{group.label}</p>
              <div className="grid grid-cols-7 gap-1 sm:grid-cols-9" role="group" aria-label={group.label}>
                {group.emojis.map((e) => (
                  <button
                    key={group.label + e}
                    type="button"
                    onClick={() => pick(e)}
                    aria-label={`Choisir ${e}`}
                    aria-pressed={value === e}
                    className={cn(
                      'inline-flex aspect-square items-center justify-center rounded-xl text-[26px] leading-none transition-[background-color,transform] duration-150 hover:scale-110 hover:bg-surface-2 active:scale-95',
                      value === e && 'bg-tomato-soft ring-2 ring-tomato/50',
                    )}
                  >
                    {e}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-5 flex justify-end">
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Fermer
          </Button>
        </div>
      </Dialog>
    </>
  );
}
