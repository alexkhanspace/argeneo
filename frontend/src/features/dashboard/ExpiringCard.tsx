import { Link } from 'react-router-dom';
import { ArrowRight, Mic } from 'lucide-react';
import type { PantryItemDto } from '@shared/api-types';
import { Badge, Button, Card, FoodVisual, Skeleton, toneSoft } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { countdownLabel, LOCATION_BY_VALUE, urgencyOf, urgencyTone } from '@/features/pantry/utils';

export interface ExpiringCardProps {
  items: PantryItemDto[] | undefined;
  loading: boolean;
  error: boolean;
  onAdd: () => void;
}

const MAX_SHOWN = 4;

/** « À consommer vite » : produits du placard dont la date tombe dans les 3 jours (dépassés compris). */
export function ExpiringCard({ items, loading, error, onAdd }: ExpiringCardProps) {
  const list = items ?? [];
  const shown = list.slice(0, MAX_SHOWN);
  const rest = list.length - shown.length;
  return (
    <Card padding="none" className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="font-display text-xl leading-tight font-semibold tracking-[-0.015em] text-ink">À consommer vite</h2>
          {list.length > 0 && (
            <Badge tone="tomato" variant="solid">
              {list.length}
            </Badge>
          )}
        </div>
        <Link
          to="/placard"
          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-tomato-ink transition-colors hover:bg-tomato-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Placard
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      </div>

      {loading ? (
        <div className="flex flex-col gap-3 p-4 sm:p-5" aria-hidden="true">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="size-11" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton shape="text" className="w-2/3" />
                <Skeleton shape="text" className="w-1/3" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <p className="p-4 text-sm text-ink-soft sm:p-5">Le placard est injoignable pour le moment.</p>
      ) : list.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-6 text-center sm:px-5">
          <div className="relative" aria-hidden="true">
            <span className="flex size-16 items-center justify-center rounded-full bg-basil-soft text-3xl">🥬</span>
            <span className="absolute -top-1 -right-2 rotate-12 text-xl">✨</span>
          </div>
          <div>
            <p className="font-semibold text-ink">Rien ne presse</p>
            <p className="mt-0.5 text-sm text-ink-soft">Aucun produit ne périme dans les trois jours.</p>
          </div>
          <Button variant="outline" size="sm" leftIcon={<Mic />} onClick={onAdd}>
            Ajouter des DLC
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-1 p-2 sm:p-3">
          {shown.map((item) => {
            const tone = urgencyTone(urgencyOf(item.daysLeft));
            const loc = LOCATION_BY_VALUE[item.location];
            return (
              <li key={item.id}>
                <Link
                  to={`/placard?zone=${item.location}`}
                  className="flex min-h-14 items-center gap-3 rounded-2xl px-2 py-1.5 transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <FoodVisual seed={item.label} emoji={foodEmojiFor(item.label, loc.emoji)} size="sm" decorations={false} className="size-11 text-xl" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink">{item.label}</span>
                    <span className="block text-[13px] text-ink-soft">
                      <span aria-hidden="true">{loc.emoji}</span> {loc.label}
                    </span>
                  </span>
                  <span className={cn('tabular shrink-0 rounded-full px-2.5 py-1 text-xs font-bold', tone === 'neutral' ? 'bg-surface-3 text-ink-soft' : toneSoft[tone])}>
                    {countdownLabel(item.daysLeft)}
                  </span>
                </Link>
              </li>
            );
          })}
          {rest > 0 && (
            <li className="px-2 pt-1 pb-1 text-[13px] text-ink-soft">
              et {rest}
              {NBSP}
              {plural(rest, 'autre produit', 'autres produits')} à surveiller
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}
