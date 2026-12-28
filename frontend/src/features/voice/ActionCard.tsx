import { useState, type ComponentType } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  ArrowRight,
  BookPlus,
  CalendarClock,
  CalendarRange,
  ChefHat,
  CircleAlert,
  CircleCheck,
  Lightbulb,
  MessageCircle,
  PackageX,
  Pencil,
  PiggyBank,
  Plane,
  Refrigerator,
  RotateCcw,
  ShoppingCart,
  Shuffle,
  Star,
  type LucideProps,
} from 'lucide-react';
import type { IsoDate, PersonDto, SwapProposal, VoiceAction, VoiceActionType, VoiceMealRef } from '@shared/api-types';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { PersonAvatarStack } from '@/components/persons/PersonAvatar';
import { Badge, Button, Checkbox, FoodVisual, Spinner, toneSoft } from '@/components/ui';
import { cn } from '@/lib/cn';
import { daysBetween, formatDateFr, formatEuros, formatMinutes, formatWeekRange, NBSP, plural } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { ActionEditor } from './ActionEditors';
import { ACTION_LOOK, describeAction, isExecutable, momentFr, RATING_OPTIONS, type ActionCardState, type VoiceActionUpdate } from './model';

const ICONS: Record<VoiceActionType, ComponentType<LucideProps>> = {
  add_shopping_items: ShoppingCart,
  report_missing: PackageX,
  set_absence: Plane,
  add_recipe: BookPlus,
  add_memory_fact: Lightbulb,
  add_pantry_items: Refrigerator,
  skip_meal: CalendarClock,
  mark_cooked: ChefHat,
  swap_meal: Shuffle,
  set_budget: PiggyBank,
  generate_week: CalendarRange,
  feedback: Star,
  answer: MessageCircle,
};

export interface ActionCardProps {
  card: ActionCardState;
  today: IsoDate;
  persons: PersonDto[];
  /** Exécution globale en cours : édition et bascule « ignorer » verrouillées. */
  locked: boolean;
  onChange: (update: VoiceActionUpdate) => void;
  onToggleIgnore: (ignored: boolean) => void;
  onRetry: () => void;
  onChooseSwap: (index: number) => void;
  swapPending: boolean;
}

