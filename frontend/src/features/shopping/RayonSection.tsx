import { useId } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, ShoppingBasket } from 'lucide-react';
import type { ShoppingItemDto } from '@shared/api-types';
import { Price } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, NBSP, plural } from '@/lib/format';
import type { RayonGroup } from './model';
import { ShoppingItemRow, type ShoppingItemActions } from './ShoppingItemRow';

const FALLBACK_COLOR = '#99A3A4';

interface CommonProps {
  storeMode: boolean;
  readOnly?: boolean;
  /** Articles qui viennent d'être cochés (célébration, encore affichés dans leur rayon). */
  settling?: ReadonlySet<string>;
  /** Articles dont une modification attend le réseau. */
  unsynced?: ReadonlySet<string>;
  /** Articles mis en avant (bons plans). */
  highlighted?: ReadonlySet<string>;
  actions?: Partial<ShoppingItemActions>;
}

const rowMotion = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: 'auto' },
  exit: { opacity: 0, height: 0 },
  transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] as const },
};

/** Rayon du magasin : pastille colorée, compteur « 3 / 5 », sous-total et articles à prendre. */
export function RayonSection({ group, storeMode, readOnly, settling, unsynced, highlighted, actions }: CommonProps & { group: RayonGroup }) {
  const headingId = useId();
  const color = group.ref?.color ?? FALLBACK_COLOR;
  const done = group.total > 0 && group.checked === group.total;
  const progress = group.total ? group.checked / group.total : 0;
  return (
    <section aria-labelledby={headingId} className="scroll-mt-4">
      <div className="sticky top-0 z-10 -mx-1 mb-2 flex items-center gap-3 bg-canvas/90 px-1 py-2 backdrop-blur-md">
        <span
          className={cn('inline-flex shrink-0 items-center justify-center rounded-2xl leading-none shadow-soft', storeMode ? 'size-12 text-2xl' : 'size-10 text-xl')}
          style={{ background: `linear-gradient(145deg, color-mix(in oklab, ${color} 18%, var(--color-surface)), color-mix(in oklab, ${color} 34%, var(--color-surface)))` }}
          aria-hidden="true"
        >
          {group.ref?.emoji ?? '🛒'}
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className={cn('truncate font-display leading-tight font-semibold tracking-[-0.01em] text-ink', storeMode ? 'text-xl' : 'text-lg')}>
            {group.ref?.label ?? 'Autre'}
          </h3>
          <div className="mt-1 h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
            <motion.div className="h-full rounded-full" style={{ background: color }} initial={false} animate={{ width: `${progress * 100}%` }} transition={{ duration: 0.4 }} />
          </div>
        </div>
        <span
          className={cn('tabular shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold', done ? 'bg-basil-soft text-basil-ink' : 'bg-surface-3 text-ink-soft')}
          aria-label={`${group.checked} ${plural(group.checked, 'article pris', 'articles pris')} sur ${group.total}`}
        >
          {group.checked}&nbsp;/&nbsp;{group.total}
        </span>
        {!storeMode && <Price cents={group.estimatedCents} size="sm" className="shrink-0" />}
      </div>

      <div className="relative overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-card">
        <span className="absolute inset-y-0 left-0 w-1" style={{ background: color }} aria-hidden="true" />
        <ul className="divide-y divide-line/70">
          <AnimatePresence initial={false}>
            {group.items.map((item) => (
              <motion.li key={item.id} {...rowMotion} className="overflow-hidden">
                <ShoppingItemRow
                  item={item}
                  storeMode={storeMode}
                  readOnly={readOnly}
                  celebrate={settling?.has(item.id)}
                  unsynced={unsynced?.has(item.id)}
                  highlight={highlighted?.has(item.id)}
                  {...actions}
                />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </div>
    </section>
  );
}

/** « Dans le panier » : articles cochés (le dernier coché en premier), repliable. */
export function BasketSection({
  items,
  totalCents,
  storeMode,
  readOnly,
  unsynced,
  actions,
  open,
  onOpenChange,
}: CommonProps & { items: ShoppingItemDto[]; totalCents: number; open: boolean; onOpenChange: (open: boolean) => void }) {
  const panelId = useId();
  if (!items.length) return null;
  return (
    <section aria-label="Dans le panier" className="mt-8">
      <div className="overflow-hidden rounded-3xl border border-basil/20 bg-basil-soft/50">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => onOpenChange(!open)}
          className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-basil-soft"
        >
          <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-basil-strong text-white shadow-soft" aria-hidden="true">
            <ShoppingBasket className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className={cn('block font-display font-semibold text-ink', storeMode ? 'text-xl' : 'text-lg')}>Dans le panier</span>
            <span className="tabular block text-[13px] font-semibold text-basil-ink">
              {items.length}
              {NBSP}
              {plural(items.length, 'article', 'articles')}
              {!storeMode && ` · ${formatEuros(totalCents)}`}
            </span>
          </span>
          <ChevronDown className={cn('size-5 shrink-0 text-ink-soft transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
        </button>
        <AnimatePresence initial={false}>
          {open && (
            <motion.div id={panelId} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
              <ul className="divide-y divide-basil/15 border-t border-basil/15 bg-surface/70">
                <AnimatePresence initial={false}>
                  {items.map((item) => (
                    <motion.li key={item.id} {...rowMotion} className="overflow-hidden">
                      <ShoppingItemRow item={item} storeMode={storeMode} readOnly={readOnly} compact unsynced={unsynced?.has(item.id)} onToggle={actions?.onToggle} />
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
