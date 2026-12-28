import type { CSSProperties, ReactNode } from 'react';
import { Blob, LogoMark } from '@/components/ui';
import { cn } from '@/lib/cn';

/** Assiettes du collage : emoji, position (%), diamètre (px), rotation, décalage d'animation. */
const PLATES: { e: string; x: number; y: number; s: number; r: number; d: number }[] = [
  { e: '🍝', x: 6, y: 34, s: 112, r: -8, d: 0 },
  { e: '🥕', x: 34, y: 4, s: 70, r: 14, d: -1.6 },
  { e: '🍅', x: 70, y: 10, s: 88, r: -6, d: -3.1 },
  { e: '🥖', x: 40, y: 56, s: 82, r: 20, d: -2.2 },
  { e: '🧀', x: 72, y: 56, s: 96, r: -14, d: -4.2 },
  { e: '🥦', x: 2, y: 2, s: 58, r: 10, d: -2.7 },
  { e: '🍋', x: 90, y: 38, s: 54, r: 8, d: -1.1 },
  { e: '🥐', x: 20, y: 80, s: 64, r: -12, d: -3.6 },
  { e: '🍓', x: 58, y: 34, s: 50, r: 6, d: -0.6 },
];

function Plate({ e, x, y, s, r, d }: (typeof PLATES)[number]) {
  return (
    <span
      className="absolute flex animate-float items-center justify-center rounded-full bg-[#fff8f1] shadow-[0_18px_40px_-14px_rgb(80_20_8/0.55),inset_0_-6px_0_rgb(74_46_24/0.06)] ring-[6px] ring-white/25"
      style={{ left: `${x}%`, top: `${y}%`, width: s, height: s, fontSize: s * 0.5, animationDelay: `${d}s`, '--k-rotate': `${r}deg` } as CSSProperties}
    >
      <span className="leading-none drop-shadow-[0_4px_6px_rgb(74_46_24/0.25)]">{e}</span>
    </span>
  );
}

/** Marque Kourses en crème (sur le fond tomate). */
export function BrandOnTomato({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)} role="img" aria-label="Kourses">
      <LogoMark size={40} className="rounded-[12px] shadow-[0_6px_18px_-6px_rgb(80_20_8/0.6)] ring-2 ring-white/70" />
      <span className="font-display text-[26px] leading-none font-semibold tracking-[-0.02em] text-[#fff8f1]" aria-hidden="true">
        K<span className="text-saffron">o</span>urses
      </span>
    </span>
  );
}

// Fond assez soutenu pour un texte crème AA (≈ tomato-strong) ; reflets safran loin du texte.
const PANEL_BG =
  'radial-gradient(80% 55% at 100% 0%, rgb(255 196 90 / 0.45) 0%, transparent 60%), radial-gradient(70% 45% at 0% 100%, rgb(255 150 110 / 0.35) 0%, transparent 65%), linear-gradient(165deg, #D9472F 0%, #D0402A 45%, #B3311D 100%)';

export interface FoodCollagePanelProps {
  /** Accroche (titre Fraunces). */
  title?: ReactNode;
  /** Texte sous l'accroche. */
  description?: ReactNode;
  /** Puces d'arguments (desktop). */
  highlights?: { emoji: string; label: string }[];
  className?: string;
}

const DEFAULT_TITLE = (
  <>
    Fini le <span className="whitespace-nowrap">casse-tête</span> du «&nbsp;on mange quoi&nbsp;?&nbsp;»
  </>
);

/**
 * Panneau illustré des écrans d'accueil : fond tomate, collage d'assiettes animées et accroche.
 * Plein écran à gauche sur ordinateur (lg), bandeau compact en haut sur mobile.
 */
export function FoodCollagePanel({
  title = DEFAULT_TITLE,
  description = 'Les menus de la semaine, la liste de courses chiffrée aux prix Leclerc et un budget tenu, pour toute la famille.',
  highlights = [
    { emoji: '🗓️', label: 'Menus en un geste' },
    { emoji: '🛒', label: 'Courses chiffrées' },
    { emoji: '💶', label: 'Budget maîtrisé' },
  ],
  className,
}: FoodCollagePanelProps) {
  return (
    <aside className={cn('relative isolate overflow-hidden text-[#fff8f1]', className)} style={{ background: PANEL_BG }}>
      <Blob className="absolute -top-28 -right-24 -z-10 hidden size-[26rem] opacity-25 lg:block" color="#FFD37A" seed="login-a" />
      <Blob className="absolute -bottom-32 -left-24 -z-10 size-[30rem] opacity-20" color="#ffffff" seed="login-b" />
      <span className="bg-grain absolute inset-0 -z-10 opacity-30 mix-blend-multiply" aria-hidden="true" />

      {/* Mobile : bandeau compact (emojis groupés à droite du logo, accroche pleine largeur) */}
      <div className="relative px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-14 lg:hidden">
        <div className="flex items-center justify-between">
          <BrandOnTomato />
          <span className="relative mr-1 h-12 w-28 shrink-0" aria-hidden="true">
            <span className="absolute top-0 right-0 rotate-[-10deg] animate-float text-[40px] leading-none drop-shadow-lg [animation-delay:-2.5s]">🍝</span>
            <span className="absolute top-1 right-12 rotate-12 animate-float text-[28px] leading-none drop-shadow-lg">🥕</span>
            <span className="absolute top-7 right-[4.6rem] rotate-6 animate-float text-[22px] leading-none drop-shadow-lg [animation-delay:-4s]">🍅</span>
          </span>
        </div>
        <p className="mt-6 font-display text-[30px] leading-[1.08] font-semibold tracking-[-0.02em] text-balance [font-variation-settings:'SOFT'_100]">{title}</p>
      </div>

      {/* Ordinateur : panneau complet */}
      <div className="relative hidden h-full min-h-dvh flex-col gap-8 px-12 py-10 lg:flex xl:px-16">
        <BrandOnTomato />
        <div className="mt-12 max-w-xl">
          <h2 className="font-display text-[46px] leading-[1.04] font-semibold tracking-[-0.03em] text-balance [font-variation-settings:'SOFT'_100] xl:text-[56px]">{title}</h2>
          <p className="mt-5 max-w-md text-[17px] leading-relaxed text-[#fff8f1]/90">{description}</p>
          <ul className="mt-7 flex flex-wrap gap-2">
            {highlights.map((h) => (
              <li key={h.label} className="inline-flex h-10 items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-semibold ring-1 ring-white/25 backdrop-blur-sm">
                <span aria-hidden="true">{h.emoji}</span>
                {h.label}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mt-auto h-[clamp(200px,32vh,340px)] w-full max-w-xl shrink-0 [@media(max-height:760px)]:hidden" aria-hidden="true">
          {PLATES.map((p) => (
            <Plate key={p.e} {...p} />
          ))}
        </div>
      </div>
    </aside>
  );
}
