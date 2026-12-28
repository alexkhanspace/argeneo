import { useId, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { AVATAR_EMOJIS, PERSON_COLORS } from './constants';

export interface AvatarPickerProps {
  name: string;
  avatar: string | null;
  color: string | null;
  onChange: (next: { avatar: string | null; color: string | null }) => void;
  /** Aperçu en grand à gauche. */
  showPreview?: boolean;
  /** Grille d'emojis repliée derrière un bouton (éditeur complet, pour rester compact). */
  collapsible?: boolean;
  className?: string;
}

/** Choix de l'emoji (ou de l'initiale) et de la couleur d'une personne. */
export function AvatarPicker({ name, avatar, color, onChange, showPreview = true, collapsible = false, className }: AvatarPickerProps) {
  const displayName = name.trim() || 'Prénom';
  const [open, setOpen] = useState(!collapsible);
  const gridId = `emojis${useId().replace(/:/g, '')}`;

  const grid = (
    <div id={gridId} role="group" aria-label="Emoji de l’avatar" className="flex flex-wrap gap-1.5">
      <button
        type="button"
        aria-pressed={!avatar}
        aria-label="Initiale du prénom"
        onClick={() => onChange({ avatar: null, color })}
        className={cn(
          'flex size-11 items-center justify-center rounded-2xl border font-display text-lg font-semibold transition-[border-color,background-color,transform] active:scale-90',
          !avatar ? 'border-tomato bg-tomato-soft text-tomato-ink' : 'border-line-strong bg-surface text-ink hover:bg-surface-2',
        )}
      >
        {Array.from(displayName)[0]?.toLocaleUpperCase('fr-FR') ?? 'A'}
      </button>
      {AVATAR_EMOJIS.map((e) => (
        <button
          key={e}
          type="button"
          aria-pressed={avatar === e}
          aria-label={`Avatar ${e}`}
          onClick={() => onChange({ avatar: e, color })}
          className={cn(
            'flex size-11 items-center justify-center rounded-2xl border text-[22px] leading-none transition-[border-color,background-color,transform] active:scale-90',
            avatar === e ? 'border-tomato bg-tomato-soft' : 'border-transparent bg-surface-2 hover:bg-surface-3',
          )}
        >
          <span aria-hidden="true">{e}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className={cn('flex flex-col gap-4 sm:flex-row sm:items-start', className)}>
      {showPreview && (
        <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:pt-1">
          <PersonAvatar person={{ name: displayName, avatar, color }} size="xl" className="shadow-card" />
          {!collapsible && <p className="text-[13px] text-ink-soft sm:hidden">Aperçu de l’avatar</p>}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div>
          <p className="mb-2 text-[13px] font-semibold text-ink">Couleur</p>
          <div role="group" aria-label="Couleur de l’avatar" className="flex flex-wrap gap-2">
            {PERSON_COLORS.map(({ value: c, label }) => {
              const active = (color ?? '').toLowerCase() === c.toLowerCase();
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={active}
                  aria-label={`Couleur ${label.toLowerCase()}`}
                  title={label}
                  onClick={() => onChange({ avatar, color: c })}
                  className={cn(
                    "relative inline-flex size-9 items-center justify-center rounded-full transition-transform active:scale-90 after:absolute after:-inset-1 after:content-['']",
                    active ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface' : 'ring-1 ring-black/5 hover:scale-105',
                  )}
                  style={{ background: c }}
                >
                  {active && <Check className="size-4 text-[#2b2118]" strokeWidth={3} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
        {collapsible && (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            aria-expanded={open}
            aria-controls={gridId}
            leftIcon={<span className="text-base leading-none">{avatar ?? Array.from(displayName)[0]?.toLocaleUpperCase('fr-FR')}</span>}
            rightIcon={<ChevronDown className={cn('transition-transform', open && 'rotate-180')} />}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'Masquer les emojis' : 'Changer d’emoji'}
          </Button>
        )}
        {open && grid}
      </div>
    </div>
  );
}
