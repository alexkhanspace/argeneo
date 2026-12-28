import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import { ChevronDown, Trash2 } from 'lucide-react';
import type { ExpenseDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useDeleteExpense } from '@/api/queries/memory';
import { Badge, Button, IconButton, useConfirm } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatEuros, formatWeekRange, mondayOf, relativeDayFr } from '@/lib/format';

const STEP = 8;

function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1);
}

export interface ExpensesListProps {
  expenses: ExpenseDto[];
  className?: string;
}

/** Tickets saisis, du plus récent au plus ancien, avec suppression (confirmée). */
export function ExpensesList({ expenses, className }: ExpensesListProps) {
  const remove = useDeleteExpense();
  const confirm = useConfirm();
  const [limit, setLimit] = useState(STEP);
  const visible = expenses.slice(0, limit);

  const del = async (e: ExpenseDto) => {
    const ok = await confirm({
      title: 'Supprimer cette dépense\u00A0?',
      description: `${formatEuros(e.amountCents)} chez ${e.store}, ${relativeDayFr(e.date)}. Les statistiques et le budget seront recalculés.`,
      confirmLabel: 'Supprimer',
      emoji: '🧾',
    });
    if (!ok) return;
    remove.mutate(e.id, {
      onSuccess: () => toast.success('Dépense supprimée'),
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <div className={className}>
      <ul className="flex flex-col">
        <AnimatePresence initial={false}>
          {visible.map((e, i) => {
            // La semaine comptée n'est rappelée que si elle diffère de celle du ticket (courses pour la semaine suivante…).
            const counted = e.countedWeekStart ?? e.weekStart;
            const shiftedWeek = counted && counted !== mondayOf(e.date) ? counted : null;
            return (
              <motion.li
                key={e.id}
                layout="position"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.18 }}
                className={cn('flex items-center gap-3 py-3', i > 0 && 'border-t border-line/70', remove.isPending && remove.variables === e.id && 'opacity-50')}
              >
                <span className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-basil-soft text-xl" aria-hidden="true">
                  🧾
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline gap-2">
                    <span className="tabular font-display text-lg leading-tight font-semibold text-ink">{formatEuros(e.amountCents)}</span>
                    <span className="truncate text-sm font-semibold text-ink-soft">{e.store}</span>
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-soft">
                    <time dateTime={e.date}>{capitalize(relativeDayFr(e.date))}</time>
                    {shiftedWeek && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>comptée sem. du {formatWeekRange(shiftedWeek)}</span>
                      </>
                    )}
                    {e.createdByName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>par {e.createdByName}</span>
                      </>
                    )}
                    {e.listId && (
                      <Badge tone="blueberry" className="h-5 px-2 text-[11px]">
                        Liste de courses
                      </Badge>
                    )}
                  </p>
                  {e.note && <p className="mt-1 text-[13px] leading-snug break-words text-ink">{e.note}</p>}
                </div>
                <IconButton
                  aria-label={`Supprimer la dépense de ${formatEuros(e.amountCents)} du ${formatDateFr(e.date, 'long')}`}
                  icon={<Trash2 />}
                  variant="danger"
                  size="sm"
                  onClick={() => void del(e)}
                  loading={remove.isPending && remove.variables === e.id}
                />
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {expenses.length > limit && (
        <Button variant="ghost" size="sm" className="mt-2" rightIcon={<ChevronDown />} onClick={() => setLimit((l) => l + STEP * 2)}>
          Afficher plus ({expenses.length - limit})
        </Button>
      )}
    </div>
  );
}
