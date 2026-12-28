import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { EventDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useHistory } from '@/api/queries/memory';
import { Button, Card, Chip, EmptyState, Skeleton, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatIsoDay, formatTimeFr, relativeDayFr } from '@/lib/format';
import { EVENT_FILTERS, EVENT_META, TONE_BUBBLE } from './meta';

function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1);
}

interface DayGroup {
  day: string;
  events: EventDto[];
}

function groupByDay(events: EventDto[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const e of events) {
    const day = formatIsoDay(e.createdAt);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.events.push(e);
    else groups.push({ day, events: [e] });
  }
  return groups;
}

function EventRow({ event, last }: { event: EventDto; last: boolean }) {
  const meta = EVENT_META[event.type] ?? { emoji: '•', tone: 'neutral' as const, label: 'Événement' };
  return (
    <li className="relative flex gap-3 pb-4">
      {!last && <span className="absolute top-11 bottom-0 left-[19px] w-0.5 rounded-full bg-line" aria-hidden="true" />}
      <span className={cn('relative inline-flex size-10 shrink-0 items-center justify-center rounded-2xl text-lg leading-none ring-4 ring-surface', TONE_BUBBLE[meta.tone])} title={meta.label}>
        <span aria-hidden="true">{meta.emoji}</span>
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-[15px] leading-snug font-medium break-words text-ink">
          <span className="sr-only">{meta.label}&nbsp;: </span>
          {event.summary}
        </p>
        <p className="mt-0.5 text-xs text-ink-soft">
          <time dateTime={event.createdAt}>{formatTimeFr(event.createdAt)}</time>
          {event.userName && <> · {event.userName}</>}
        </p>
      </div>
    </li>
  );
}

function TimelineSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-10 rounded-2xl" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <Skeleton shape="text" className={i % 2 ? 'w-3/5' : 'w-4/5'} />
            <Skeleton shape="text" className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Journal d'activité du foyer : filtres par famille d'événements, regroupement par jour, chargement infini. */
export function ActivityTimeline({ className }: { className?: string }) {
  const [filter, setFilter] = useState<string | null>(null);
  const types = useMemo(() => EVENT_FILTERS.find((f) => f.value === filter)?.types, [filter]);
  const history = useHistory({ types });
  const sentinel = useRef<HTMLDivElement>(null);

  const events = useMemo(() => history.data?.pages.flat() ?? [], [history.data]);
  const groups = useMemo(() => groupByDay(events), [events]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = history;

  // Chargement automatique à l'approche du bas de la liste (le bouton reste disponible au clavier).
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: '320px 0px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, events.length]);

  const activeFilter = EVENT_FILTERS.find((f) => f.value === filter);

  return (
    <div className={className}>
      <div className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filtrer le journal">
        <Chip size="sm" selected={filter === null} onClick={() => setFilter(null)}>
          Tout
        </Chip>
        {EVENT_FILTERS.map((f) => (
          <Chip key={f.value} size="sm" selected={filter === f.value} onClick={() => setFilter(filter === f.value ? null : f.value)} icon={<span aria-hidden="true">{f.emoji}</span>}>
            {f.label}
          </Chip>
        ))}
      </div>

      {history.isPending ? (
        <Card>
          <TimelineSkeleton />
        </Card>
      ) : history.isError && !events.length ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="📡"
            title="Journal injoignable"
            description={errorMessage(history.error)}
            action={
              <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void history.refetch()}>
                Réessayer
              </Button>
            }
          />
        </Card>
      ) : !events.length ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji={activeFilter ? activeFilter.emoji : '📜'}
            stickers={activeFilter ? undefined : ['🍽️', '🛒']}
            tone="blueberry"
            title={activeFilter ? `Rien dans «\u00A0${activeFilter.label}\u00A0»` : 'Le journal est encore vide'}
            description={activeFilter ? 'Aucun événement de ce type pour l’instant.' : 'Chaque menu généré, repas cuisiné, liste terminée ou produit rangé au placard s’inscrira ici.'}
            action={
              activeFilter ? (
                <Button variant="outline" size="sm" onClick={() => setFilter(null)}>
                  Tout afficher
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <Card className={cn('transition-opacity', history.isPlaceholderData && 'opacity-60')} aria-busy={history.isFetching || undefined}>
          <div className="flex flex-col gap-2">
            {groups.map((g) => (
              <section key={g.day} aria-label={capitalize(relativeDayFr(g.day))}>
                <h3 className="sticky top-0 z-[1] -mx-1 mb-3 bg-surface/95 px-1 py-1 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase backdrop-blur">{capitalize(relativeDayFr(g.day))}</h3>
                <ol>
                  {g.events.map((e, i) => (
                    <EventRow key={e.id} event={e} last={i === g.events.length - 1} />
                  ))}
                </ol>
              </section>
            ))}
          </div>
          <div ref={sentinel} className="flex flex-col items-center pt-1">
            {hasNextPage ? (
              <Button variant="ghost" size="sm" onClick={() => void fetchNextPage()} loading={isFetchingNextPage}>
                Plus ancien
              </Button>
            ) : (
              <p className="py-2 text-center text-[13px] text-ink-soft">
                <span aria-hidden="true">🌱 </span>Vous êtes au début de l’histoire.
              </p>
            )}
            {history.isError && events.length > 0 && <p className="mt-2 text-[13px] text-danger-ink">{errorMessage(history.error)}</p>}
            {history.isFetching && !isFetchingNextPage && !history.isPending && <Spinner size="sm" className="mt-2 text-ink-soft" label="Mise à jour du journal" />}
          </div>
        </Card>
      )}
    </div>
  );
}
