import type { ProductSummary } from '@shared/api-types';

/** Vignette produit (photo ou emoji du rayon en repli) — STUB, propriétaire : agent catalog. */
export interface ProductThumbProps {
  product: Pick<ProductSummary, 'label' | 'imageUrl' | 'rayon'>;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}
export function ProductThumb(_props: ProductThumbProps) {
  return null;
}
