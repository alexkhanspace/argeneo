import { motion } from 'motion/react';
import { Pencil, Trash2 } from 'lucide-react';
import type { MemoryCategory, MemoryFactDto } from '@shared/api-types';
import { Badge, DropdownMenu, Switch } from '@/components/ui';
import { cn } from '@/lib/cn';
import { relativeDayFr } from '@/lib/format';
import { CATEGORY_BY_VALUE, SOURCE_EMOJIS, SOURCE_LABELS, TONE_BUBBLE } from './meta';

/** Pastille de catégorie (icône lucide sur fond teinté). */
export function CategoryBubble({ category, size = 'md', className }: { category: MemoryCategory; size?: 'sm' | 'md'; className?: string }) {
  const meta = CATEGORY_BY_VALUE[category];
  const Icon = meta.icon;
  return (
    <span
      title={meta.label}
      className={cn('inline-flex shrink-0 items-center justify-center', size === 'sm' ? 'size-8 rounded-xl [&_svg]:size-4' : 'size-10 rounded-2xl [&_svg]:size-5', TONE_BUBBLE[meta.tone], className)}
    >
      <Icon aria-hidden="true" />
      <span className="sr-only">{meta.label}</span>
    </span>
  );
}

export interface FactItemProps {
  fact: MemoryFactDto;
  onToggle: (fact: MemoryFactDto, active: boolean) => void;
  onEdit: (fact: MemoryFactDto) => void;
  onDelete: (fact: MemoryFactDto) => void;
  /** Ligne de séparation en haut (listes en carte). */
  divider?: boolean;
}

/** Un fait : catégorie, texte, origine et date, interrupteur « transmis à l'assistant », menu d'actions. */
export function FactItem({ fact, onToggle, onEdit, onDelete, divider }: FactItemProps) {
  const meta = CATEGORY_BY_VALUE[fact.category];
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, marginTop: 0, marginBottom: 0 }}
      transition={{ duration: 0.2 }}
      className={cn('flex items-start gap-3 py-3.5', divider && 'border-t border-line/70')}
    >
      <CategoryBubble category={fact.category} className={cn('mt-0.5 transition-opacity', !fact.active && 'opacity-50 grayscale')} />
      <div className="min-w-0 flex-1">
        <p className={cn('text-[15px] leading-snug font-medium break-words text-ink transition-opacity', !fact.active && 'text-ink-soft')}>{fact.text}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-soft">
          <span className="font-semibold">{meta.label}</span>
          <span aria-hidden="true">·</span>
          <span>
            <span aria-hidden="true">{SOURCE_EMOJIS[fact.source]} </span>
            {SOURCE_LABELS[fact.source]}
          </span>
          <span aria-hidden="true">·</span>
          <time dateTime={fact.createdAt}>{relativeDayFr(fact.createdAt)}</time>
          {!fact.active && (
            <Badge tone="neutral" className="ml-0.5 h-5 px-2 text-[11px]">
              En pause
            </Badge>
          )}
        </p>
      </div>
      <div className="-mr-2 flex shrink-0 items-center gap-1">
        <Switch
          checked={fact.active}
          onChange={(v) => onToggle(fact, v)}
          aria-label={fact.active ? `Ne plus transmettre «\u00A0${fact.text}\u00A0» à l’assistant` : `Transmettre «\u00A0${fact.text}\u00A0» à l’assistant`}
        />
        <DropdownMenu
          label={`Actions pour «\u00A0${fact.text}\u00A0»`}
          items={[{ label: 'Modifier', icon: <Pencil />, onSelect: () => onEdit(fact) }, 'separator', { label: 'Supprimer', icon: <Trash2 />, tone: 'danger', onSelect: () => onDelete(fact) }]}
        />
      </div>
    </motion.li>
  );
}
