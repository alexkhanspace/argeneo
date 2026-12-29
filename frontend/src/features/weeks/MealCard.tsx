import type { DragEvent, ReactNode } from 'react';
import { AlertTriangle, Check, Lock, RotateCcw, Users, X } from 'lucide-react';
import type { MealDto } from '@shared/api-types';
import { PersonAvatarStack } from '@/components/persons/PersonAvatar';
import { Badge, MinutesBadge, Spinner, toneSoft } from '@/components/ui';
import { NutritionBadge } from '@/features/nutrition';
import { cn } from '@/lib/cn';
import { formatEuros, formatNumber, NBSP, slotLabel } from '@/lib/format';
import { slotEmoji, slotTone } from '@/lib/visual';
import { MealVisual } from './MealVisual';
import { isPastDay, isToPlan, KIND_META, mealMinutes, mealSlotHeading, mealTitle, ratingMeta, type PersonLite } from './meta';
import { mealPromoText, noteWithoutPromo, useMealPromo } from './promo';
import { SwapButton } from './QuickSwap';
import { canQuickSwap } from './swap';

export interface MealCardProps {
  meal: MealDto;
  /** Personnes du foyer (pour les présents). */
  persons: PersonLite[];
  today: string;
  onOpen: (meal: MealDto) => void;
  /** Coche « cuisiné » sans ouvrir la fiche (repas du jour ou passés). */
  onToggleCooked?: (meal: MealDto) => void;
  cookPending?: boolean;
  className?: string;
}

/** Le bouton « cuisiné » rapide est proposé pour ce repas. */
export function canQuickCook(meal: MealDto, today: string): boolean {
  return meal.kind === 'recipe' && !!meal.recipe && meal.status !== 'skipped' && meal.date <= today;
}

export function presentPersons(meal: MealDto, persons: PersonLite[]): PersonLite[] {
  const ids = new Set(meal.presentPersonIds);
  return persons.filter((p) => ids.has(p.id));
}

/** Pastilles d'état d'un repas (verrou, cuisiné, non cuisiné, restes, avertissements, promo, avis). */
function MealBadges({ meal, size = 'sm', max = 4 }: { meal: MealDto; size?: 'sm' | 'xs'; max?: number }) {
  const promo = useMealPromo(meal);
  const items: ReactNode[] = [];
  const cls = size === 'xs' ? 'h-5 px-1.5 text-[11px] [&_svg]:size-3' : undefined;
  if (meal.status === 'cooked')
    items.push(
      <Badge key="cooked" tone="basil" variant="solid" icon={<Check strokeWidth={3} />} className={cls}>
        Cuisiné
      </Badge>,
    );
  if (meal.status === 'skipped')
    items.push(
      <Badge key="skipped" tone="neutral" icon={meal.skippedAction === 'postponed' ? <RotateCcw /> : <X />} className={cls}>
        {meal.skippedAction === 'postponed' ? 'Reporté' : meal.skippedAction === 'cancelled' ? 'Annulé' : 'Pas cuisiné'}
      </Badge>,
    );
  if (meal.locked && meal.status === 'planned')
    items.push(
      <Badge key="locked" tone="aubergine" icon={<Lock />} className={cls}>
        <span className={size === 'xs' ? 'sr-only' : undefined}>Verrouillé</span>
      </Badge>,
    );
  if (meal.kind === 'leftovers')
    items.push(
      <Badge key="leftovers" tone="saffron" icon={KIND_META.leftovers.emoji} className={cls}>
        Restes
      </Badge>,
    );
  if ((meal.leftoverServings ?? 0) > 0 && meal.kind === 'recipe')
    items.push(
      <Badge key="plus" tone="saffron" icon="🥡" className={cls} title={`${formatNumber(meal.leftoverServings ?? 0)} portions cuisinées en plus pour les restes`}>
        +{formatNumber(meal.leftoverServings ?? 0)}
        <span className={size === 'xs' ? 'sr-only' : undefined}>{NBSP}pour les restes</span>
      </Badge>,
    );
  if (meal.warnings.length > 0 && meal.status === 'planned')
    items.push(
      <Badge key="warn" tone="danger" icon={<AlertTriangle />} className={cls} title={meal.warnings.join('\n')}>
        {meal.warnings.length}
        <span className="sr-only">
          {NBSP}
          {meal.warnings.length > 1 ? 'avertissements' : 'avertissement'}
        </span>
      </Badge>,
    );
  if (promo) {
    const text = mealPromoText(promo);
    items.push(
      <Badge key="promo" tone="tomato" icon="🏷️" className={cls} title={text}>
        <span aria-hidden="true">Promo</span>
        <span className="sr-only">{text}</span>
      </Badge>,
    );
  }
  if (meal.recipe && meal.recipe.origin === 'gemini' && meal.recipe.timesCooked === 0 && meal.status === 'planned' && meal.kind === 'recipe')
    items.push(
      <Badge key="new" tone="blueberry" icon="✨" className={cls}>
        Nouveau
      </Badge>,
    );
  if (meal.feedback.length > 0) {
    const avg = meal.feedback.reduce((s, f) => s + f.rating, 0) / meal.feedback.length;
    const look = ratingMeta(Math.round(avg));
    items.push(
      <Badge key="rating" tone="neutral" icon={look.emoji} className={cls}>
        <span className="sr-only">Avis{NBSP}: </span>
        {look.label}
      </Badge>,
    );
  }
  if (!items.length) return null;
  return <div className={cn('flex min-w-0 items-center gap-1', size === 'xs' ? 'flex-nowrap overflow-hidden' : 'flex-wrap')}>{items.slice(0, max)}</div>;
}

