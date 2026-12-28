import { useMemo } from 'react';
import type { RayonCode } from '@shared/api-types';
import { useCatalogStats } from '@/api/queries/catalog';
import { useReference } from '@/api/queries/reference';
import { Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { plural } from '@/lib/format';
import { formatCount } from './format';

/** Grille des rayons (point d'entrée du catalogue quand aucune recherche n'est saisie). */
export function RayonTiles({ food, onSelect, className }: { food?: boolean; onSelect: (r: RayonCode) => void; className?: string }) {
  const { data: ref } = useReference();
  const stats = useCatalogStats();
  const tiles = useMemo(() => {
    const counts = new Map((stats.data?.byRayon ?? []).map((r) => [r.rayon, r.count]));
    return [...(ref?.rayons ?? [])]
      .sort((a, b) => a.order - b.order)
      .filter((r) => (food === undefined || r.isFood === food) && (counts.get(r.code) ?? 0) > 0)
      .map((r) => ({ ...r, count: counts.get(r.code) ?? 0 }));
  }, [ref, stats.data, food]);

  if (!ref || stats.isPending) {
    return (
      <div className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5', className)} aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <Skeleton key={i} className="h-24 rounded-3xl" />
        ))}
      </div>
    );
  }
  if (!tiles.length) return null;

  return (
    <ul className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5', className)} aria-label="Rayons du catalogue">
      {tiles.map((r) => (
        <li key={r.code}>
          <button
            type="button"
            onClick={() => onSelect(r.code)}
            className="group relative flex h-full min-h-24 w-full items-center gap-3 overflow-hidden rounded-3xl border border-line/70 p-3.5 text-left shadow-soft transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-lift active:scale-[0.98]"
            style={{ background: `linear-gradient(140deg, color-mix(in oklab, ${r.color} 12%, var(--color-surface)), color-mix(in oklab, ${r.color} 26%, var(--color-surface)))` }}
          >
            <span className="text-[34px] leading-none drop-shadow-[0_4px_8px_rgb(74_46_24/0.18)] transition-transform duration-200 group-hover:scale-110 group-hover:rotate-[-6deg]" aria-hidden="true">
              {r.emoji}
            </span>
            <span className="min-w-0">
              <span className="block text-sm leading-tight font-semibold break-words hyphens-auto text-ink">{r.label}</span>
              <span className="tabular mt-1 block text-xs text-ink-soft">
                {formatCount(r.count)} {plural(r.count, 'produit', 'produits')}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
