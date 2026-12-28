import { motion } from 'motion/react';
import { Check, Pencil, Trash2 } from 'lucide-react';
import type { PantryItemDto } from '@shared/api-types';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { Button, DropdownMenu, FoodVisual, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { countdownLabel, expirySentence, freshnessRatio, LOCATION_BY_VALUE, quantityText, urgencyOf, urgencyTone, type UrgencyTone } from './utils';

/** Pastille de compte à rebours (« J-2 », « Dépassée de 1 j »). */
const PILL: Record<UrgencyTone, string> = {
  danger: 'bg-danger-strong text-white',
  tomato: 'bg-tomato-strong text-white',
  saffron: 'bg-saffron-strong text-[#2b2118]',
  basil: 'bg-basil-soft text-basil-ink',
  neutral: 'bg-surface-3 text-ink-soft',
};

const BAR: Record<UrgencyTone, string> = {
  danger: 'bg-danger',
  tomato: 'bg-tomato',
  saffron: 'bg-saffron',
  basil: 'bg-basil',
  neutral: 'bg-ink-faint/40',
};

/** Liseré gauche des cartes urgentes. */
const EDGE: Record<UrgencyTone, string> = {
  danger: 'before:bg-danger',
  tomato: 'before:bg-tomato',
  saffron: 'before:bg-saffron',
  basil: 'before:bg-transparent',
  neutral: 'before:bg-transparent',
};

export function CountdownPill({ daysLeft, size = 'sm', className }: { daysLeft: number | null; size?: 'sm' | 'md'; className?: string }) {
  const tone = urgencyTone(urgencyOf(daysLeft));
  return (
    <span
      className={cn(
        'tabular inline-flex shrink-0 items-center justify-center rounded-full font-bold whitespace-nowrap',
        size === 'sm' ? 'h-6 px-2.5 text-xs' : 'h-8 px-3 text-sm',
        PILL[tone],
        className,
      )}
    >
      {countdownLabel(daysLeft)}
    </span>
  );
}

/** Barre de fraîcheur colorée (pleine = loin de la date ; rouge pleine = dépassée). */
export function FreshnessBar({ item, className }: { item: Pick<PantryItemDto, 'daysLeft' | 'expiryKind'>; className?: string }) {
  const tone = urgencyTone(urgencyOf(item.daysLeft));
  const ratio = freshnessRatio(item.daysLeft, item.expiryKind);
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface-3', className)} aria-hidden="true">
      <motion.div className={cn('h-full rounded-full', BAR[tone])} initial={{ width: 0 }} animate={{ width: `${ratio * 100}%` }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} />
    </div>
  );
}