/** Note du repas (la phrase « En promotion cette semaine… » est remplacée par la pastille 🏷️). */
function MealNote({ meal }: { meal: MealDto }) {
  const promo = useMealPromo(meal);
  const note = promo ? noteWithoutPromo(meal.note) : meal.note;
  if (!note) return null;
  return (
    <p className="line-clamp-1 text-xs text-ink-soft italic" title={note}>
      <span aria-hidden="true" className="not-italic">
        📝{NBSP}
      </span>
      <span className="sr-only">Note{NBSP}: </span>
      {note}
    </p>
  );
}

function SlotChip({ meal, className }: { meal: MealDto; className?: string }) {
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-bold tracking-wide uppercase', toneSoft[slotTone(meal.slot)], className)}>
      <span aria-hidden="true" className="text-[12px] leading-none normal-case">
        {slotEmoji(meal.slot)}
      </span>
      {slotLabel(meal.slot)}
    </span>
  );
}

/** Entrée, dessert, accompagnement, goûter : la pastille kcal reste neutre (pas un repas complet). */
const PARTIAL_COURSES = ['dessert', 'starter', 'side', 'snack'];

/** Pastille « 🔥 620 kcal » d'une portion adulte du plat (rien sans valeurs). */
export function MealKcal({ meal, size = 'xs', className }: { meal: MealDto; size?: 'xs' | 'sm' | 'md'; className?: string }) {
  if (!meal.nutrition || meal.status === 'skipped') return null;
  const course = meal.recipe?.course ?? meal.leftoversOf?.recipe?.course;
  return <NutritionBadge value={meal.nutrition} slot={meal.slot} size={size} tone={course && PARTIAL_COURSES.includes(course) ? 'neutral' : 'auto'} className={className} />;
}

/** Temps, coût et kcal : « ⏱ 25 min · 3,40 € · 🔥 620 kcal » (+ présents si `presence`). */
function MealMeta({ meal, persons, compact, presence = true }: { meal: MealDto; persons: PersonLite[]; compact?: boolean; presence?: boolean }) {
  const minutes = mealMinutes(meal);
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-ink-soft', compact ? 'text-xs' : 'text-[13px]')}>
      {minutes !== null && <MinutesBadge minutes={minutes} variant="plain" fastUnder={30} className={compact ? 'h-auto text-xs' : 'h-auto text-[13px]'} />}
      {meal.estimatedCostCents !== null && (
        <span className="tabular font-semibold text-ink">
          <span className="sr-only">Coût estimé{NBSP}: </span>
          {formatEuros(meal.estimatedCostCents)}
        </span>
      )}
      <MealKcal meal={meal} size={compact ? 'xs' : 'sm'} />
      {presence && <MealPresence meal={meal} persons={persons} compact={compact} />}
    </div>
  );
}

