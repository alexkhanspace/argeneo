import { useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, BookOpen, CalendarClock, Check, ChefHat, MoveRight, RefreshCw, RotateCcw, Search, Undo2, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { MealDto, RecipeSummary } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useMarkCooked, useUpdateMeal } from '@/api/queries/weeks';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { RecipePickerDialog } from '@/components/recipes/RecipePickerDialog';
import { Badge, Button, LinkButton, MinutesBadge, Sheet, toneSoft } from '@/components/ui';
import { NutritionPanel, type NutritionPanelPerson } from '@/features/nutrition';
import { cn } from '@/lib/cn';
import { formatDateFr, formatEuros, formatTimeFr, NBSP, relativeDayFr, slotLabelLong, todayIso } from '@/lib/format';
import { useIsMobile } from '@/lib/hooks';
import { slotEmoji, slotTone } from '@/lib/visual';
import { FeedbackPanel } from './FeedbackPanel';
import { MealKindPicker, MealSettings } from './MealSettings';
import { MealVisual } from './MealVisual';
import { capitalize, isCustomDish, isToPlan, KIND_META, mealMinutes, mealRecipe, mealTitle, servingsText, type PersonLite } from './meta';
import { noteWithoutPromo, useMealPromo } from './promo';
import { useSwapActions } from './QuickSwap';
import { SwapPanel } from './SwapPanel';

export interface MealSheetProps {
  meal: MealDto | null;
  persons: PersonLite[];
  onClose: () => void;
  onMove: (meal: MealDto) => void;
  onSkip: (meal: MealDto) => void;
}

