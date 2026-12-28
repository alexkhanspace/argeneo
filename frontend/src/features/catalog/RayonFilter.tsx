import { useMemo } from 'react';
import { Store } from 'lucide-react';
import type { RayonCode } from '@shared/api-types';
import { useCatalogStats } from '@/api/queries/catalog';
import { useReference } from '@/api/queries/reference';
import { Chip } from '@/components/ui';
import { cn } from '@/lib/cn';

/** Puces de rayons (défilement horizontal) ; les rayons vides du catalogue sont masqués. */
export function RayonFilter({ value, onChange, food, className, counts }: { value: RayonCode | null; onChange: (r: RayonCode | null) => void; food?: boolean; className?: string; counts?: boolean }) {
  const { data: ref } = useReference();
  const stats = useCatalogStats();
  const countBy = useMemo(() => new Map((stats.data?.byRayon ?? []).map((r) => [r.rayon, r.count])), [stats.data]);
  const rayons = useMemo(() => {
    const all = [...(ref?.rayons ?? [])].sort((a, b) => a.order - b.order);
    return all.filter((r) => (food === undefined || r.isFood === food) && (!stats.data || (countBy.get(r.code) ?? 0) > 0 || r.code === value));
  }, [ref, food, stats.data, countBy, value]);
  if (!rayons.length) return null;
  return (
    <div className={cn('flex gap-2 overflow-x-auto py-0.5', className)} role="group" aria-label="Filtrer par rayon">
      <Chip size="sm" selected={value === null} onClick={() => onChange(null)} icon={<Store />}>
        Tous
      </Chip>
      {rayons.map((r) => (
        <Chip key={r.code} size="sm" selected={value === r.code} onClick={() => onChange(value === r.code ? null : r.code)} icon={r.emoji} count={counts ? countBy.get(r.code) : undefined}>
          {r.label}
        </Chip>
      ))}
    </div>
  );
}
