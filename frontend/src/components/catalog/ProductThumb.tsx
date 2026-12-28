import { useEffect, useState, type CSSProperties } from 'react';
import type { ProductSummary } from '@shared/api-types';
import { useRefMaps } from '@/api/queries/reference';
import { cn } from '@/lib/cn';
import { foodEmojiFor } from '@/lib/visual';

/** URL d'images en échec (pas de nouvel essai pendant la session : évite les clignotements). */
const failedImages = new Set<string>();

const FALLBACK_COLOR = '#99A3A4';

export interface ProductImageProps {
  product: Pick<ProductSummary, 'label' | 'imageUrl' | 'rayon'>;
  /** Dimensions, arrondi, ombre… (le composant remplit la boîte donnée). */
  className?: string;
  /** Taille de l'emoji de repli (défaut : proportionnelle à la boîte). */
  emojiClassName?: string;
  /** Texte alternatif de la photo ; vide (défaut) = décoratif (le libellé est affiché à côté). */
  alt?: string;
  /** Chargement immédiat (photo principale d'une page). */
  eager?: boolean;
}

/**
 * Visuel d'un produit remplissant sa boîte : photo « contenue » sur fond blanc, ou, à défaut
 * (pas d'URL, chargement en cours ou en échec), emoji du produit / du rayon sur la couleur du rayon.
 */
export function ProductImage({ product, className, emojiClassName, alt = '', eager }: ProductImageProps) {
  const { rayon } = useRefMaps();
  const ref = rayon(product.rayon);
  const color = ref?.color ?? FALLBACK_COLOR;
  const emoji = foodEmojiFor(product.label, ref?.emoji ?? '🛒');
  const url = product.imageUrl && !failedImages.has(product.imageUrl) ? product.imageUrl : null;
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loading');

  useEffect(() => {
    setState('loading');
  }, [url]);

  const style: CSSProperties = {
    background: `linear-gradient(145deg, color-mix(in oklab, ${color} 16%, var(--color-surface)), color-mix(in oklab, ${color} 34%, var(--color-surface)))`,
    containerType: emojiClassName ? undefined : 'size',
  };
  const showPhoto = url !== null && state !== 'error';
  const loaded = showPhoto && state === 'loaded';

  return (
    <div
      className={cn('relative isolate shrink-0 overflow-hidden select-none', className)}
      style={style}
      role={alt && !loaded ? 'img' : undefined}
      aria-label={alt && !loaded ? alt : undefined}
      aria-hidden={alt ? undefined : true}
    >
      <span className={cn('absolute inset-0 flex items-center justify-center transition-opacity duration-200', loaded && 'opacity-0')} aria-hidden="true">
        <span className={cn('leading-none drop-shadow-[0_4px_8px_rgb(74_46_24/0.2)]', emojiClassName ?? 'text-[length:clamp(1.25rem,42cqmin,6rem)]')}>{emoji}</span>
      </span>
      {showPhoto && (
        <span className={cn('absolute inset-0 bg-white transition-opacity duration-200', loaded ? 'opacity-100' : 'opacity-0')}>
          <img
            src={url}
            alt={alt}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            className="size-full object-contain p-[9%]"
            onLoad={() => setState('loaded')}
            onError={() => {
              failedImages.add(url);
              setState('error');
            }}
          />
        </span>
      )}
      <span className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-black/5 ring-inset dark:ring-white/5" aria-hidden="true" />
    </div>
  );
}

/** Vignette produit (photo ou emoji du rayon en repli) — utilisée par les listes de courses, recettes, placard… */
export interface ProductThumbProps {
  product: Pick<ProductSummary, 'label' | 'imageUrl' | 'rayon'>;
  size?: 'sm' | 'md' | 'lg';
  /** Marges, ombre, anneau… (la taille est fixée par `size`). */
  className?: string;
}

const THUMB_SIZES = {
  sm: { box: 'size-10 rounded-xl', emoji: 'text-xl' },
  md: { box: 'size-14 rounded-2xl', emoji: 'text-[28px]' },
  lg: { box: 'size-24 rounded-3xl', emoji: 'text-5xl' },
} as const;

/**
 * Vignette carrée d'un produit :
 *   <ProductThumb product={item.product} size="sm" />
 * sm = 40 px, md = 56 px, lg = 96 px. Photo chargée à la demande (lazy), repli emoji sur la couleur du rayon.
 */
export function ProductThumb({ product, size = 'md', className }: ProductThumbProps) {
  const s = THUMB_SIZES[size];
  return <ProductImage product={product} className={cn(s.box, className)} emojiClassName={s.emoji} />;
}
