import { cn } from '@/lib/cn';

export interface SkeletonProps {
  className?: string;
  /** Forme : rect (défaut, arrondi), circle, text (ligne). */
  shape?: 'rect' | 'circle' | 'text';
}

/** Bloc de chargement animé. Dimensionner via className : <Skeleton className="h-40 w-full" />. */
export function Skeleton({ className, shape = 'rect' }: SkeletonProps) {
  return <div aria-hidden="true" className={cn('skeleton-shimmer', shape === 'circle' ? 'rounded-full' : shape === 'text' ? 'h-3.5 rounded-full' : 'rounded-2xl', className)} />;
}

/** Plusieurs lignes de texte factices (la dernière plus courte). */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2.5', className)} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} shape="text" className={i === lines - 1 && lines > 1 ? 'w-3/5' : 'w-full'} />
      ))}
    </div>
  );
}

/** Carte factice (visuel + deux lignes) pour les grilles en chargement. */
export function SkeletonCard({ className, media = true }: { className?: string; media?: boolean }) {
  return (
    <div className={cn('overflow-hidden rounded-3xl border border-line/70 bg-surface p-3', className)} aria-hidden="true">
      {media && <Skeleton className="aspect-[4/3] w-full rounded-2xl" />}
      <div className="flex flex-col gap-2 px-1 pt-3 pb-1">
        <Skeleton shape="text" className="h-4 w-4/5" />
        <Skeleton shape="text" className="w-2/5" />
      </div>
    </div>
  );
}
