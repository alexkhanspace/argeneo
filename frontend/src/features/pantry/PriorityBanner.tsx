import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlarmClock, Check, ChevronDown, Trash2 } from 'lucide-react';
import type { PantryItemDto } from '@shared/api-types';
import { Button, IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { plural } from '@/lib/format';
import { CountdownPill, PantryItemVisual } from './PantryItemCard';
import { expirySentence, LOCATION_BY_VALUE, PRIORITY_DAYS, quantityText } from './utils';

const VISIBLE = 5;

export interface PriorityBannerProps {
  items: PantryItemDto[];
  onUsed: (item: PantryItemDto) => void;
  onThrown: (item: PantryItemDto) => void;
  onEdit: (item: PantryItemDto) => void;
}

/** Bannière « À consommer en priorité » : dates dépassées (rouge), aujourd'hui / demain (orange), 2–3 jours. */
export function PriorityBanner({ items, onUsed, onThrown, onEdit }: PriorityBannerProps) {
  const [expanded, setExpanded] = useState(false);
  if (!items.length) return null;
  const expired = items.filter((i) => (i.daysLeft ?? 0) < 0).length;
  const shown = expanded ? items : items.slice(0, VISIBLE);

  return (
    <section
      aria-labelledby="pantry-priority-title"
      className={cn(
        'relative mb-8 overflow-hidden rounded-[28px] border p-4 sm:mb-10 sm:p-6',
        expired ? 'border-danger/25 bg-danger-soft' : 'border-tomato/20 bg-tomato-soft',
      )}
    >
      <div className="mb-3 flex items-start gap-3">
        <span className={cn('inline-flex size-11 shrink-0 items-center justify-center rounded-2xl text-white shadow-soft', expired ? 'bg-danger-strong' : 'bg-tomato-strong')} aria-hidden="true">
          <AlarmClock className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="pantry-priority-title" className="font-display text-[22px] leading-tight font-semibold tracking-[-0.015em] text-ink">
            À consommer en priorité
          </h2>
          <p className={cn('mt-0.5 text-sm', expired ? 'text-danger-ink' : 'text-tomato-ink')}>
            {items.length} {plural(items.length, 'article', 'articles')} d’ici {PRIORITY_DAYS}&nbsp;jours
            {expired ? ` dont ${expired} ${plural(expired, 'dépassé', 'dépassés')}` : ''}
          </p>
        </div>
      </div>
      <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        <AnimatePresence initial={false}>
          {shown.map((item) => {
            const loc = LOCATION_BY_VALUE[item.location];
            const qty = quantityText(item);
            return (
              <motion.li
                key={item.id}
                layout="position"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: 24, transition: { duration: 0.16 } }}
                className="flex items-center gap-2 rounded-2xl bg-surface/90 p-2 pr-1.5 shadow-soft backdrop-blur-sm sm:gap-3 sm:p-2.5"
              >
                <button
                  type="button"
                  onClick={() => onEdit(item)}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  aria-label={`Modifier ${item.label} (${expirySentence(item)})`}
                >
                  <PantryItemVisual item={item} size="sm" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="truncate text-[15px] font-semibold text-ink">{item.label}</span>
                    <span className="flex min-w-0 items-center gap-2">
                      <CountdownPill daysLeft={item.daysLeft} />
                      <span className="truncate text-xs text-ink-soft">
                        {loc.emoji}&nbsp;{loc.label}
                        {qty ? ` · ${qty}` : ''}
                      </span>
                    </span>
                  </span>
                </button>
                <IconButton aria-label={`${item.label} : utilisé`} icon={<Check />} variant="soft" tone="basil" onClick={() => onUsed(item)} />
                <IconButton aria-label={`${item.label} : jeté`} icon={<Trash2 />} variant="ghost" onClick={() => onThrown(item)} />
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {items.length > VISIBLE && (
        <Button variant="ghost" size="sm" className="mt-2" rightIcon={<ChevronDown className={cn('transition-transform', expanded && 'rotate-180')} />} onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
          {expanded ? 'Réduire' : `Voir les ${items.length} articles`}
        </Button>
      )}
    </section>
  );
}
