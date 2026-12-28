import { Link } from 'react-router-dom';
import { ChevronRight, RefreshCw } from 'lucide-react';
import type { ShoppingListSummary } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useLists } from '@/api/queries/shopping';
import { Badge, Button, Dialog, EmptyState, Price, Skeleton } from '@/components/ui';
import { formatDateFr, NBSP, plural } from '@/lib/format';

export interface HistoryDialogProps {
  open: boolean;
  onClose: () => void;
}

function listDate(l: ShoppingListSummary): string {
  return l.completedAt ? `Terminée le ${formatDateFr(l.completedAt, 'dayMonth')}` : `Commencée le ${formatDateFr(l.createdAt, 'dayMonth')}`;
}

/** Historique des listes de courses (lecture). */
export function HistoryDialog({ open, onClose }: HistoryDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Historique des listes" description="Vos listes terminées, avec l’estimation et le ticket." emoji="🗂️" size="md">
      {open && <HistoryBody onClose={onClose} />}
    </Dialog>
  );
}

function HistoryBody({ onClose }: { onClose: () => void }) {
  const lists = useLists({ limit: 50 });
  if (lists.isPending)
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="Chargement de l’historique">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-20 w-full rounded-3xl" />
        ))}
      </div>
    );
  if (lists.isError)
    return (
      <EmptyState
        size="sm"
        emoji="📡"
        title="Historique injoignable"
        description={errorMessage(lists.error)}
        action={
          <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void lists.refetch()}>
            Réessayer
          </Button>
        }
      />
    );
  const items = lists.data ?? [];
  const past = items.filter((l) => l.status !== 'active');
  if (!past.length) return <EmptyState size="sm" emoji="🧾" tone="saffron" title="Pas encore de liste terminée" description="Quand vous touchez « J’ai fini mes courses », la liste rejoint l’historique avec son ticket." />;
  return (
    <ul className="flex flex-col gap-2">
      {past.map((l) => {
        const diff = l.actualCents != null ? l.actualCents - l.estimatedCents : null;
        return (
          <li key={l.id}>
            <Link
              to={`/courses/${l.id}`}
              onClick={onClose}
              className="flex min-h-20 items-center gap-3 rounded-3xl border border-line bg-surface px-4 py-3 transition-[background-color,transform] duration-150 hover:bg-surface-2 active:scale-[0.99]"
            >
              <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-saffron-soft text-2xl leading-none" aria-hidden="true">
                🧾
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-ink">{l.title}</p>
                <p className="truncate text-[13px] text-ink-soft">
                  {listDate(l)} · {l.checkedCount}
                  {NBSP}/{NBSP}
                  {l.itemCount} {plural(l.itemCount, 'article', 'articles')}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Price cents={l.actualCents ?? l.estimatedCents} size="md" />
                {l.actualCents != null ? (
                  <Badge tone={diff !== null && diff > 0 ? 'tomato' : 'basil'}>Ticket</Badge>
                ) : (
                  <Badge tone="neutral">Estimé</Badge>
                )}
              </div>
              <ChevronRight className="size-5 shrink-0 text-ink-faint" aria-hidden="true" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
