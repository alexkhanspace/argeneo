import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { EventDto } from '@shared/api-types';
import { Card, Skeleton, toneSoft } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatTimeFr, relativeDayFr } from '@/lib/format';
import { EVENT_META } from '@/features/memory/meta';

export interface RecentActivityProps {
  events: EventDto[] | undefined;
  loading: boolean;
  error: boolean;
}

/** « Il y a 5 min », « il y a 2 h », sinon « hier à 18 h 30 », « lundi 28 déc. à 9 h 05 ». */
function whenText(iso: string, now = Date.now()): string {
  const diffMin = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (diffMin < 1) return 'à l’instant';
  if (diffMin < 60) return `il y a ${diffMin}\u00A0min`;
  const day = relativeDayFr(iso);
  if (day === 'aujourd’hui') return `il y a ${Math.round(diffMin / 60)}\u00A0h`;
  return `${day} à ${formatTimeFr(iso)}`;
}

/** Les trois derniers événements du journal du foyer. */
export function RecentActivity({ events, loading, error }: RecentActivityProps) {
  const list = (events ?? []).slice(0, 3);
  return (
    <Card padding="none" className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
        <h2 className="font-display text-xl leading-tight font-semibold tracking-[-0.015em] text-ink">Dernière activité</h2>
        <Link
          to="/historique"
          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-tomato-ink transition-colors hover:bg-tomato-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Historique
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
      {loading ? (
        <div className="flex flex-col gap-4 p-4 sm:p-5" aria-hidden="true">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton shape="circle" className="size-10" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton shape="text" className="w-4/5" />
                <Skeleton shape="text" className="w-1/4" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <p className="p-4 text-sm text-ink-soft sm:p-5">Le journal est injoignable pour le moment.</p>
      ) : list.length === 0 ? (
        <p className="p-4 text-sm text-ink-soft sm:p-5">Rien encore : vos menus, courses et repas cuisinés apparaîtront ici.</p>
      ) : (
        <ol className="relative flex flex-col gap-1 p-2 sm:p-3">
          {list.map((e) => {
            const meta = EVENT_META[e.type];
            return (
              <li key={e.id} className="flex items-start gap-3 rounded-2xl px-2 py-2">
                <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full text-lg leading-none', meta ? toneSoft[meta.tone] : toneSoft.neutral)} aria-hidden="true">
                  {meta?.emoji ?? '•'}
                </span>
                <span className="min-w-0 flex-1 pt-0.5">
                  <span className="block text-[15px] leading-snug text-ink">{e.summary}</span>
                  <span className="mt-0.5 block text-xs text-ink-soft">
                    <span className="sr-only">{meta?.label ?? 'Événement'}, </span>
                    {whenText(e.createdAt)}
                    {e.userName ? ` · ${e.userName}` : ''}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
