import { Chip } from '@/components/ui';
import { cn } from '@/lib/cn';

/**
 * Puces de consignes prêtes à l'emploi sous le champ « Consignes » du dialogue de génération.
 * Un clic ajoute la phrase au texte (séparée par une virgule) ; un second clic la retire.
 * Toutes ces phrases sont comprises par le planificateur (backend/src/modules/weeks/constraints.ts),
 * avec ou sans l'assistant IA.
 */

export interface InstructionChipDef {
  emoji: string;
  text: string;
}

export const INSTRUCTION_CHIPS: InstructionChipDef[] = [
  { emoji: '🥩', text: 'Viande à chaque repas' },
  { emoji: '🐟', text: 'Poisson le vendredi' },
  { emoji: '🥗', text: 'Végétarien le lundi' },
  { emoji: '⚡', text: 'Rapide en semaine' },
  { emoji: '🍲', text: 'Soupe le soir' },
  { emoji: '💰', text: 'Petit budget' },
  { emoji: '🥕', text: 'Plus de légumes' },
  { emoji: '🧀', text: 'Raclette samedi soir' },
  { emoji: '🍝', text: 'Pas de pâtes deux jours de suite' },
];

/** Comparaison sans casse ni accents (« vegetarien » = « Végétarien »). */
export function normInstruction(s: string): string {
  return s
    .toLocaleLowerCase('fr-FR')
    .replace(/œ/g, 'oe')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasInstruction(value: string, phrase: string): boolean {
  return normInstruction(value).includes(normInstruction(phrase));
}

/** Ajoute la phrase (« …, viande à chaque repas ») ou la retire si elle y est déjà. */
export function toggleInstruction(value: string, phrase: string): string {
  const target = normInstruction(phrase);
  if (hasInstruction(value, phrase)) {
    const kept = value
      .split(/\s*[,;.\n]\s*/)
      .map((p) => p.trim())
      .filter((p) => p && !normInstruction(p).includes(target));
    if (!kept.length) return '';
    const text = kept.join(', ');
    return text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1);
  }
  const t = value.trim().replace(/[.;,]+$/, '');
  return t ? `${t}, ${phrase.charAt(0).toLocaleLowerCase('fr-FR')}${phrase.slice(1)}` : phrase;
}

export interface InstructionChipsProps {
  value: string;
  onChange: (next: string) => void;
  /** Longueur maximale du texte (le champ en a une) : une puce qui dépasserait est désactivée. */
  maxLength?: number;
  className?: string;
}

export function InstructionChips({ value, onChange, maxLength = 1000, className }: InstructionChipsProps) {
  return (
    <div
      className={cn('no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0', className)}
      role="group"
      aria-label="Consignes toutes prêtes"
    >
      {INSTRUCTION_CHIPS.map((c) => {
        const used = hasInstruction(value, c.text);
        const next = used ? null : toggleInstruction(value, c.text);
        return (
          <Chip
            key={c.text}
            size="sm"
            tone="saffron"
            icon={used ? '✓' : c.emoji}
            selected={used}
            disabled={!used && next != null && next.length > maxLength}
            onClick={() => onChange(toggleInstruction(value, c.text))}
            aria-label={used ? `Retirer la consigne « ${c.text} »` : `Ajouter la consigne « ${c.text} »`}
          >
            {c.text}
          </Chip>
        );
      })}
    </div>
  );
}
