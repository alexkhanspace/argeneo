/** Tons de couleur partagés par les composants (badges, puces, icônes, jauges). */
export type Tone = 'neutral' | 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine' | 'danger';

/** Fond teinté + texte teinté (AA). */
export const toneSoft: Record<Tone, string> = {
  neutral: 'bg-surface-3 text-ink-soft',
  tomato: 'bg-tomato-soft text-tomato-ink',
  basil: 'bg-basil-soft text-basil-ink',
  saffron: 'bg-saffron-soft text-saffron-ink',
  blueberry: 'bg-blueberry-soft text-blueberry-ink',
  aubergine: 'bg-aubergine-soft text-aubergine-ink',
  danger: 'bg-danger-soft text-danger-ink',
};

/** Aplat plein + texte contrasté (AA). */
export const toneSolid: Record<Tone, string> = {
  neutral: 'bg-ink text-canvas',
  tomato: 'bg-tomato-strong text-white',
  basil: 'bg-basil-strong text-white',
  saffron: 'bg-saffron-strong text-[#2b2118]',
  blueberry: 'bg-blueberry-strong text-white',
  aubergine: 'bg-aubergine-strong text-white',
  danger: 'bg-danger-strong text-white',
};

/** Texte/icône teinté seul. */
export const toneText: Record<Tone, string> = {
  neutral: 'text-ink-soft',
  tomato: 'text-tomato-ink',
  basil: 'text-basil-ink',
  saffron: 'text-saffron-ink',
  blueberry: 'text-blueberry-ink',
  aubergine: 'text-aubergine-ink',
  danger: 'text-danger-ink',
};

/** Contour teinté. */
export const toneBorder: Record<Tone, string> = {
  neutral: 'border-line-strong',
  tomato: 'border-tomato/35',
  basil: 'border-basil/35',
  saffron: 'border-saffron/45',
  blueberry: 'border-blueberry/35',
  aubergine: 'border-aubergine/35',
  danger: 'border-danger/35',
};

/** Couleur CSS (variable) d'un ton, pour les SVG (jauges, anneaux). */
export const toneVar: Record<Tone, string> = {
  neutral: 'var(--color-ink-soft)',
  tomato: 'var(--color-tomato)',
  basil: 'var(--color-basil)',
  saffron: 'var(--color-saffron)',
  blueberry: 'var(--color-blueberry)',
  aubergine: 'var(--color-aubergine)',
  danger: 'var(--color-danger)',
};
