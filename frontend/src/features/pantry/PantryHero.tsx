import { Mic, Plus } from 'lucide-react';
import type { PantryItemDto, PantryLocation } from '@shared/api-types';
import { Blob, Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { PRIORITY_DAYS } from './utils';

const DEFAULT_EMOJIS: Record<PantryLocation, string[]> = {
  frigo: ['🥛', '🧀', '🥚', '🥬', '🍅', '🧈'],
  congelateur: ['🧊', '🍦', '🫛'],
  placard: ['🥫', '🍝', '🍚', '🍯'],
};

/** Emojis distincts des articles d'un emplacement (complétés par des emojis génériques). */
function emojisFor(items: PantryItemDto[], location: PantryLocation, count: number): { emoji: string; urgent: boolean }[] {
  const seen = new Set<string>();
  const out: { emoji: string; urgent: boolean }[] = [];
  const list = items.filter((i) => i.location === location).sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
  for (const it of list) {
    const e = foodEmojiFor(it.label, DEFAULT_EMOJIS[location][0]);
    if (seen.has(e)) continue;
    seen.add(e);
    out.push({ emoji: e, urgent: it.daysLeft !== null && it.daysLeft <= PRIORITY_DAYS });
    if (out.length >= count) return out;
  }
  if (!list.length) for (const e of DEFAULT_EMOJIS[location]) if (out.length < count && !seen.has(e)) out.push({ emoji: e, urgent: false });
  return out;
}

function Shelf({ emojis, className }: { emojis: { emoji: string; urgent: boolean }[]; className?: string }) {
  return (
    <div className={cn('relative flex h-[34px] items-end justify-center gap-0.5 px-1.5', className)}>
      {emojis.map((e, i) => (
        <span key={`${e.emoji}${i}`} className={cn('relative text-[19px] leading-none drop-shadow-[0_2px_3px_rgb(74_46_24/0.18)]', i % 2 === 1 && '-translate-y-px')}>
          {e.emoji}
          {e.urgent && <span className="absolute -top-1 -right-1 size-2 rounded-full bg-tomato ring-2 ring-surface" />}
        </span>
      ))}
      <span className="absolute inset-x-1 bottom-0 h-[3px] rounded-full bg-blueberry/20" />
    </div>
  );
}

/** Illustration « frigo + placard » remplie avec les emojis des vrais articles (pastille = à consommer vite). */
export function PantryIllustration({ items, className }: { items: PantryItemDto[]; className?: string }) {
  const fridge = emojisFor(items, 'frigo', 6);
  const freezer = emojisFor(items, 'congelateur', 3);
  const cupboard = emojisFor(items, 'placard', 4);
  return (
    <div className={cn('relative h-[184px] w-[168px] shrink-0', className)} aria-hidden="true">
      <Blob className="absolute -inset-5 size-[calc(100%+2.5rem)]" color="var(--color-blueberry-soft)" seed="placard" />
      <Blob className="absolute -right-6 -bottom-4 size-24 rotate-45 opacity-70" color="var(--color-saffron-soft)" seed="placard2" />
      {/* Réfrigérateur */}
      <div className="absolute top-1 left-2 flex h-[176px] w-[104px] flex-col overflow-hidden rounded-[22px] border-2 border-blueberry/25 bg-surface shadow-lift">
        <div className="relative flex h-[52px] items-center justify-center gap-0.5 border-b-2 border-blueberry/20 bg-[color-mix(in_oklab,var(--color-aubergine-soft),var(--color-surface)_35%)]">
          {freezer.map((e, i) => (
            <span key={`${e.emoji}${i}`} className="relative text-[18px] leading-none">
              {e.emoji}
              {e.urgent && <span className="absolute -top-1 -right-1 size-2 rounded-full bg-tomato ring-2 ring-surface" />}
            </span>
          ))}
          <span className="absolute top-1.5 right-1.5 text-[10px] leading-none opacity-70">❄️</span>
          <span className="absolute top-3 left-1.5 h-6 w-1 rounded-full bg-blueberry/30" />
        </div>
        <div className="relative flex flex-1 flex-col justify-evenly bg-[color-mix(in_oklab,var(--color-blueberry-soft),var(--color-surface)_55%)] pt-1">
          <Shelf emojis={fridge.slice(0, 3)} />
          <Shelf emojis={fridge.slice(3, 6)} />
          <span className="absolute top-3 left-1.5 h-10 w-1 rounded-full bg-blueberry/30" />
        </div>
      </div>
      {/* Placard */}
      <div className="absolute right-0 bottom-0 flex h-[96px] w-[62px] flex-col justify-evenly rounded-[18px] border-2 border-saffron/40 bg-[color-mix(in_oklab,var(--color-saffron-soft),var(--color-surface)_30%)] shadow-card">
        <div className="flex justify-center gap-0.5 text-[17px] leading-none">{cupboard.slice(0, 2).map((e, i) => <span key={`${e.emoji}${i}`}>{e.emoji}</span>)}</div>
        <span className="mx-2 h-[3px] rounded-full bg-saffron/40" />
        <div className="flex justify-center gap-0.5 text-[17px] leading-none">{cupboard.slice(2, 4).map((e, i) => <span key={`${e.emoji}${i}`}>{e.emoji}</span>)}</div>
      </div>
    </div>
  );
}

export interface PantryHeroProps {
  items: PantryItemDto[];
  onDictate: () => void;
  onAdd: () => void;
}

/** En-tête illustré : état du placard en un coup d'œil + action phare « Dicter mes dates ». */
export function PantryHero({ items, onDictate, onAdd }: PantryHeroProps) {
  const expired = items.filter((i) => i.daysLeft !== null && i.daysLeft < 0).length;
  const soon = items.filter((i) => i.daysLeft !== null && i.daysLeft >= 0 && i.daysLeft <= PRIORITY_DAYS).length;
  const total = items.length;

  let headline: string;
  if (!total) headline = 'Rangez vos courses, Kourses surveille les dates.';
  else if (expired) headline = `${expired}${NBSP}${plural(expired, 'date dépassée', 'dates dépassées')}, ${soon ? `${soon} à consommer vite` : 'le reste est frais'}.`;
  else if (soon) headline = `${soon}${NBSP}${plural(soon, 'article', 'articles')} à consommer d’ici ${PRIORITY_DAYS}${NBSP}jours.`;
  else headline = 'Tout est frais : rien ne presse cette semaine.';

  return (
    <section
      aria-label="Résumé du placard"
      className="relative mb-8 overflow-hidden rounded-[32px] border border-blueberry/15 bg-[linear-gradient(135deg,var(--color-blueberry-soft)_0%,var(--color-surface)_62%,var(--color-saffron-soft)_130%)] p-5 shadow-card sm:mb-10 sm:p-7"
    >
      <span className="bg-grain pointer-events-none absolute inset-0 opacity-30 mix-blend-multiply dark:opacity-10" aria-hidden="true" />
      <div className="relative flex items-center gap-4 sm:gap-8">
        <div className="min-w-0 flex-1">
          <p className="hidden text-xs font-bold tracking-[0.1em] text-blueberry-ink uppercase sm:block">Frigo · congélateur · placard</p>
          <p className="font-display text-[44px] sm:mt-2 leading-none font-semibold tracking-[-0.03em] text-ink tabular sm:text-[56px]">
            {total}
            <span className="ml-2 align-baseline font-sans text-base font-semibold tracking-normal text-ink-soft sm:text-lg">{plural(total, 'article', 'articles')}</span>
          </p>
          <p className={cn('mt-2 max-w-md text-[15px] leading-snug font-medium', expired ? 'text-danger-ink' : soon ? 'text-tomato-ink' : 'text-ink-soft')}>{headline}</p>
          <div className="mt-5 hidden flex-wrap gap-2 sm:flex">
            <Button size="lg" leftIcon={<Mic />} onClick={onDictate}>
              Dicter mes dates
            </Button>
            <Button size="lg" variant="outline" leftIcon={<Plus />} onClick={onAdd}>
              Ajouter un article
            </Button>
          </div>
        </div>
        <PantryIllustration items={items} className="-mr-1 scale-[0.86] sm:mr-2 sm:scale-100" />
      </div>
      <div className="relative mt-4 flex flex-col gap-2 sm:hidden">
        <Button size="lg" fullWidth leftIcon={<Mic />} onClick={onDictate}>
          Dicter mes dates
        </Button>
        <Button variant="outline" fullWidth leftIcon={<Plus />} onClick={onAdd}>
          Ajouter un article
        </Button>
      </div>
    </section>
  );
}