/** Carte d'une action comprise par l'assistant : aperçu visuel, phrase claire, édition, statut. */
export function ActionCard({ card, today, persons, locked, onChange, onToggleIgnore, onRetry, onChooseSwap, swapPending }: ActionCardProps) {
  const [editing, setEditing] = useState(false);
  const { action, status, ignored } = card;
  const look = ACTION_LOOK[action.type];
  const Icon = ICONS[action.type];
  const text = describeAction(action, today, persons);
  const executable = isExecutable(action);
  const done = status === 'done';
  const canEdit = !done && !locked && status !== 'running';
  const titleId = `${card.key}-title`;
  const showRetry = status === 'error' && !locked;
  const showEdit = canEdit && action.type !== 'answer';
  const showLink = done && !!card.result?.link;

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      aria-labelledby={titleId}
      className={cn(
        'relative overflow-hidden rounded-3xl border bg-surface shadow-card transition-[opacity,border-color] duration-200',
        done ? 'border-basil/35' : status === 'error' ? 'border-danger/40' : 'border-line/80',
        ignored && !done && 'opacity-55',
      )}
    >
      <div className="flex items-start gap-3 p-4 pb-3">
        <span className={cn('inline-flex size-11 shrink-0 items-center justify-center rounded-2xl', toneSoft[look.tone])} aria-hidden="true">
          <Icon className="size-[22px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p id={titleId} className="text-[11px] font-bold tracking-[0.08em] text-ink-soft uppercase">
            {text.title}
          </p>
          <p className={cn('mt-0.5 text-[15px] leading-snug font-semibold text-ink', ignored && !done && 'line-through decoration-ink-faint')}>{text.sentence}</p>
        </div>
        {!done && (
          <Checkbox
            size="md"
            tone="tomato"
            checked={ignored}
            disabled={locked || status === 'running' || (!executable && ignored)}
            onChange={onToggleIgnore}
            label={<span className="text-xs font-semibold text-ink-soft">Ignorer</span>}
            className="shrink-0"
          />
        )}
      </div>

      <div className="px-4">
        <ActionPreview action={action} today={today} persons={persons} />
      </div>

      {text.warning && !done && (
        <p className="mx-4 mt-3 flex items-start gap-2 rounded-2xl bg-saffron-soft px-3.5 py-2.5 text-sm text-saffron-ink">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {text.warning}
        </p>
      )}

      {editing && canEdit && (
        <div className="mx-4 mt-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
          <ActionEditor action={action} onChange={onChange} persons={persons} today={today} />
        </div>
      )}

      <div className="flex flex-col gap-2 px-4 pt-3 pb-4">
        {status === 'running' && (
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-ink-soft">
            <Spinner size="sm" label="" /> En cours…
          </p>
        )}
        {done && card.result && (
          <p className="flex items-start gap-2 text-sm font-semibold text-basil-ink">
            <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{card.result.message}</span>
          </p>
        )}
        {status === 'error' && (
          <p className="flex items-start gap-2 text-sm font-semibold text-danger-ink" role="alert">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">{card.error}</span>
          </p>
        )}
        {(showRetry || showEdit || showLink) && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {showRetry && (
              <Button size="sm" variant="soft" leftIcon={<RotateCcw />} onClick={onRetry}>
                Réessayer
              </Button>
            )}
            {showEdit && (
              <Button size="sm" variant={editing ? 'secondary' : 'ghost'} leftIcon={<Pencil />} onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
                {editing ? 'Terminer' : 'Modifier'}
              </Button>
            )}
            {showLink && card.result?.link && (
              <Link to={card.result.link.to} className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-semibold text-tomato-ink hover:bg-tomato-soft">
                {card.result.link.label}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            )}
          </div>
        )}
      </div>

      {done && card.result?.swap && <SwapChooser proposals={card.result.swap.proposals} chosen={card.result.swap.chosen} pending={swapPending} onChoose={onChooseSwap} />}
      {done && card.result?.suggestions && card.result.suggestions.length > 0 && (
        <div className="border-t border-line/70 bg-surface-2/50 px-4 py-3">
          <p className="mb-2 text-xs font-bold tracking-[0.06em] text-ink-soft uppercase">Idées de remplacement</p>
          <ul className="flex flex-col gap-1.5 text-sm text-ink">
            {card.result.suggestions.map((s, i) => (
              <li key={i} className="flex items-start gap-2">
                <span aria-hidden="true">{s.kind === 'substitute' ? '🔁' : '🍽️'}</span>
                {s.recipeId ? (
                  <Link className="font-semibold text-tomato-ink underline-offset-2 hover:underline" to={`/recettes/${s.recipeId}`}>
                    {s.text}
                  </Link>
                ) : (
                  <span>{s.text}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </motion.li>
  );
}

// ---------------------------------------------------------------------------
// Aperçus visuels
// ---------------------------------------------------------------------------

function upperFirst(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}

function MealThumb({ meal, size = 'md' }: { meal: VoiceMealRef | null | undefined; size?: 'sm' | 'md' }) {
  const box = size === 'md' ? 'size-14 rounded-2xl' : 'size-10 rounded-xl';
  if (meal?.imageUrl) return <img src={meal.imageUrl} alt="" loading="lazy" className={cn(box, 'shrink-0 object-cover')} />;
  return <FoodVisual seed={meal?.title ?? 'repas'} emoji={meal?.emoji ?? foodEmojiFor(meal?.title ?? '', '🍽️')} size={size === 'md' ? 'sm' : 'xs'} rounded={size === 'md' ? '2xl' : 'xl'} className={cn(box, 'shrink-0')} decorations={false} />;
}

function MealLine({ meal, date, slot, today, muted }: { meal: VoiceMealRef | null | undefined; date: IsoDate; slot: VoiceMealRef['slot']; today: IsoDate; muted?: boolean }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-3', muted && 'opacity-70')}>
      <MealThumb meal={meal} />
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-ink">{meal?.title ?? 'Aucun repas prévu'}</p>
        <p className="text-xs text-ink-soft">{upperFirst(momentFr(date, slot, today))}</p>
      </div>
    </div>
  );
}

function ExpiryBadge({ date, today, kind }: { date: IsoDate; today: IsoDate; kind: 'dlc' | 'ddm' | null | undefined }) {
  const left = daysBetween(today, date);
  const tone = left <= 1 ? 'danger' : left <= 3 ? 'saffron' : 'basil';
  return (
    <Badge tone={tone} size="sm">
      {(kind ?? 'dlc').toUpperCase()} {formatDateFr(date, 'numeric').slice(0, 5)}
    </Badge>
  );
}

function ActionPreview({ action, today, persons }: { action: VoiceAction; today: IsoDate; persons: PersonDto[] }) {
  switch (action.type) {
    case 'add_shopping_items':
    case 'report_missing':
      return (
        <ul className="flex flex-wrap gap-2">
          {action.items.map((item, i) => (
            <li key={i} className="flex max-w-full items-center gap-2 rounded-2xl border border-line/70 bg-surface-2/60 py-1.5 pr-3 pl-1.5">
              {item.product ? (
                <ProductThumb product={item.product} size="sm" />
              ) : (
                <FoodVisual seed={item.label} emoji={foodEmojiFor(item.label, '🛒')} size="xs" rounded="xl" decorations={false} />
              )}
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-ink">{item.label || '—'}</span>
                <span className="block truncate text-xs text-ink-soft">
                  {[item.quantityText, (item.packages ?? 1) > 1 ? `×${item.packages}` : null, item.product?.priceCents != null ? formatEuros(item.product.priceCents * Math.max(1, item.packages ?? 1)) : item.product ? null : 'hors catalogue']
                    .filter(Boolean)
                    .join(' · ') || '1 article'}
                </span>
              </span>
            </li>
          ))}
          {action.type === 'report_missing' && action.meal && (
            <li className="flex items-center">
              <MealLine meal={action.meal} date={action.meal.date} slot={action.meal.slot} today={today} />
            </li>
          )}
        </ul>
      );
    case 'add_pantry_items':
      return (
        <ul className="flex flex-wrap gap-2">
          {action.items.map((item, i) => (
            <li key={i} className="flex items-center gap-2 rounded-2xl border border-line/70 bg-surface-2/60 py-1.5 pr-2.5 pl-1.5">
              <FoodVisual seed={item.label} emoji={foodEmojiFor(item.label, '🥫')} size="xs" rounded="xl" decorations={false} />
              <span className="text-sm font-semibold text-ink">{item.label || '—'}</span>
              {item.expiryDate ? <ExpiryBadge date={item.expiryDate} today={today} kind={item.expiryKind} /> : <Badge size="sm">sans date</Badge>}
            </li>
          ))}
        </ul>
      );
    case 'set_absence': {
      const who = persons.filter((p) => action.personIds.includes(p.id));
      return (
        <div className="flex items-center gap-3 rounded-2xl bg-aubergine-soft/60 px-3 py-2.5">
          {who.length > 0 && <PersonAvatarStack persons={who} size="sm" max={5} />}
          <div className="min-w-0 text-sm text-aubergine-ink">
            <p className="font-bold">{who.map((p) => p.name).join(', ') || 'Personne sélectionnée'}</p>
            <p className="text-xs">Les portions et la liste de courses s’ajustent automatiquement.</p>
          </div>
        </div>
      );
    }
    case 'add_recipe': {
      const d = action.draft;
      const total = (d.prepMinutes ?? 0) + (d.cookMinutes ?? 0);
      return (
        <div className="flex gap-3 rounded-2xl bg-saffron-soft/50 p-3">
          <FoodVisual seed={d.title} emoji={d.emoji ?? foodEmojiFor(d.title, '🍲')} size="md" rounded="2xl" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-base font-semibold text-ink">{d.title}</p>
            <p className="mt-0.5 text-xs text-ink-soft">
              {[
                `${d.servings}${NBSP}${plural(d.servings, 'portion')}`,
                total ? formatMinutes(total) : null,
                `${d.ingredients.length}${NBSP}${plural(d.ingredients.length, 'ingrédient')}`,
                d.steps?.length ? `${d.steps.length}${NBSP}${plural(d.steps.length, 'étape')}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {d.ingredients.slice(0, 8).map((ing, i) => (
                <li key={i} className="rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-ink">
                  {foodEmojiFor(ing.name, '•')} {ing.name}
                </li>
              ))}
              {d.ingredients.length > 8 && <li className="rounded-full bg-surface px-2 py-0.5 text-xs text-ink-soft">+{d.ingredients.length - 8}</li>}
            </ul>
            {d.assumptions && d.assumptions.length > 0 && <p className="mt-2 text-xs text-saffron-ink">À vérifier{NBSP}: {d.assumptions.slice(0, 2).join(' ')}</p>}
          </div>
        </div>
      );
    }
    case 'add_memory_fact': {
      const p = persons.find((x) => x.id === action.personId);
      return (
        <blockquote className="flex items-center gap-3 rounded-2xl bg-blueberry-soft/60 px-3.5 py-2.5 text-sm text-blueberry-ink">
          {p ? <PersonAvatarStack persons={[p]} size="sm" /> : <span aria-hidden="true">💡</span>}
          <span>«{NBSP}{action.text}{NBSP}»</span>
        </blockquote>
      );
    }
    case 'skip_meal':
      return (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface-2/60 p-2.5">
          <MealLine meal={action.meal} date={action.date} slot={action.slot} today={today} />
          {action.action === 'postpone' && action.targetDate && (
            <>
              <ArrowRight className="size-5 text-ink-faint" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-ink">{upperFirst(momentFr(action.targetDate, action.targetSlot ?? action.slot, today))}</p>
                <p className="text-xs text-ink-soft">{action.targetMeal ? `échange avec « ${action.targetMeal.title} »` : 'créneau libre'}</p>
              </div>
            </>
          )}
        </div>
      );
    case 'mark_cooked':
    case 'swap_meal':
      return (
        <div className="rounded-2xl bg-surface-2/60 p-2.5">
          <MealLine meal={action.meal} date={action.date} slot={action.slot} today={today} />
        </div>
      );
    case 'feedback': {
      const r = RATING_OPTIONS.find((o) => o.value === action.rating);
      return (
        <div className="rounded-2xl bg-surface-2/60 p-2.5">
          <div className="flex items-center gap-3">
            <MealLine meal={action.meal} date={action.date} slot={action.slot} today={today} />
            <span className="ml-auto text-3xl" role="img" aria-label={r?.label}>
              {r?.emoji}
            </span>
          </div>
          {action.comment && <p className="mt-2 px-1 text-sm text-ink-soft italic">«{NBSP}{action.comment}{NBSP}»</p>}
        </div>
      );
    }
    case 'set_budget':
      return (
        <p className="flex items-baseline gap-2 rounded-2xl bg-basil-soft/60 px-3.5 py-2.5 text-basil-ink">
          <span className="tabular font-display text-2xl font-semibold">{formatEuros(action.weeklyBudgetCents)}</span>
          <span className="text-sm">par semaine</span>
        </p>
      );
    case 'generate_week':
      return (
        <div className="flex items-center gap-3 rounded-2xl bg-saffron-soft/50 px-3.5 py-2.5 text-saffron-ink">
          <span className="text-2xl" aria-hidden="true">
            🗓️
          </span>
          <div className="text-sm">
            <p className="font-bold">Semaine du {formatWeekRange(action.weekStart)}</p>
            <p className="text-xs">Gemini compose les menus selon vos recettes, le budget et les absences.</p>
          </div>
        </div>
      );
    case 'answer':
      return null;
  }
}

function SwapChooser({ proposals, chosen, pending, onChoose }: { proposals: SwapProposal[]; chosen?: number; pending: boolean; onChoose: (i: number) => void }) {
  if (!proposals.length) return null;
  return (
    <div className="border-t border-line/70 bg-surface-2/50 px-4 py-3">
      <ul className="flex flex-col gap-2">
        {proposals.map((p, i) => {
          const title = p.recipe?.title ?? p.draft?.title ?? 'Proposition';
          const emoji = p.recipe?.emoji ?? p.draft?.emoji ?? foodEmojiFor(title, '🍽️');
          const isChosen = chosen === i;
          return (
            <li key={i}>
              <button
                type="button"
                disabled={pending || chosen !== undefined}
                onClick={() => onChoose(i)}
                aria-pressed={isChosen}
                className={cn(
                  'flex min-h-14 w-full items-center gap-3 rounded-2xl border p-2 text-left transition-colors disabled:cursor-default',
                  isChosen ? 'border-basil/40 bg-basil-soft' : 'border-line bg-surface enabled:hover:border-line-strong enabled:hover:bg-surface-2',
                  chosen !== undefined && !isChosen && 'opacity-50',
                )}
              >
                {p.recipe?.imageUrl ? (
                  <img src={p.recipe.imageUrl} alt="" className="size-12 shrink-0 rounded-xl object-cover" />
                ) : (
                  <FoodVisual seed={title} emoji={emoji} size="sm" rounded="xl" decorations={false} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-ink">
                    {title}
                    {p.draft && !p.recipe && <span className="ml-1.5 align-middle text-[11px] font-bold text-aubergine-ink uppercase">nouvelle</span>}
                  </span>
                  <span className="block text-xs text-ink-soft">
                    {[p.reason, p.estimatedCostCents != null ? formatEuros(p.estimatedCostCents) : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                {isChosen ? <CircleCheck className="size-5 shrink-0 text-basil-ink" aria-hidden="true" /> : pending ? null : <ArrowRight className="size-5 shrink-0 text-ink-faint" aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
