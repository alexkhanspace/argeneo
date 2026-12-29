import type { ProductSummary } from '@shared/api-types';
import { PromoBadge } from '@/components/catalog/PromoBadge';
import { useRefMaps } from '@/api/queries/reference';
import { ProductImage } from '@/components/catalog/ProductThumb';
import { QualityBadges } from '@/components/catalog/QualityBadges';
import { Badge, CardLink, Price, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatPack, formatProductUnitPrice } from './format';

/** Carte d'un produit dans la grille du catalogue (lien vers sa fiche). */
export function ProductCard({ product, className }: { product: ProductSummary; className?: string }) {
  const { rayon } = useRefMaps();
  const r = rayon(product.rayon);
  const pack = formatPack(product);
  const unit = formatProductUnitPrice(product);
  return (
    <CardLink to={`/catalogue/${product.id}`} padding="none" className={cn('group flex flex-col overflow-hidden', !product.available && 'opacity-70', className)} aria-label={product.label}>
      <div className="relative">
        <ProductImage product={product} className="aspect-square w-full rounded-t-3xl" />
        <div className="absolute top-2 left-2 flex flex-col items-start gap-1">
          {product.custom && (
            <Badge tone="aubergine" variant="solid" icon="🏡">
              Perso
            </Badge>
          )}
          {product.priceIsEstimate && (
            <Badge tone="saffron" variant="solid">
              Prix indicatif
            </Badge>
          )}
          {!product.available && (
            <Badge tone="neutral" variant="solid">
              Indisponible
            </Badge>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3 sm:p-3.5">
        {r && (
          <span className="truncate text-[11px] font-bold tracking-[0.06em] text-ink-soft uppercase">
            <span aria-hidden="true">{r.emoji}</span> {r.label}
          </span>
        )}
        <h3 className="line-clamp-2 min-h-[2.5em] text-sm leading-[1.25] font-semibold text-ink group-hover:text-tomato-ink">{product.label}</h3>
        <QualityBadges quality={product.quality} size="xs" max={3} />
        <div className="mt-auto flex items-end justify-between gap-2 pt-1">
          <div className="min-w-0">
            <Price cents={product.effectivePriceCents ?? product.priceCents} size="lg" empty="Prix ?" />
            {product.promo?.active && <PromoBadge promo={product.promo} size="sm" className="mt-0.5" />}
            {pack && <div className="tabular truncate text-xs text-ink-soft">{pack}</div>}
          </div>
          {unit && <span className="tabular shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-ink-soft">{unit}</span>}
        </div>
      </div>
    </CardLink>
  );
}

export function ProductCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-3xl border border-line/70 bg-surface" aria-hidden="true">
      <Skeleton className="aspect-square w-full rounded-none" />
      <div className="flex flex-col gap-2 p-3.5">
        <Skeleton shape="text" className="w-1/3" />
        <Skeleton shape="text" className="h-4 w-11/12" />
        <Skeleton shape="text" className="h-4 w-2/3" />
        <Skeleton shape="text" className="mt-2 h-5 w-1/3" />
      </div>
    </div>
  );
}
