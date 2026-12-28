import type { ProductSummary } from '@shared/api-types';
import { Badge } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatPack, formatProductUnitPrice } from './format';

/** « 500 g · 3,45 €/kg » (contenance et prix unitaire connus). */
export function productMetaText(p: ProductSummary): string {
  return [formatPack(p), formatProductUnitPrice(p)].filter(Boolean).join(' · ');
}

/** Pastilles d'état d'un produit : produit perso, prix indicatif, indisponible. */
export function ProductBadges({ product, className }: { product: ProductSummary; className?: string }) {
  const badges = [
    product.custom && (
      <Badge key="perso" tone="aubergine" icon="🏡">
        Perso
      </Badge>
    ),
    product.priceIsEstimate && (
      <Badge key="estimate" tone="saffron" icon="≈">
        Prix indicatif
      </Badge>
    ),
    !product.available && (
      <Badge key="off" tone="neutral">
        Indisponible
      </Badge>
    ),
  ].filter(Boolean);
  if (!badges.length) return null;
  return <div className={cn('flex flex-wrap gap-1', className)}>{badges}</div>;
}

const NUTRI_COLORS: Record<string, { bg: string; fg: string }> = {
  a: { bg: '#038141', fg: '#ffffff' },
  b: { bg: '#85BB2F', fg: '#1b2a0a' },
  c: { bg: '#FECB02', fg: '#2b2118' },
  d: { bg: '#EE8100', fg: '#2b1a05' },
  e: { bg: '#E63E11', fg: '#ffffff' },
};

/** Échelle Nutri-Score A → E, la note du produit agrandie. */
export function NutriScore({ grade, size = 'md' }: { grade: string; size?: 'sm' | 'md' }) {
  const g = grade.trim().toLowerCase();
  if (!NUTRI_COLORS[g]) return null;
  return (
    <div role="img" aria-label={`Nutri-Score ${g.toUpperCase()}`} className={cn('inline-flex items-center gap-0.5 rounded-xl bg-surface-3 p-1', size === 'sm' && 'gap-px rounded-lg p-0.5')}>
      {(['a', 'b', 'c', 'd', 'e'] as const).map((letter) => {
        const active = letter === g;
        const c = NUTRI_COLORS[letter];
        return (
          <span
            key={letter}
            aria-hidden="true"
            className={cn(
              'inline-flex items-center justify-center font-display font-bold uppercase transition-transform',
              size === 'sm' ? 'h-5 w-4 rounded text-[11px]' : 'h-8 w-7 rounded-lg text-sm',
              active && (size === 'sm' ? 'h-6 w-5 text-[13px] shadow-soft' : 'h-10 w-9 text-lg shadow-soft'),
              !active && 'opacity-55',
            )}
            style={{ background: c.bg, color: c.fg }}
          >
            {letter}
          </span>
        );
      })}
    </div>
  );
}
