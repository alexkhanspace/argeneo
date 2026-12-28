/** Champs denses de l'éditeur de recette (même apparence que les champs du design system, hauteur réduite). */
export const DENSE_FIELD =
  'min-w-0 rounded-xl border border-line-strong bg-surface text-[16px] text-ink shadow-[inset_0_1px_2px_rgb(74_46_24/0.04)] ' +
  'transition-[border-color,box-shadow] duration-150 placeholder:text-ink-faint hover:border-ink-faint/60 ' +
  'focus:border-tomato focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-tomato)_18%,transparent)] focus-visible:outline-none ' +
  'aria-[invalid=true]:border-danger';

/** Champ secondaire discret (précision d'un ingrédient). */
export const SOFT_FIELD =
  'min-w-0 rounded-lg border border-transparent bg-surface-2 text-[14px] text-ink placeholder:text-ink-faint transition-[border-color,box-shadow,background-color] duration-150 ' +
  'hover:border-line-strong focus:border-tomato focus:bg-surface focus:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-tomato)_18%,transparent)] focus-visible:outline-none';

/** Petite puce bascule (options d'un ingrédient). */
export function toggleChipClass(on: boolean, tone: 'saffron' | 'blueberry' = 'saffron'): string {
  const onCls = tone === 'saffron' ? 'border-saffron/50 bg-saffron-soft text-saffron-ink' : 'border-blueberry/40 bg-blueberry-soft text-blueberry-ink';
  return (
    "relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2 text-[12.5px] sm:px-2.5 font-semibold transition-colors after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] " +
    (on ? onCls : 'border-line-strong bg-surface text-ink-soft hover:bg-surface-2')
  );
}
