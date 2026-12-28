import type { ReactNode } from 'react';
import { BookOpen, Mic, PenLine } from 'lucide-react';
import { Blob } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { AddRecipeAction } from './AddRecipeFlows';

interface ActionTile {
  action: AddRecipeAction;
  title: string;
  text: string;
  icon: ReactNode;
  emoji: string;
  tone: string;
}

const TILES: ActionTile[] = [
  {
    action: 'dictate',
    title: 'Dicter une recette',
    text: '«\u00A0Le gratin de mamie\u00A0: pommes de terre, crème, une heure au four…\u00A0» Kourses met tout en forme.',
    icon: <Mic />,
    emoji: '🎙️',
    tone: 'bg-tomato-soft text-tomato-ink',
  },
  {
    action: 'starter',
    title: 'Pack de démarrage',
    text: 'Seize grands classiques familiaux, chiffrés avec les prix Leclerc, pour commencer tout de suite.',
    icon: <BookOpen />,
    emoji: '📚',
    tone: 'bg-blueberry-soft text-blueberry-ink',
  },
  {
    action: 'manual',
    title: 'Saisir à la main',
    text: 'Ingrédients, étapes et temps\u00A0: collez une liste, elle est découpée ligne par ligne.',
    icon: <PenLine />,
    emoji: '✍️',
    tone: 'bg-basil-soft text-basil-ink',
  },
];

/** État vide engageant : illustration et trois façons de commencer le carnet. */
export function RecipesEmpty({ onAction, busy }: { onAction: (a: AddRecipeAction) => void; busy?: boolean }) {
  return (
    <div className="rounded-[32px] border border-line/70 bg-surface p-5 shadow-card sm:p-8">
      <div className="mx-auto flex max-w-xl flex-col items-center text-center">
        <div className="relative mb-5 flex size-40 items-center justify-center" aria-hidden="true">
          <Blob className="absolute inset-0 size-full" color="var(--color-saffron-soft)" seed="carnet-vide" />
          <Blob className="absolute -inset-4 size-[calc(100%+2rem)] rotate-45 opacity-60" color="var(--color-tomato-soft)" seed="carnet-vide-b" />
          <span className="relative text-[84px] leading-none drop-shadow-[0_10px_14px_rgb(74_46_24/0.2)] animate-float">📖</span>
          <span className="absolute -top-1 right-0 rotate-12 text-3xl animate-float [animation-delay:-2s]">🍝</span>
          <span className="absolute bottom-2 -left-2 -rotate-12 text-2xl animate-float [animation-delay:-4s]">🥕</span>
          <span className="absolute right-2 bottom-0 text-2xl animate-float [animation-delay:-1s]">🧀</span>
        </div>
        <h2 className="font-display text-[26px] leading-tight font-semibold tracking-[-0.015em] text-ink">Le carnet de recettes est vide</h2>
        <p className="mt-2 text-[15px] text-ink-soft">
          Vos plats de famille servent à composer les menus de la semaine et à chiffrer les courses. Commencez par ceux que vous faites le plus souvent.
        </p>
      </div>
      <ul className="mt-7 grid gap-3 sm:grid-cols-3">
        {TILES.map((t) => (
          <li key={t.action}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onAction(t.action)}
              className="group flex h-full w-full flex-col items-start gap-3 rounded-3xl border border-line/70 bg-surface-2 p-4 text-left transition-[transform,box-shadow,background-color] duration-200 hover:-translate-y-0.5 hover:bg-surface hover:shadow-lift active:translate-y-0 disabled:opacity-60"
            >
              <span className={cn('inline-flex size-12 items-center justify-center rounded-2xl text-2xl leading-none', t.tone)} aria-hidden="true">
                {t.emoji}
              </span>
              <span className="flex items-center gap-2 font-display text-lg leading-tight font-semibold text-ink [&_svg]:size-4 [&_svg]:text-ink-soft">
                {t.title}
                {t.icon}
              </span>
              <span className="text-sm leading-snug text-ink-soft">{t.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