/** Portions et présents : « 👥 4,25 » + avatars (+ invités), ou « Personne à la maison ». */
function MealPresence({ meal, persons, compact }: { meal: MealDto; persons: PersonLite[]; compact?: boolean }) {
  const present = presentPersons(meal, persons);
  const showServings = meal.kind === 'recipe' && !!meal.recipe && meal.servings > 0;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2.5 text-ink-soft', compact ? 'text-xs' : 'text-[13px]')}>
      {showServings && (
        <span className="tabular inline-flex items-center gap-1">
          <Users className="size-3.5" aria-hidden="true" />
          {formatNumber(meal.servings)}
          <span className="sr-only">{NBSP}portions</span>
        </span>
      )}
      {present.length > 0 ? (
        <span className="inline-flex items-center gap-1">
          <PersonAvatarStack persons={present} size="xs" max={compact ? 3 : 4} />
          {meal.guests > 0 && <span className="tabular text-xs font-semibold text-ink-soft">+{meal.guests}</span>}
        </span>
      ) : (
        meal.status === 'planned' && <span className="text-xs font-semibold text-ink-faint">Personne à la maison</span>
      )}
    </span>
  );
}

function CookToggle({ meal, onToggle, pending, onImage, small }: { meal: MealDto; onToggle: (m: MealDto) => void; pending?: boolean; onImage?: boolean; small?: boolean }) {
  const cooked = meal.status === 'cooked';
  const title = mealTitle(meal);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle(meal);
      }}
      aria-pressed={cooked}
      aria-label={cooked ? `${title} : marqué comme cuisiné (annuler)` : `Marquer « ${title} » comme cuisiné`}
      title={cooked ? 'Cuisiné ! (toucher pour annuler)' : 'Marquer comme cuisiné'}
      className={cn(
        'relative z-[2] inline-flex shrink-0 items-center justify-center rounded-full border-2 transition-[background-color,border-color,transform,color] duration-150 active:scale-90',
        small ? "size-9 after:absolute after:-inset-1 after:content-['']" : 'size-11',
        cooked
          ? 'border-transparent bg-basil-strong text-white shadow-[0_6px_16px_-6px_rgb(42_127_55/0.6)]'
          : onImage
            ? 'border-white/80 bg-black/30 text-white backdrop-blur hover:border-white hover:bg-black/45'
            : 'border-line-strong bg-surface text-ink-faint hover:border-basil hover:text-basil-ink',
      )}
    >
      {pending ? <Spinner size="sm" label="" /> : <Check className={small ? 'size-4' : 'size-5'} strokeWidth={3} aria-hidden="true" />}
    </button>
  );
}

/** Bouton invisible couvrant la carte (ouvre la fiche) ; les boutons internes (z-[2]) restent au-dessus. */
function CardOverlayButton({ meal, onOpen }: { meal: MealDto; onOpen: (m: MealDto) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(meal)}
      aria-label={`${mealTitle(meal)} — ${mealSlotHeading(meal.date, meal.slot)} : ouvrir les actions`}
      className="absolute inset-0 z-[1] rounded-[inherit] focus-visible:outline-none"
    />
  );
}

const FOCUS_RING = 'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-canvas';

