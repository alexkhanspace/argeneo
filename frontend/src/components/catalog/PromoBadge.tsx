import type { ReactNode } from 'react';
import { Sparkles, Tag, Ticket } from 'lucide-react';
import type { ProductPromo } from '@shared/api-types';
import { Badge } from '@/components/ui/Badge';
import type { Tone } from '@/components/ui/tones';
import { formatDateFr, formatEuros, formatNumber, NBSP } from '@/lib/format';

export interface PromoBadgeProps {
  /** Promotion du produit (ProductSummary.promo) ; rien n'est affiché si elle est absente ou inactive. */
  promo: ProductPromo | null | undefined;
  size?: 'sm' | 'md';
  className?: string;
}

const MINUS = '\u2212';

function pct(n: number): string {
  return `${formatNumber(Math.round(n), 0)}${NBSP}%`;
}

/** Remise affichable (≥ 1 %), sinon null. */
function discount(promo: ProductPromo): number | null {
  return promo.discountPct != null && promo.discountPct >= 1 ? promo.discountPct : null;
}

/** Texte court de la pastille : « −34 % », « −30 % dès 2 », « 20 % en ticket », « Mis en avant », « Promo ». */
export function promoBadgeText(promo: ProductPromo): string {
  const d = discount(promo);
  switch (promo.kind) {
    case 'instant_discount':
    case 'price_cut': {
      if (d == null) return 'Promo';
      const min = promo.kind === 'instant_discount' && (promo.minQuantity ?? 1) > 1 ? ` dès ${promo.minQuantity}` : '';
      return `${MINUS}${pct(d)}${min}`;
    }
    case 'loyalty':
      if (promo.ticketCents != null) return `${formatEuros(promo.ticketCents, { auto: true })} en ticket`;
      return d != null ? `${pct(d)} en ticket` : 'Ticket E.Leclerc';
    case 'highlight':
      return 'Mis en avant';
    default:
      return 'Promo';
  }
}

/** Description complète (title / aria-label) : « Remise immédiate de 34 % jusqu'au 10 janv. ». */
export function promoDescription(promo: ProductPromo): string {
  const d = discount(promo);
  let head: string;
  switch (promo.kind) {
    case 'instant_discount': {
      const min = (promo.minQuantity ?? 1) > 1 ? ` dès ${promo.minQuantity} achetés` : '';
      head = d != null ? `Remise immédiate de ${pct(d)}${min}` : `Remise immédiate en caisse${min}`;
      if (promo.effectivePriceCents != null) head += ` (${formatEuros(promo.effectivePriceCents)} l’unité)`;
      break;
    }
    case 'price_cut':
      head = d != null ? `Prix baissé de ${pct(d)}` : 'Prix baissé';
      if (promo.regularPriceCents != null) head += ` (au lieu de ${formatEuros(promo.regularPriceCents)})`;
      break;
    case 'loyalty':
      head =
        promo.ticketCents != null
          ? `${formatEuros(promo.ticketCents, { auto: true })} crédités sur la carte E.Leclerc`
          : d != null
            ? `${pct(d)} crédités sur la carte E.Leclerc`
            : 'Avantage crédité sur la carte E.Leclerc';
      break;
    case 'highlight':
      head = promo.benefit ? `Produit mis en avant : ${promo.benefit}` : 'Produit mis en avant';
      break;
    default:
      head = promo.benefit ?? 'Promotion';
  }
  return promo.endsOn ? `${head} jusqu’au ${formatDateFr(promo.endsOn, 'short')}` : head;
}

const STYLE: Record<ProductPromo['kind'], { tone: Tone; variant: 'solid' | 'soft'; icon?: ReactNode }> = {
  instant_discount: { tone: 'tomato', variant: 'solid' },
  price_cut: { tone: 'tomato', variant: 'solid' },
  loyalty: { tone: 'saffron', variant: 'soft', icon: <Ticket aria-hidden="true" /> },
  highlight: { tone: 'saffron', variant: 'soft', icon: <Sparkles aria-hidden="true" /> },
  other: { tone: 'tomato', variant: 'soft', icon: <Tag aria-hidden="true" /> },
};

/**
 * Pastille de promotion Leclerc (promotion active uniquement) :
 *   <PromoBadge promo={product.promo} />            -> « −34 % » (tomate), « 20 % en ticket » (safran)…
 *   <PromoBadge promo={product.promo} size="md" />
 * Tomate pleine pour une remise (baisse de prix, remise immédiate), safran pour le ticket
 * E.Leclerc et la mise en avant. Description complète au survol et pour les lecteurs d'écran.
 */
export function PromoBadge({ promo, size = 'sm', className }: PromoBadgeProps) {
  if (!promo?.active) return null;
  const style = STYLE[promo.kind] ?? STYLE.other;
  const label = promoDescription(promo);
  return (
    <Badge
      tone={style.tone}
      variant={style.variant}
      size={size}
      icon={style.icon}
      role="img"
      aria-label={label}
      title={label}
      className={className}
    >
      {promoBadgeText(promo)}
    </Badge>
  );
}
