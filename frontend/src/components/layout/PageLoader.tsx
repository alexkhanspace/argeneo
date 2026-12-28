import { cn } from '@/lib/cn';
import { LogoMark } from '@/components/ui/Logo';
import { Skeleton, SkeletonCard } from '@/components/ui/Skeleton';

export interface PageLoaderProps {
  /** full (défaut) = plein écran avec logo animé ; inline = squelette de page (dans AppShell). */
  variant?: 'full' | 'inline';
  /** Texte sous le logo (variante full). */
  label?: string;
  className?: string;
}

/** Chargement élégant : logo qui respire (plein écran) ou squelette de page. Apparition légèrement différée. */
export function PageLoader({ variant = 'full', label = 'Chargement…', className }: PageLoaderProps) {
  if (variant === 'inline') {
    return (
      <div role="status" aria-label={label} className={cn('animate-[k-pop-in_0.3s_ease-out_0.15s_both]', className)}>
        <div className="mb-8 flex flex-col gap-3">
          <Skeleton shape="text" className="h-3 w-24" />
          <Skeleton className="h-9 w-64 max-w-full rounded-xl" />
          <Skeleton shape="text" className="w-48 max-w-full" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SkeletonCard />
          <SkeletonCard className="hidden sm:block" />
          <SkeletonCard className="hidden lg:block" />
        </div>
        <span className="sr-only">{label}</span>
      </div>
    );
  }
  return (
    <div role="status" className={cn('fixed inset-0 z-[60] flex flex-col items-center justify-center bg-canvas', className)}>
      <div className="flex animate-[k-pop-in_0.4s_ease-out_0.12s_both] flex-col items-center">
        <div className="relative">
          <span className="absolute inset-0 animate-ping rounded-[22px] bg-tomato/25 [animation-duration:1.8s]" aria-hidden="true" />
          <LogoMark size={72} className="relative drop-shadow-[0_12px_24px_rgb(212_66_43/0.35)]" />
        </div>
        <p className="mt-6 font-display text-2xl font-semibold tracking-[-0.02em] text-ink">
          K<span className="text-tomato">o</span>urses
        </p>
        <div className="mt-3 flex gap-1.5" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-1.5 animate-bounce rounded-full bg-tomato/70" style={{ animationDelay: `${i * 0.15}s` }} />
          ))}
        </div>
        <span className="sr-only">{label}</span>
      </div>
    </div>
  );
}