/** Carte « ligne » (liste mobile) : vignette, créneau, titre, temps, coût, présents, pastilles. */
export function MealRow({ meal, persons, today, onOpen, onToggleCooked, cookPending, className }: MealCardProps) {
  const toPlan = isToPlan(meal);
  const skipped = meal.status === 'skipped';
  const past = isPastDay(meal.date, today);
  const quickCook = !!onToggleCooked && canQuickCook(meal, today);
  const swappable = canQuickSwap(meal, today);
  return (
    <article
      className={cn(
        'group relative flex items-center gap-3 rounded-3xl p-2.5 pr-3 transition-[box-shadow,transform,border-color] duration-200',
        toPlan ? 'border border-dashed border-line-strong bg-surface/60' : 'border border-line/70 bg-surface shadow-card hover:-translate-y-px hover:shadow-lift',
        skipped && 'opacity-70',
        FOCUS_RING,
        className,
      )}
    >
      <CardOverlayButton meal={meal} onOpen={onOpen} />
      <div className="relative shrink-0">
        <MealVisual meal={meal} compact className={cn('size-[84px] rounded-2xl', (skipped || (past && toPlan)) && 'grayscale-[0.6]')} />
        {meal.status === 'cooked' && (
          <span className="absolute -top-1 -left-1 z-[2] inline-flex size-6 items-center justify-center rounded-full bg-basil-strong text-white ring-2 ring-surface" aria-hidden="true">
            <Check className="size-3.5" strokeWidth={3.5} />
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <SlotChip meal={meal} />
          <MealBadges meal={meal} size="xs" max={2} />
        </div>
          <h3
            className={cn(
              'line-clamp-2 font-display text-[16px] leading-snug font-semibold tracking-[-0.01em]',
              toPlan ? 'text-ink-soft' : 'text-ink',
              skipped && 'line-through decoration-ink-faint decoration-1',
            )}
          >
            {mealTitle(meal)}
          </h3>
        {toPlan ? (
          <>
            <p className="line-clamp-2 text-[13px] text-ink-soft">{meal.note ?? (past ? 'Rien de noté pour ce repas.' : 'Toucher pour choisir un plat')}</p>
            {swappable && (
              <div className="mt-1 flex">
                <SwapButton meal={meal} variant="row" />
              </div>
            )}
          </>
        ) : (
          <>
            <MealMeta meal={meal} persons={persons} presence={!swappable} />
            {/* Bouton à gauche : le micro flottant (en bas à droite) ne le masque jamais. */}
            {swappable && (
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                <SwapButton meal={meal} variant="row" />
                <MealPresence meal={meal} persons={persons} compact />
              </div>
            )}
            {meal.note && <MealNote meal={meal} />}
          </>
        )}
      </div>
      {quickCook && onToggleCooked && <CookToggle meal={meal} onToggle={onToggleCooked} pending={cookPending} />}
    </article>
  );
}

/** Grande carte du jour : photo pleine largeur, titre sur l'image. */
export function MealFeature({ meal, persons, today, onOpen, onToggleCooked, cookPending, className }: MealCardProps) {
  const toPlan = isToPlan(meal);
  if (toPlan) return <MealRow meal={meal} persons={persons} today={today} onOpen={onOpen} className={className} />;
  const quickCook = !!onToggleCooked && canQuickCook(meal, today);
  const skipped = meal.status === 'skipped';
  return (
    <article
      className={cn(
        'group relative overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-card transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-lift',
        skipped && 'opacity-75',
        FOCUS_RING,
        className,
      )}
    >
      <CardOverlayButton meal={meal} onOpen={onOpen} />
      <div className="relative">
        <MealVisual meal={meal} className={cn('aspect-[16/9] w-full sm:aspect-[2/1] xl:aspect-[5/2]', skipped && 'grayscale-[0.6]')} />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" aria-hidden="true" />
        <div className="absolute top-3 left-3 flex items-center gap-1.5">
          <SlotChip meal={meal} className="bg-surface/95 text-ink shadow-soft backdrop-blur" />
        </div>
        {quickCook && onToggleCooked && (
          <div className="absolute top-3 right-3">
            <CookToggle meal={meal} onToggle={onToggleCooked} pending={cookPending} onImage />
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 p-4 pt-10">
            <h3 className={cn('line-clamp-2 font-display text-[22px] leading-tight font-semibold tracking-[-0.015em] text-white drop-shadow-[0_2px_6px_rgb(0_0_0/0.35)]', skipped && 'line-through')}>
              {mealTitle(meal)}
            </h3>
        </div>
      </div>
      <div className="flex flex-col gap-2 px-4 pt-3 pb-3.5">
        <MealMeta meal={meal} persons={persons} />
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <SwapButton meal={meal} variant="feature" />
          <MealBadges meal={meal} />
        </div>
        {meal.note && <MealNote meal={meal} />}
      </div>
    </article>
  );
}

export interface MealTileProps extends MealCardProps {
  draggable?: boolean;
  onDragStart?: (e: DragEvent<HTMLElement>, meal: MealDto) => void;
  onDragEnd?: () => void;
  dragging?: boolean;
}

/** Vignette de la grille desktop (glisser-déposer). */
export function MealTile({ meal, persons, today, onOpen, onToggleCooked, cookPending, draggable, onDragStart, onDragEnd, dragging, className }: MealTileProps) {
  const toPlan = isToPlan(meal);
  const skipped = meal.status === 'skipped';
  const past = isPastDay(meal.date, today);
  const quickCook = !!onToggleCooked && canQuickCook(meal, today);
  const minutes = mealMinutes(meal);
  const present = presentPersons(meal, persons);
  const promo = useMealPromo(meal);
  return (
    <article
      draggable={draggable}
      onDragStart={(e) => onDragStart?.(e, meal)}
      onDragEnd={onDragEnd}
      className={cn(
        'group relative flex h-full flex-col overflow-hidden rounded-2xl transition-[box-shadow,transform,opacity] duration-200',
        toPlan ? 'border border-dashed border-line-strong bg-surface/50 hover:bg-surface' : 'border border-line/70 bg-surface shadow-soft hover:-translate-y-0.5 hover:shadow-lift',
        draggable && 'cursor-grab active:cursor-grabbing',
        dragging && 'scale-[0.97] opacity-40',
        skipped && 'opacity-70',
        FOCUS_RING,
        className,
      )}
    >
      <CardOverlayButton meal={meal} onOpen={onOpen} />
      <div className="relative">
        {toPlan ? (
          <MealVisual meal={meal} compact flat className={cn('aspect-[4/3] w-full', past && 'opacity-60')} />
        ) : (
          <MealVisual meal={meal} compact className={cn('aspect-[4/3] w-full', skipped && 'grayscale-[0.6]')} />
        )}
        {quickCook && onToggleCooked && (
          <div className="absolute top-1.5 right-1.5">
            <CookToggle meal={meal} onToggle={onToggleCooked} pending={cookPending} onImage small />
          </div>
        )}
        {meal.locked && meal.status === 'planned' && (
          <span className="absolute top-1.5 left-1.5 inline-flex size-7 items-center justify-center rounded-full bg-surface/95 text-aubergine-ink shadow-soft" title="Verrouillé">
            <Lock className="size-3.5" aria-hidden="true" />
            <span className="sr-only">Verrouillé</span>
          </span>
        )}
        {promo && (
          <span className="absolute right-1.5 bottom-1.5 inline-flex h-6 items-center gap-0.5 rounded-full bg-surface/95 px-1.5 text-[11px] font-bold text-tomato-ink shadow-soft backdrop-blur" title={mealPromoText(promo)}>
            <span aria-hidden="true">🏷️</span>
            <span aria-hidden="true">Promo</span>
            <span className="sr-only">{mealPromoText(promo)}</span>
          </span>
        )}
        {meal.warnings.length > 0 && meal.status === 'planned' && (
          <span className="absolute bottom-1.5 left-1.5 inline-flex h-6 items-center gap-1 rounded-full bg-danger-strong px-1.5 text-[11px] font-bold text-white shadow-soft" title={meal.warnings.join('\n')}>
            <AlertTriangle className="size-3" aria-hidden="true" />
            {meal.warnings.length}
            <span className="sr-only">avertissement(s)</span>
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1 p-2.5">
          <h3 className={cn('line-clamp-2 font-display text-[14px] leading-tight font-semibold', toPlan ? 'text-ink-soft' : 'text-ink', skipped && 'line-through decoration-1')}>
            {meal.kind === 'leftovers' && meal.leftoversOf?.recipe && !meal.titleOverride ? (
              <>
                <span className="sr-only">Restes{NBSP}: </span>
                {meal.leftoversOf.recipe.title}
              </>
            ) : (
              mealTitle(meal)
            )}
          </h3>
        {toPlan ? (
          <span className="text-[11px] font-semibold text-ink-faint">{past ? 'Rien de noté' : 'Choisir un plat'}</span>
        ) : (
          <div className="mt-auto flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-soft">
            {minutes !== null && <MinutesBadge minutes={minutes} variant="plain" className="h-auto text-[11px] [&_svg]:size-3" />}
            {meal.estimatedCostCents !== null && <span className="tabular font-semibold text-ink">{formatEuros(meal.estimatedCostCents)}</span>}
            <MealKcal meal={meal} />
            {meal.status === 'cooked' && <span className="font-bold text-basil-ink">✓ Cuisiné</span>}
            {skipped && <span className="font-semibold">{meal.skippedAction === 'postponed' ? 'Reporté' : 'Annulé'}</span>}
            {meal.kind === 'leftovers' && <span className="font-semibold text-saffron-ink">Restes</span>}
          </div>
        )}
        {!toPlan && present.length > 0 && meal.status !== 'skipped' && (
          <div className="flex items-center gap-1">
            <PersonAvatarStack persons={present} size="xs" max={4} />
            {meal.guests > 0 && <span className="tabular text-[11px] font-semibold text-ink-soft">+{meal.guests}</span>}
          </div>
        )}
        {canQuickSwap(meal, today) && <SwapButton meal={meal} variant="tile" className={toPlan ? 'mt-auto' : 'mt-1'} />}
      </div>
    </article>
  );
}
