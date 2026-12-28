import { Mic, Plus, Sparkles } from 'lucide-react';
import type { MemoryFactDto } from '@shared/api-types';
import { Blob, Button } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { CATEGORIES, CATEGORY_BY_VALUE } from './meta';

/** Carnet illustré : une ligne par catégorie présente (emoji + trait), cerveau en sticker. */
export function MemoryIllustration({ facts, className }: { facts: MemoryFactDto[]; className?: string }) {
  const present = CATEGORIES.filter((c) => facts.some((f) => f.category === c.value && f.active));
  const lines = (present.length ? present : CATEGORIES.slice(0, 4)).slice(0, 4);
  const widths = ['w-[72%]', 'w-[56%]', 'w-[64%]', 'w-[46%]'];
  return (
    <div className={cn('relative h-[176px] w-[164px] shrink-0', className)} aria-hidden="true">
      <Blob className="absolute -inset-5 size-[calc(100%+2.5rem)]" color="var(--color-aubergine-soft)" seed="memoire" />
      <Blob className="absolute -bottom-4 -left-6 size-24 rotate-12 opacity-80" color="var(--color-saffron-soft)" seed="memoire2" />
      {/* Carnet */}
      <div className="absolute top-3 left-3 h-[152px] w-[124px] -rotate-6 rounded-[20px] border-2 border-aubergine/20 bg-surface shadow-lift">
        <div className="absolute inset-y-3 left-2 flex flex-col justify-between">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="block size-2.5 rounded-full border-2 border-aubergine/35 bg-canvas" />
          ))}
        </div>
        <div className="absolute top-4 right-3 left-7 flex flex-col gap-3">
          <span className="block h-2 w-1/2 rounded-full bg-aubergine/25" />
          {lines.map((c, i) => (
            <span key={c.value} className="flex items-center gap-1.5">
              <span className="text-[15px] leading-none">{c.emoji}</span>
              <span className={cn('block h-1.5 rounded-full bg-line-strong', widths[i % widths.length])} />
            </span>
          ))}
        </div>
      </div>
      {/* Cerveau et étincelles */}
      <span className="absolute -top-1 right-0 animate-float text-[52px] leading-none drop-shadow-[0_8px_12px_rgb(74_46_24/0.2)]">🧠</span>
      <span className="absolute right-1 bottom-6 animate-float text-2xl leading-none [animation-delay:-2s]">✨</span>
      <span className="absolute bottom-0 left-[46%] rotate-12 animate-float text-xl leading-none [animation-delay:-4s]">💡</span>
    </div>
  );
}

export interface MemoryHeroProps {
  facts: MemoryFactDto[];
  onAdd: () => void;
  onDictate: () => void;
  onSuggest: () => void;
  suggesting?: boolean;
}

/** En-tête illustré : nombre de faits transmis à l'assistant, explication et actions principales. */
export function MemoryHero({ facts, onAdd, onDictate, onSuggest, suggesting }: MemoryHeroProps) {
  const active = facts.filter((f) => f.active);
  const paused = facts.length - active.length;
  const byCategory = CATEGORIES.map((c) => ({ meta: c, count: active.filter((f) => f.category === c.value).length })).filter((x) => x.count > 0);

  return (
    <section
      aria-label="Résumé de la mémoire du foyer"
      className="relative mb-8 overflow-hidden rounded-[32px] border border-aubergine/15 bg-[linear-gradient(135deg,var(--color-aubergine-soft)_0%,var(--color-surface)_60%,var(--color-saffron-soft)_135%)] p-5 shadow-card sm:mb-10 sm:p-7"
    >
      <span className="bg-grain pointer-events-none absolute inset-0 opacity-30 mix-blend-multiply dark:opacity-10" aria-hidden="true" />
      <div className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 [grid-template-areas:'head_art'_'body_body'] sm:gap-x-8 sm:[grid-template-areas:'head_art'_'body_art']">
        <div className="min-w-0 [grid-area:head] sm:self-end">
          <p className="text-xs font-bold tracking-[0.1em] text-aubergine-ink uppercase">Mémoire du foyer</p>
          <p className="mt-1 font-display text-[44px] leading-none font-semibold tracking-[-0.03em] text-ink sm:mt-2 sm:text-[56px]">
            {active.length}
            <span className="mt-1 block font-sans text-base font-semibold tracking-normal text-ink-soft min-[420px]:mt-0 min-[420px]:ml-2 min-[420px]:inline sm:text-lg">
              {plural(active.length, 'fait retenu', 'faits retenus')}
            </span>
          </p>
        </div>
        <MemoryIllustration facts={facts} className="-my-2 -mr-3 scale-[0.8] [grid-area:art] sm:row-span-2 sm:my-0 sm:mr-2 sm:scale-100" />
        <div className="min-w-0 [grid-area:body] sm:self-start">
          <p className="mt-3 max-w-lg text-[15px] leading-snug text-ink-soft sm:mt-2">
            Ces faits sont transmis à l’assistant à chaque menu pour qu’il propose des plats qui vous ressemblent.
            {paused > 0 && ` ${paused}${NBSP}${plural(paused, 'autre est en pause', 'autres sont en pause')}.`}
          </p>
          {byCategory.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Faits transmis par catégorie">
              {byCategory.map(({ meta, count }) => (
                <li key={meta.value} className="inline-flex h-7 items-center gap-1 rounded-full bg-surface/80 px-2.5 text-xs font-semibold text-ink shadow-soft">
                  <span aria-hidden="true">{meta.emoji}</span>
                  {CATEGORY_BY_VALUE[meta.value].plural}
                  <span className="tabular text-ink-soft">{count}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 hidden flex-wrap gap-2 sm:flex">
            <Button size="lg" leftIcon={<Plus />} onClick={onAdd}>
              Retenir un fait
            </Button>
            <Button size="lg" variant="outline" leftIcon={<Mic />} onClick={onDictate}>
              Dicter
            </Button>
            <Button size="lg" variant="soft" tone="aubergine" leftIcon={<Sparkles />} onClick={onSuggest} loading={suggesting}>
              Suggestions de Kourses
            </Button>
          </div>
        </div>
      </div>
      <div className="relative mt-5 grid grid-cols-2 gap-2 sm:hidden">
        <Button size="lg" fullWidth leftIcon={<Plus />} onClick={onAdd} className="col-span-2">
          Retenir un fait
        </Button>
        <Button variant="outline" fullWidth leftIcon={<Mic />} onClick={onDictate} className="px-3!">
          Dicter
        </Button>
        <Button variant="soft" tone="aubergine" fullWidth leftIcon={<Sparkles />} onClick={onSuggest} loading={suggesting} className="px-3!">
          Suggestions
        </Button>
      </div>
    </section>
  );
}
