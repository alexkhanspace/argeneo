import { useId, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, ChevronDown, Sparkles } from 'lucide-react';
import type { WeekDetail } from '@shared/api-types';
import { Card, FoodVisual, LinkButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, relativeDeadlineFr, todayIso } from '@/lib/format';
import { promoSavingsNote, splitNotes } from './meta';

/** Encart « À utiliser vite » : produits du placard à date proche que le menu utilise. */
export function ExpiringCard({ items }: { items: WeekDetail['usesExpiringItems'] }) {
  const today = todayIso();
  if (!items.length) return null;
  return (
    <Card variant="tinted" tone="saffron" padding="md" className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
            <span aria-hidden="true">⏰</span> À utiliser vite
          </h2>
          <p className="mt-0.5 text-[13px] text-saffron-ink">Le menu les cuisine avant leur date limite.</p>
        </div>
        <LinkButton to="/placard" variant="ghost" size="sm" rightIcon={<ArrowRight />} className="-mt-1 -mr-2 shrink-0">
          Placard
        </LinkButton>
      </div>
      <ul className="flex flex-wrap gap-2">
        {items.map((it) => (
          <li key={it.pantryItemId} className="inline-flex h-11 items-center gap-2 rounded-full bg-surface/90 pr-3.5 pl-1.5 shadow-soft">
            <FoodVisual seed={it.label} size="xs" rounded="full" />
            <span className="text-[14px] font-semibold text-ink">{it.label}</span>
            {it.expiryDate && <span className={cn('text-xs font-semibold', it.expiryDate <= today ? 'text-danger-ink' : 'text-saffron-ink')}>{relativeDeadlineFr(it.expiryDate, today)}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * Notes de génération (carte dépliable) + méthode utilisée (IA ou « Menu proposé sans IA ») ;
 * les économies grâce aux promos restent visibles, carte repliée.
 */
export function GenerationNotesCard({ week }: { week: WeekDetail }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { note: savingsNote, amount: savingsAmount, rest: notes } = promoSavingsNote(splitNotes(week.generationNotes));
  if (!week.generatedBy || week.generatedBy === 'manual') return null;
  const ai = week.generatedBy === 'gemini';
  return (
    <Card variant={ai ? 'tinted' : 'soft'} tone="aubergine" padding="none">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls={id} className="flex min-h-14 w-full items-center gap-3 rounded-3xl px-4 py-3 text-left sm:px-5">
        <span className={cn('inline-flex size-10 shrink-0 items-center justify-center rounded-2xl text-xl', ai ? 'bg-aubergine-strong text-white' : 'bg-surface-3')} aria-hidden="true">
          {ai ? <Sparkles className="size-5" /> : '🧮'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[17px] leading-tight font-semibold text-ink">{ai ? 'Menu composé par l’assistant IA' : 'Menu proposé sans IA'}</span>
          <span className="block truncate text-[13px] text-ink-soft">{notes[0] ?? (ai ? 'Selon vos recettes, vos goûts et votre budget.' : 'À partir de vos recettes, de leurs notes et de votre budget.')}</span>
        </span>
        {notes.length > 0 && <ChevronDown className={cn('size-5 shrink-0 text-ink-soft transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />}
      </button>
      {savingsNote && (
        <p className="mx-4 mb-3 -mt-1 flex items-start gap-2 rounded-2xl bg-basil-soft px-3 py-2 text-[13px] leading-snug text-basil-ink sm:mx-5">
          <span aria-hidden="true">{savingsAmount ? '💰' : '🧮'}</span>
          <span>
            {savingsAmount && (
              <strong className="font-semibold">
                <span className="tabular font-display text-[15px]">{savingsAmount}</span> grâce aux promos{NBSP}:{' '}
              </strong>
            )}
            {savingsNote}
          </span>
        </p>
      )}
      <AnimatePresence initial={false}>
        {open && notes.length > 0 && (
          <motion.div id={id} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden">
            <ul className="flex flex-col gap-2 px-4 pb-4 sm:px-5">
              {notes.map((n, k) => (
                <li key={k} className="flex gap-2 text-[14px] leading-snug text-ink-soft">
                  <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-aubergine" aria-hidden="true" />
                  <span>{n}</span>
                </li>
              ))}
            </ul>
            {!ai && (
              <p className="mx-4 mb-4 rounded-2xl bg-surface px-3 py-2 text-[13px] text-ink-soft sm:mx-5">
                <span aria-hidden="true">💡 </span>Avec l’assistant IA, Kourses peut aussi proposer de nouvelles recettes.
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  );
}
