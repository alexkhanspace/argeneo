import { cn } from '@/lib/cn';
import { formatEuros } from '@/lib/format';

export interface PriceProps {
  cents: number | null | undefined;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Sans décimales (« 12 € »). */
  compact?: boolean;
  /** Décimales seulement si nécessaires. */
  auto?: boolean;
  /** Ancien prix barré affiché après. */
  previousCents?: number | null;
  /** Suffixe (« /pers. », « /kg »). */
  per?: string;
  /** Couleur du montant. */
  tone?: 'ink' | 'tomato' | 'basil' | 'soft';
  /** Texte si montant inconnu (défaut « — »). */
  empty?: string;
  className?: string;
}

const SIZES = { sm: 'text-sm', md: 'text-base', lg: 'text-xl', xl: 'text-3xl' } as const;
const TONES = { ink: 'text-ink', tomato: 'text-tomato-ink', basil: 'text-basil-ink', soft: 'text-ink-soft' } as const;

/** Montant stylé (Fraunces, chiffres tabulaires) : <Price cents={1250} per="/pers." />. */
export function Price({ cents, size = 'md', compact, auto, previousCents, per, tone = 'ink', empty, className }: PriceProps) {
  const unknown = cents === null || cents === undefined;
  return (
    <span className={cn('tabular inline-flex items-baseline gap-1.5 whitespace-nowrap', className)}>
      <span className={cn('font-display font-semibold tracking-[-0.01em]', SIZES[size], unknown ? 'text-ink-soft' : TONES[tone])}>
        {formatEuros(cents, { compact, auto, empty })}
        {per && !unknown && <span className="ml-0.5 font-sans text-[0.7em] font-semibold text-ink-soft">{per}</span>}
      </span>
      {previousCents !== undefined && previousCents !== null && previousCents !== cents && (
        <span className="text-[0.8em] text-ink-soft line-through decoration-1">
          <span className="sr-only">au lieu de </span>
          {formatEuros(previousCents, { compact, auto })}
        </span>
      )}
    </span>
  );
}
