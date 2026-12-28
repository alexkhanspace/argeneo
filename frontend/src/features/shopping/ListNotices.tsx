import { useEffect, useId, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, CloudOff, Loader2, PackageCheck, PartyPopper, Plus, Sparkles, Wifi } from 'lucide-react';
import type { ShoppingGenerationInfo, ShoppingListDetail } from '@shared/api-types';
import type { SyncStatus } from '@/api/queries/shopping';
import { Button, EmptyState, RingProgress, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatEuros, formatTimeFr, formatWeekRange, NBSP, plural } from '@/lib/format';
import { useIsDesktop } from '@/lib/hooks';
import { labelKey } from './model';

// ---------------------------------------------------------------------------
// Bilan de génération
// ---------------------------------------------------------------------------

const PANTRY_SHOWN = 8;

export interface GenerationNoticeProps {
  info: ShoppingGenerationInfo;
  onIncludeStaples: () => void;
  busy: boolean;
  className?: string;
}

/** « Générée depuis 14 repas… » : produits de base écartés, placard déduit, récurrents ajoutés. */
export function GenerationNotice({ info, onIncludeStaples, busy, className }: GenerationNoticeProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const covered = info.pantry.length;
  const skipped = [...info.skippedStaples, ...info.skippedOptional];
  const hasDetails = covered > 0 || skipped.length > 0 || info.recurringAdded.length > 0;
  return (
    <div className={cn('rounded-3xl border border-line/70 bg-surface-2/70 px-4 py-3', className)}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-basil-soft text-basil-ink" aria-hidden="true">
          <Sparkles className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-ink">
            {info.mealCount > 0
              ? `Depuis ${info.mealCount}${NBSP}${plural(info.mealCount, 'repas', 'repas')} de la semaine du ${formatWeekRange(info.weekStart)}`
              : `Aucun repas à venir dans la semaine du ${formatWeekRange(info.weekStart)}`}
          </p>
          <p className="text-[13px] text-ink-soft">
            {formatDateFr(info.generatedAt, 'dayMonth')} à {formatTimeFr(info.generatedAt)} · {info.menuItemCount}
            {NBSP}
            {plural(info.menuItemCount, 'article du menu', 'articles du menu')}
            {covered > 0 && ` · ${covered}${NBSP}${plural(covered, 'besoin couvert', 'besoins couverts')} par le placard`}
          </p>
        </div>
        {hasDetails && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen(!open)}
            className="relative -mr-1 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink-soft transition-colors after:absolute after:-inset-1 after:content-[''] hover:bg-surface-3 hover:text-ink"
            aria-label={open ? 'Masquer le détail de la génération' : 'Afficher le détail de la génération'}
          >
            <ChevronDown className={cn('size-5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && hasDetails && (
          <motion.div id={panelId} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
            <div className="flex flex-col gap-3 pt-3 pl-12 text-[13px] text-ink-soft">
              {info.pantry.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 font-semibold text-ink">
                    <PackageCheck className="size-4 text-blueberry-ink" aria-hidden="true" />
                    Déjà à la maison
                  </p>
                  <ul className="flex flex-col gap-0.5">
                    {info.pantry.slice(0, PANTRY_SHOWN).map((p, i) => (
                      <li key={i}>
                        {p.label} — {p.fully ? 'retiré de la liste' : 'quantité réduite'}
                        {labelKey(p.pantryLabel) !== labelKey(p.label) && ` (${p.pantryLabel})`}
                      </li>
                    ))}
                    {info.pantry.length > PANTRY_SHOWN && <li>et {info.pantry.length - PANTRY_SHOWN} autres</li>}
                  </ul>
                </div>
              )}
              {info.recurringAdded.length > 0 && (
                <p>
                  <span className="font-semibold text-ink">Récurrents ajoutés : </span>
                  {info.recurringAdded.join(', ')}
                </p>
              )}
              {info.skippedStaples.length > 0 && (
                <div>
                  <p>
                    <span className="font-semibold text-ink">Produits de base non ajoutés : </span>
                    {info.skippedStaples.join(', ')}.
                  </p>
                  <Button variant="soft" tone="basil" size="sm" leftIcon={<Plus />} className="mt-2" onClick={onIncludeStaples} loading={busy}>
                    Les ajouter quand même
                  </Button>
                </div>
              )}
              {info.skippedOptional.length > 0 && (
                <p>
                  <span className="font-semibold text-ink">Facultatifs non ajoutés : </span>
                  {info.skippedOptional.join(', ')}.
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Synchronisation
// ---------------------------------------------------------------------------

/** Bandeau discret : hors ligne / modifications en attente / synchronisation. */
export function SyncNotice({ sync, online, className }: { sync: SyncStatus; online: boolean; className?: string }) {
  const visible = !online || sync.pending > 0;
  let text: string;
  let icon = <CloudOff className="size-4 shrink-0" aria-hidden="true" />;
  if (!online) {
    text = sync.pending
      ? `Hors ligne — ${sync.pending}${NBSP}${plural(sync.pending, 'modification', 'modifications')} en attente, synchronisation au retour du réseau`
      : 'Hors ligne — vous pouvez cocher, synchronisation au retour du réseau';
  } else if (sync.syncing) {
    text = `Synchronisation de ${sync.pending}${NBSP}${plural(sync.pending, 'modification', 'modifications')}…`;
    icon = <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />;
  } else if (sync.stalledSince) {
    text = `Réseau instable — ${sync.pending}${NBSP}${plural(sync.pending, 'modification', 'modifications')} en attente, nouvel essai automatique`;
  } else {
    text = `${sync.pending}${NBSP}${plural(sync.pending, 'modification', 'modifications')} en attente d’envoi`;
    icon = <Wifi className="size-4 shrink-0" aria-hidden="true" />;
  }
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.div
          role="status"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.2 }}
          className={cn('overflow-hidden', className)}
        >
          <p className={cn('flex items-center gap-2 rounded-2xl px-3.5 py-2 text-[13px] font-semibold', online ? 'bg-blueberry-soft text-blueberry-ink' : 'bg-saffron-soft text-saffron-ink')}>
            {icon}
            <span className="min-w-0">{text}</span>
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ---------------------------------------------------------------------------
// Barre du bas (mobile et tablette)
// ---------------------------------------------------------------------------

const BAR_LIFT = '76px';

/** Progression et « J'ai fini » toujours à portée de pouce (au-dessus de la barre d'onglets). */
export function BottomBar({ list, storeMode, onFinish, disabled }: { list: ShoppingListDetail; storeMode: boolean; onFinish: () => void; disabled?: boolean }) {
  const isDesktop = useIsDesktop();
  useEffect(() => {
    if (isDesktop) return;
    const root = document.documentElement;
    root.style.setProperty('--voice-fab-lift', BAR_LIFT);
    return () => {
      root.style.removeProperty('--voice-fab-lift');
    };
  }, [isDesktop]);
  if (isDesktop) return null;
  const total = list.itemCount;
  const checked = list.checkedCount;
  const ratio = total ? checked / total : 0;
  const done = total > 0 && checked === total;
  return (
    <div className="bottom-app fixed inset-x-0 z-30 px-3 pb-2 lg:hidden">
      <div className="mx-auto flex max-w-xl items-center gap-3 rounded-[26px] border border-line/80 bg-surface/95 py-2 pr-2 pl-2.5 shadow-lift backdrop-blur-xl">
        <RingProgress value={ratio} size={44} tone="basil" aria-label={`${checked} articles pris sur ${total}`}>
          <span className="text-[10px] font-bold">
            {Math.round(ratio * 100)}
            {NBSP}%
          </span>
        </RingProgress>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="tabular truncate text-[15px] font-bold text-ink">
            {checked}
            {NBSP}/{NBSP}
            {total} {plural(total, 'article', 'articles')}
          </p>
          {!storeMode && <p className="tabular truncate text-[13px] text-ink-soft">{formatEuros(list.checkedEstimatedCents ?? 0)} dans le caddie</p>}
          {storeMode && <p className="truncate text-[13px] text-ink-soft">{done ? 'Tout est pris !' : `encore ${total - checked}`}</p>}
        </div>
        <Button tone="basil" variant={done ? 'primary' : 'soft'} leftIcon={done ? <PartyPopper /> : undefined} onClick={onFinish} disabled={disabled} className="shrink-0">
          J’ai fini
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// États vide et chargement
// ---------------------------------------------------------------------------

/** Liste vide : générer depuis la semaine ou ajouter un article. */
export function ShoppingEmpty({ onGenerate, generating, onAdd }: { onGenerate: () => void; generating: boolean; onAdd: () => void }) {
  return (
    <div className="relative overflow-hidden rounded-[32px] border border-basil/15 bg-[linear-gradient(150deg,var(--color-basil-soft)_0%,var(--color-surface)_60%,var(--color-saffron-soft)_140%)] shadow-card">
      <span className="bg-grain pointer-events-none absolute inset-0 opacity-30 mix-blend-multiply dark:opacity-10" aria-hidden="true" />
      <EmptyState
        size="lg"
        emoji="🛒"
        stickers={['🥕', '🧀']}
        tone="basil"
        title="Votre liste est vide"
        description="Générez-la depuis les menus de la semaine : les quantités sont additionnées, arrondies au paquet et chiffrées avec les prix Leclerc. Ou ajoutez vos articles un à un."
        action={
          <Button size="lg" tone="basil" leftIcon={<Sparkles />} onClick={onGenerate} loading={generating}>
            Générer depuis la semaine
          </Button>
        }
        secondaryAction={
          <Button size="lg" variant="outline" leftIcon={<Plus />} onClick={onAdd}>
            Ajouter un article
          </Button>
        }
        className="relative"
      />
    </div>
  );
}

export function ShoppingSkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement de la liste de courses" className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-8">
      <div>
        <Skeleton className="mb-6 h-[420px] w-full rounded-[32px] lg:hidden" />
        <Skeleton className="mb-6 h-28 w-full rounded-3xl" />
        {[0, 1].map((g) => (
          <div key={g} className="mb-6">
            <div className="mb-3 flex items-center gap-3">
              <Skeleton className="size-10 rounded-2xl" />
              <Skeleton shape="text" className="h-5 w-40" />
            </div>
            <div className="flex flex-col gap-px overflow-hidden rounded-3xl border border-line/70 bg-surface">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 px-4 py-3">
                  <Skeleton shape="circle" className="size-7" />
                  <Skeleton className="size-10 rounded-xl" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton shape="text" className="h-4 w-2/3" />
                    <Skeleton shape="text" className="w-1/3" />
                  </div>
                  <Skeleton shape="text" className="h-4 w-12" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <Skeleton className="hidden h-[560px] w-full rounded-[32px] lg:block" />
    </div>
  );
}