/** Visuel d'un article : photo du produit associé, sinon emoji + dégradé. */
export function PantryItemVisual({ item, size = 'md', className }: { item: Pick<PantryItemDto, 'label' | 'product'>; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  if (item.product?.imageUrl) return <ProductThumb product={item.product} size={size} className={className} />;
  const box = size === 'sm' ? 'size-10 rounded-xl' : size === 'lg' ? 'size-24 rounded-3xl' : 'size-14 rounded-2xl';
  const emoji = foodEmojiFor(item.label, foodEmojiFor(item.product?.label ?? '', '🥡'));
  return (
    <div className={cn('shrink-0 overflow-hidden', box, className)}>
      <FoodVisual seed={item.label} emoji={emoji} size="fill" decorations={size === 'lg'} className={cn(size === 'sm' ? 'text-xl' : size === 'lg' ? 'text-5xl' : 'text-[28px]')} />
    </div>
  );
}

export interface PantryItemCardProps {
  item: PantryItemDto;
  onEdit: (item: PantryItemDto) => void;
  onUsed: (item: PantryItemDto) => void;
  onThrown: (item: PantryItemDto) => void;
  onDelete: (item: PantryItemDto) => void;
  /** Affiche l'emplacement (vue « priorité », toutes zones confondues). */
  showLocation?: boolean;
  busy?: boolean;
  className?: string;
}

/** Carte d'un article du placard : visuel, quantité, compte à rebours, fraîcheur et actions rapides. */
export function PantryItemCard({ item, onEdit, onUsed, onThrown, onDelete, showLocation, busy, className }: PantryItemCardProps) {
  const urgency = urgencyOf(item.daysLeft);
  const tone = urgencyTone(urgency);
  const qty = quantityText(item);
  const loc = LOCATION_BY_VALUE[item.location];
  const dateText = item.expiryDate ? `${item.expiryKind === 'ddm' ? 'DDM' : 'DLC'}${'\u00A0'}${formatDateFr(item.expiryDate, 'short')}` : null;
  const meta = [qty, dateText, showLocation ? `${loc.emoji}${'\u00A0'}${loc.label}` : null].filter(Boolean).join(' · ');

  return (
    <motion.article
      layout="position"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.2 }}
      className={cn(
        'relative flex min-w-0 flex-col overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-card',
        "before:absolute before:inset-y-0 before:left-0 before:w-1.5 before:content-['']",
        EDGE[tone],
        className,
      )}
      aria-label={`${item.label}, ${expirySentence(item)}`}
    >
      <div className="flex items-start gap-3 p-3 pl-4 sm:p-4 sm:pl-5">
        <button
          type="button"
          onClick={() => onEdit(item)}
          className="group flex min-h-14 min-w-0 flex-1 items-start gap-3 rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          aria-label={`Modifier ${item.label}`}
        >
          <PantryItemVisual item={item} />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5">
            <span className="line-clamp-2 min-w-0 font-semibold leading-snug text-ink group-hover:text-tomato-ink">{item.label}</span>
            {meta && <span className={cn('truncate text-[13px]', tone === 'danger' ? 'font-semibold text-danger-ink' : 'text-ink-soft')}>{meta}</span>}
            <span className="mt-0.5 flex min-w-0 items-center gap-2.5">
              <CountdownPill daysLeft={item.daysLeft} />
              {item.expiryDate && <FreshnessBar item={item} className="min-w-8 flex-1" />}
            </span>
          </span>
        </button>
        <DropdownMenu
          label={`Plus d’actions pour ${item.label}`}
          className="-mt-1 -mr-1"
          items={[
            { label: 'Modifier', icon: <Pencil />, onSelect: () => onEdit(item) },
            'separator',
            { label: 'Supprimer', icon: <Trash2 />, tone: 'danger', hint: 'erreur de saisie', onSelect: () => onDelete(item) },
          ]}
        />
      </div>
      <div className="mt-auto flex items-center gap-2 border-t border-line/60 px-3 py-2 pl-4 sm:px-4 sm:pl-5">
        <Button size="sm" variant="soft" tone="basil" leftIcon={<Check />} onClick={() => onUsed(item)} disabled={busy} className="flex-1 sm:flex-none">
          Utilisé
        </Button>
        <Button size="sm" variant="ghost" leftIcon={<Trash2 />} onClick={() => onThrown(item)} disabled={busy} className="flex-1 text-ink-soft! sm:flex-none">
          Jeté
        </Button>
      </div>
    </motion.article>
  );
}

export function PantryItemCardSkeleton() {
  return (
    <div className="flex flex-col overflow-hidden rounded-3xl border border-line/70 bg-surface" aria-hidden="true">
      <div className="flex items-start gap-3 p-4">
        <Skeleton className="size-14 rounded-2xl" />
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <Skeleton shape="text" className="h-4 w-3/4" />
          <Skeleton shape="text" className="w-1/2" />
          <Skeleton shape="text" className="h-1.5 w-full" />
        </div>
      </div>
      <div className="flex gap-2 border-t border-line/60 px-4 py-2">
        <Skeleton className="h-9 w-24 rounded-full" />
        <Skeleton className="h-9 w-20 rounded-full" />
      </div>
    </div>
  );
}