function SheetSection({ title, icon, children, className }: { title: ReactNode; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('border-t border-line/70 pt-5', className)}>
      <h3 className="mb-3 flex items-center gap-2 font-display text-[17px] font-semibold text-ink">
        {icon && <span className="inline-flex text-lg leading-none [&_svg]:size-[18px] [&_svg]:text-tomato-ink">{icon}</span>}
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Feuille d'actions d'un repas (panneau bas sur mobile, latéral sur ordinateur). */
export function MealSheet({ meal, persons, onClose, onMove, onSkip }: MealSheetProps) {
  const isMobile = useIsMobile();
  return (
    <Sheet open={!!meal} onClose={onClose} title={meal ? mealTitle(meal) : 'Repas'} hideTitle side={isMobile ? 'bottom' : 'right'} width="md" className={isMobile ? 'max-h-[94dvh]' : undefined}>
      {meal && <MealSheetBody key={meal.id} meal={meal} persons={persons} onClose={onClose} onMove={onMove} onSkip={onSkip} />}
    </Sheet>
  );
}

function MealSheetBody({ meal, persons, onClose, onMove, onSkip }: MealSheetProps & { meal: MealDto }) {
  const today = todayIso();
  const [picker, setPicker] = useState(false);
  const cooked = useMarkCooked();
  const update = useUpdateMeal();
  const toPlan = isToPlan(meal);
  const recipe = mealRecipe(meal);
  const minutes = mealMinutes(meal);
  const isRecipe = meal.kind === 'recipe' && !!meal.recipe;
  const reached = meal.date <= today;
  const planned = meal.status === 'planned';
  const presentIds = new Set(meal.presentPersonIds);
  const active = persons.filter((p) => p.isActive);
  const present = active.filter((p) => presentIds.has(p.id));
  const absent = active.filter((p) => !presentIds.has(p.id));
  const feedbackPersons = [...present, ...absent];
  const nutritionPersons: NutritionPanelPerson[] = present.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, color: p.color, portionFactor: p.portionFactor ?? 1 }));
  const dayText = capitalize(relativeDayFr(meal.date, today));
  const promo = useMealPromo(meal);
  const note = promo ? noteWithoutPromo(meal.note) : meal.note;
  // Repas annulé (ou marqué non cuisiné sans report) qui avait un plat : il peut être rouvert tel quel.
  const canReplan = meal.status === 'skipped' && meal.skippedAction !== 'postponed' && (!!meal.recipe || isCustomDish(meal));

  const toggleCooked = (value: boolean) =>
    cooked.mutate(
      { id: meal.id, cooked: value },
      {
        onSuccess: () => toast.success(value ? 'Bon appétit ! Repas marqué comme cuisiné.' : 'Repas remis à « prévu ».'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  // Plat choisi dans les recettes : remplacement immédiat et toast « Remplacé par X — Annuler ».
  const swapActions = useSwapActions();
  const pickRecipe = (r: RecipeSummary) => swapActions.pick(meal, r);

  // « Replanifier ce repas » : `status: 'planned'` rouvre explicitement le repas (recette conservée).
  // Pas de mise à jour optimiste : l'écran et le message ne changent qu'une fois le serveur d'accord.
  const replan = () =>
    update.mutate(
      { id: meal.id, patch: { status: 'planned' } },
      {
        onSuccess: (saved) =>
          saved.status === 'planned'
            ? toast.success(`« ${mealTitle(saved)} » est de nouveau au menu ${dayText.toLowerCase()}.`)
            : toast.error('Le repas n’a pas pu être replanifié : il reste marqué comme non cuisiné.'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  const pickerFilter = { forPersonIds: meal.presentPersonIds };

  return (
    <div className="flex flex-col gap-5 pb-2">
      {/* En-tête visuel */}
      <div className="relative overflow-hidden rounded-3xl">
        <MealVisual meal={meal} className={toPlan ? 'h-28 w-full rounded-3xl' : 'aspect-[16/10] w-full'} />
        {!toPlan && <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" aria-hidden="true" />}
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          <span className={cn('inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-bold shadow-soft', toPlan ? toneSoft[slotTone(meal.slot)] : 'bg-surface/95 text-ink backdrop-blur')}>
            <span aria-hidden="true">{slotEmoji(meal.slot)}</span>
            {dayText} · {slotLabelLong(meal.slot)}
          </span>
        </div>
        {!toPlan && (
          <div className="absolute inset-x-0 bottom-0 p-4">
            <h2 className="font-display text-[24px] leading-tight font-semibold tracking-[-0.015em] text-white drop-shadow-[0_2px_6px_rgb(0_0_0/0.35)]">{mealTitle(meal)}</h2>
            {meal.kind === 'leftovers' && meal.leftoversOf && (
              <p className="mt-0.5 text-[13px] font-semibold text-white/85">
                Cuisiné {relativeDayFr(meal.leftoversOf.date, today)} {meal.leftoversOf.slot === 'dinner' ? 'soir' : 'midi'}
              </p>
            )}
          </div>
        )}
      </div>
      {toPlan && (
        <div className="-mt-2">
          <h2 className="font-display text-[24px] leading-tight font-semibold text-ink">À planifier</h2>
          <p className="mt-1 text-[15px] text-ink-soft">Choisissez un plat dans vos recettes, laissez Kourses proposer, ou indiquez des restes, un repas dehors ou libre.</p>
        </div>
      )}

      {/* Infos */}
      {!toPlan && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-soft">
          {minutes !== null && <MinutesBadge minutes={minutes} size="md" />}
          {meal.estimatedCostCents !== null && (
            <span className="tabular">
              <span className="font-display text-[17px] font-semibold text-ink">{formatEuros(meal.estimatedCostCents)}</span> estimé
            </span>
          )}
          {isRecipe && meal.servings > 0 && (
            <span className="tabular inline-flex items-center gap-1.5">
              <Users className="size-4" aria-hidden="true" />
              {servingsText(meal.servings)}
            </span>
          )}
          {meal.recipe?.timesCooked === 0 && planned && (
            <Badge tone="blueberry" icon="✨">
              Jamais cuisinée
            </Badge>
          )}
          {meal.locked && <Badge tone="aubergine">🔒 Verrouillé</Badge>}
        </div>
      )}

      {/* Présents */}
      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Présents à ce repas">
          {active.map((p) => (
            <span key={p.id} className={cn('inline-flex h-9 items-center gap-1.5 rounded-full pr-3 pl-1 text-[13px] font-semibold', presentIds.has(p.id) ? 'bg-surface-2 text-ink' : 'bg-transparent text-ink-faint line-through')}>
              <PersonAvatar person={p} size="sm" dimmed={!presentIds.has(p.id)} />
              {p.name}
              {!presentIds.has(p.id) && <span className="sr-only">{NBSP}(absent)</span>}
            </span>
          ))}
          {meal.guests > 0 && (
            <span className="inline-flex h-9 items-center rounded-full bg-saffron-soft px-3 text-[13px] font-semibold text-saffron-ink">
              + {meal.guests} {meal.guests > 1 ? 'invités' : 'invité'}
            </span>
          )}
          {present.length === 0 && meal.guests === 0 && <span className="text-[13px] text-ink-soft">Personne n’est à la maison pour ce repas.</span>}
        </div>
      )}

      {/* État */}
      {meal.status === 'cooked' && (
        <div className="flex items-center gap-3 rounded-2xl bg-basil-soft p-3.5 text-basil-ink">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-basil-strong text-white">
            <Check className="size-5" strokeWidth={3} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1 text-[14px] leading-snug">
            <div className="font-bold">Cuisiné{meal.cookedAt ? ` ${relativeDayFr(meal.cookedAt, today)} à ${formatTimeFr(meal.cookedAt)}` : ''}</div>
            <div className="opacity-85">Dites-nous ce que vous en avez pensé ci-dessous.</div>
          </div>
        </div>
      )}
      {meal.status === 'skipped' && (
        <div className="flex items-start gap-3 rounded-2xl bg-surface-2 p-3.5">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-3 text-ink-soft">
            {meal.skippedAction === 'postponed' ? <RotateCcw className="size-4" aria-hidden="true" /> : <Undo2 className="size-4" aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1 text-[14px] leading-snug text-ink-soft">
            <div className="font-bold text-ink">{meal.skippedAction === 'postponed' ? 'Pas cuisiné : reporté' : 'Pas cuisiné : annulé'}</div>
            {meal.skippedReason && <div>Raison{NBSP}: {meal.skippedReason}</div>}
            {meal.skippedAction === 'cancelled' && <div>Les ingrédients frais ont été rangés au placard.</div>}
          </div>
        </div>
      )}

      {/* Avertissements */}
      {meal.warnings.length > 0 && planned && (
        <ul className="flex flex-col gap-1.5 rounded-2xl border border-danger/25 bg-danger-soft p-3.5" aria-label="Avertissements">
          {meal.warnings.map((w) => (
            <li key={w} className="flex gap-2 text-[14px] leading-snug text-danger-ink">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      )}

      {promo && (
        <div className="flex items-start gap-3 rounded-2xl bg-tomato-soft p-3.5 text-tomato-ink">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-lg shadow-soft" aria-hidden="true">
            🏷️
          </span>
          <div className="min-w-0 flex-1 text-[14px] leading-snug">
            <div className="font-bold">En promo cette semaine{NBSP}: environ −{formatEuros(promo.savingsCents)} sur ce repas</div>
            <div className="opacity-90">
              {promo.items
                .slice(0, 3)
                .map((i) => `${i.name} (−${Math.round(i.discountPct)}${NBSP}%${i.endsOn ? ` jusqu’au ${formatDateFr(i.endsOn, 'short')}` : ''})`)
                .join(', ')}
            </div>
          </div>
        </div>
      )}

      {note && (
        <p className="rounded-2xl bg-saffron-soft p-3.5 text-[14px] text-saffron-ink">
          <span aria-hidden="true">📝 </span>
          {note}
        </p>
      )}

      {/* Actions principales */}
      <div className="grid grid-cols-2 gap-2">
        {toPlan && (
          <Button className="col-span-2" size="lg" leftIcon={<Search />} onClick={() => setPicker(true)}>
            Choisir dans mes recettes
          </Button>
        )}
        {isRecipe && planned && reached && (
          <Button tone="basil" leftIcon={<ChefHat />} onClick={() => toggleCooked(true)} loading={cooked.isPending}>
            Cuisiné ✓
          </Button>
        )}
        {isRecipe && planned && reached && (
          <Button variant="outline" leftIcon={<CalendarClock />} onClick={() => onSkip(meal)}>
            Pas cuisiné
          </Button>
        )}
        {meal.status === 'cooked' && (
          <Button variant="outline" leftIcon={<Undo2 />} onClick={() => toggleCooked(false)} loading={cooked.isPending} className="col-span-2">
            Annuler « cuisiné »
          </Button>
        )}
        {canReplan && (
          <Button variant="outline" leftIcon={<RefreshCw />} onClick={replan} loading={update.isPending} className="col-span-2">
            Replanifier ce repas
          </Button>
        )}
        {/* Créneau laissé par un report (aujourd'hui ou plus tard) : on peut y mettre un autre plat. */}
        {meal.status === 'skipped' && meal.skippedAction === 'postponed' && meal.date >= today && (
          <Button variant="outline" leftIcon={<Search />} onClick={() => setPicker(true)} loading={update.isPending} className="col-span-2">
            Choisir un autre plat
          </Button>
        )}
        {planned && !toPlan && (
          <Button variant="soft" leftIcon={<Search />} onClick={() => setPicker(true)}>
            Changer
          </Button>
        )}
        {planned && !toPlan && (
          <Button variant="soft" tone="blueberry" leftIcon={<MoveRight />} onClick={() => onMove(meal)}>
            Déplacer
          </Button>
        )}
      </div>

      {recipe && (
        <LinkButton to={`/recettes/${recipe.id}${isRecipe && meal.servings > 0 ? `?servings=${Math.min(50, Math.max(1, Math.round(meal.servings)))}` : ''}`} variant="ghost" leftIcon={<BookOpen />} rightIcon={<ArrowRight />} onClick={onClose} className="-mt-2 self-start">
          Voir la recette
        </LinkButton>
      )}

      {recipe && meal.status !== 'skipped' && (
        <section className="border-t border-line/70 pt-5">
          <NutritionPanel
            variant="plain"
            detail={false}
            nutrition={meal.nutrition?.perPortion}
            coverage={meal.nutrition?.coverage}
            source={meal.nutrition?.source}
            slot={meal.slot}
            showLevel={!['dessert', 'starter', 'side', 'snack'].includes(recipe.course)}
            persons={nutritionPersons.length > 1 ? nutritionPersons : undefined}
          />
        </section>
      )}

      {planned && (
        <SheetSection title={toPlan ? 'Idées de Kourses' : 'Échanger en un toucher'} icon={toPlan ? '💡' : '🔄'}>
          <SwapPanel meal={meal} />
        </SheetSection>
      )}

      {(meal.status === 'cooked' || (meal.kind === 'leftovers' && reached && meal.status === 'planned')) && (
        <SheetSection title="Votre avis" icon="⭐">
          <FeedbackPanel meal={meal} persons={feedbackPersons} />
        </SheetSection>
      )}

      {meal.status !== 'skipped' && (
        <SheetSection title="Ce repas" icon="⚙️">
          <MealSettings meal={meal} />
        </SheetSection>
      )}

      {planned && (
        <SheetSection title="Transformer en" icon="🔄">
          <MealKindPicker meal={meal} onPickRecipe={() => setPicker(true)} />
          {meal.kind !== 'recipe' && <p className="mt-2 text-xs text-ink-soft">{KIND_META[meal.kind].hint}</p>}
        </SheetSection>
      )}

      <p className="text-center text-xs text-ink-faint">
        {capitalize(formatDateFr(meal.date, 'long'))} · {slotLabelLong(meal.slot)}
      </p>

      <RecipePickerDialog open={picker} onClose={() => setPicker(false)} onPick={pickRecipe} title={`Choisir le plat — ${dayText.toLowerCase()} ${meal.slot === 'dinner' ? 'soir' : meal.slot === 'lunch' ? 'midi' : 'matin'}`} filter={pickerFilter} />
    </div>
  );
}
