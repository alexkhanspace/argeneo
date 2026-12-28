import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Check, Save, X } from 'lucide-react';
import type { MealSlot, RecipeCourse, RecipeDetail, RecipeFrequency } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useCreateRecipe, useUpdateRecipe } from '@/api/queries/recipes';
import { RecipeVisual } from '@/components/recipes/RecipeImage';
import { Button, Card, CardDescription, CardHeader, CardTitle, Field, Input, MinutesBadge, NumberStepper, PageHeader, SegmentedControl, Switch, TagInput, Textarea, useConfirm } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { courseEmoji, foodEmojiFor } from '@/lib/visual';
import { COURSE_OPTIONS, DIFFICULTY_OPTIONS, FREQUENCY_OPTIONS, SLOT_OPTIONS, TAG_SUGGESTIONS } from '../constants';
import type { DraftSource } from '../draft';
import { formFingerprint, formToInput, hasErrors, validateForm, type FormErrors, type RecipeFormState } from '../form';
import { quoted } from '../format';
import { AllergenPicker } from './AllergenPicker';
import { AssumptionsCard } from './AssumptionsCard';
import { EmojiPicker } from './EmojiPicker';
import { IngredientEditor } from './IngredientEditor';
import { StepEditor } from './StepEditor';

export interface RecipeFormProps {
  mode: 'create' | 'edit';
  initial: RecipeFormState;
  /** Recette modifiée (mode edit). */
  recipe?: RecipeDetail;
  /** Brouillon IA : hypothèses à relire, transcription. */
  draft?: { assumptions: string[]; transcript?: string; source?: DraftSource };
}

function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

/** Formulaire complet de recette (création, modification, relecture d'un brouillon). */
export function RecipeForm({ mode, initial, recipe, draft }: RecipeFormProps) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const create = useCreateRecipe();
  const update = useUpdateRecipe();
  const [state, setState] = useState<RecipeFormState>(initial);
  const [submitted, setSubmitted] = useState(false);
  const [showDraftCard, setShowDraftCard] = useState(!!draft);
  const formRef = useRef<HTMLFormElement>(null);
  const initialPrint = useMemo(() => formFingerprint(initial), [initial]);
  const dirty = useMemo(() => formFingerprint(state) !== initialPrint, [state, initialPrint]);
  const saving = create.isPending || update.isPending;
  const savedRef = useRef(false);

  const errors: FormErrors = submitted ? validateForm(state) : {};
  const set = <K extends keyof RecipeFormState>(key: K, value: RecipeFormState[K]) => setState((s) => ({ ...s, [key]: value }));

  // Fermeture de l'onglet avec des modifications non enregistrées.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (savedRef.current) return;
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const suggestedEmoji = foodEmojiFor(state.title || state.ingredients.find((i) => i.name.trim())?.name || '', courseEmoji(state.course));
  const totalMinutes = (Number(state.prepMinutes) || 0) + (Number(state.cookMinutes) || 0);

  const leave = async () => {
    if (dirty && !savedRef.current) {
      const ok = await confirm({
        title: mode === 'edit' ? 'Abandonner les modifications\u00A0?' : 'Abandonner cette recette\u00A0?',
        description: 'Ce que vous avez saisi ne sera pas enregistré.',
        confirmLabel: 'Abandonner',
        cancelLabel: 'Continuer',
        emoji: '📝',
      });
      if (!ok) return;
    }
    if (recipe) navigate(`/recettes/${recipe.id}`);
    else if (window.history.state?.idx > 0) navigate(-1);
    else navigate('/recettes');
  };

  const save = () => {
    setSubmitted(true);
    const errs = validateForm(state);
    if (hasErrors(errs)) {
      toast.error('Quelques champs sont à corriger avant d’enregistrer.');
      window.setTimeout(() => {
        const el = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el?.focus({ preventScroll: true });
      }, 30);
      return;
    }
    const input = formToInput(state);
    const onError = (err: unknown) => toast.error(errorMessage(err));
    if (mode === 'edit' && recipe) {
      update.mutate(
        { id: recipe.id, input },
        {
          onSuccess: (r) => {
            savedRef.current = true;
            toast.success('Modifications enregistrées');
            navigate(`/recettes/${r.id}`, { replace: true });
          },
          onError,
        },
      );
    } else {
      create.mutate(input, {
        onSuccess: (r) => {
          savedRef.current = true;
          toast.success(`${quoted(r.title)} ajoutée à vos recettes`);
          navigate(`/recettes/${r.id}`, { replace: true });
        },
        onError,
      });
    }
  };

  const title = mode === 'edit' ? 'Modifier la recette' : draft ? 'Relire la recette' : 'Nouvelle recette';
  const saveLabel = mode === 'edit' ? 'Enregistrer' : 'Ajouter la recette';

  return (
    <>
      <PageHeader
        eyebrow={mode === 'edit' ? recipe?.title : 'Carnet de recettes'}
        title={title}
        emoji={mode === 'edit' ? '✏️' : draft ? '🧐' : '📝'}
        actions={
          <div className="hidden items-center gap-2 sm:flex">
            <Button variant="ghost" onClick={() => void leave()} disabled={saving}>
              Annuler
            </Button>
            <Button leftIcon={<Save />} onClick={save} loading={saving}>
              {saveLabel}
            </Button>
          </div>
        }
      />

      {draft && showDraftCard && <AssumptionsCard assumptions={draft.assumptions} transcript={draft.transcript} source={draft.source} onDismiss={() => setShowDraftCard(false)} />}

      <form
        ref={formRef}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6"
      >
        <div className="min-w-0 space-y-5">
          <Card>
            <div className="flex items-start gap-4">
              <EmojiPicker value={state.emoji} onChange={(v) => set('emoji', v)} suggested={suggestedEmoji} seed={state.title} />
              <Field label="Titre" required error={errors.title} className="min-w-0 flex-1">
                <Input
                  value={state.title}
                  onChange={(e) => set('title', e.target.value)}
                  placeholder="Ex. Gratin dauphinois de mamie"
                  maxLength={140}
                  inputSize="lg"
                  autoFocus={mode === 'create' && !draft}
                  className="font-display font-semibold"
                />
              </Field>
            </div>
            <Field label="Description" optional className="mt-4">
              <Textarea value={state.description} onChange={(e) => set('description', e.target.value.slice(0, 2000))} rows={2} placeholder="Ce qui la rend si bonne, en une ou deux phrases." />
            </Field>
            <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-[auto_1fr_1fr]">
              <Field label="Portions" error={errors.servings} className="col-span-2 sm:col-span-1">
                <NumberStepper value={state.servings} onChange={(v) => set('servings', v)} min={1} max={50} aria-label="Nombre de portions" suffix={(v) => plural(v, 'portion')} />
              </Field>
              <Field label="Préparation" error={errors.prepMinutes}>
                <Input value={state.prepMinutes} onChange={(e) => set('prepMinutes', e.target.value.replace(/[^\d]/g, '').slice(0, 4))} inputMode="numeric" placeholder="20" rightSlot={<span className="pr-2">min</span>} />
              </Field>
              <Field label="Cuisson" error={errors.cookMinutes}>
                <Input value={state.cookMinutes} onChange={(e) => set('cookMinutes', e.target.value.replace(/[^\d]/g, '').slice(0, 4))} inputMode="numeric" placeholder="45" rightSlot={<span className="pr-2">min</span>} />
              </Field>
            </div>
            <div className="mt-5">
              <p className="mb-2 text-sm font-semibold text-ink" id="difficulte-label">
                Difficulté
              </p>
              <SegmentedControl<'1' | '2' | '3'>
                aria-label="Difficulté"
                fullWidth
                value={(state.difficulty ? String(state.difficulty) : '') as '1' | '2' | '3'}
                onChange={(v) => set('difficulty', Number(v) as 1 | 2 | 3)}
                options={DIFFICULTY_OPTIONS.map((d) => ({ value: String(d.value) as '1' | '2' | '3', label: d.label, icon: <span aria-hidden="true" className="max-sm:hidden">{d.value === 1 ? '🙂' : d.value === 2 ? '👌' : '🧑‍🍳'}</span> }))}
              />
            </div>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle icon="🧺">Ingrédients</CardTitle>
            </CardHeader>
            <IngredientEditor rows={state.ingredients} onChange={(rows) => set('ingredients', rows)} errors={errors.rows} servings={state.servings} />
            {errors.ingredients && <p className="mt-2 text-[13px] font-medium text-danger-ink">{errors.ingredients}</p>}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle icon="👩‍🍳">Préparation</CardTitle>
              <CardDescription>Une étape par bloc. Collez un texte numéroté, il est découpé en étapes.</CardDescription>
            </CardHeader>
            <StepEditor rows={state.steps} onChange={(rows) => set('steps', rows)} errors={errors.stepRows} />
            {errors.steps && <p className="mt-2 text-[13px] font-medium text-danger-ink">{errors.steps}</p>}
          </Card>
        </div>

        <aside className="min-w-0 space-y-5">
          <PreviewCard state={state} emoji={state.emoji || suggestedEmoji} totalMinutes={totalMinutes} className="hidden lg:block" />

          <Card>
            <CardHeader>
              <CardTitle icon="🍽️">Type et moments</CardTitle>
            </CardHeader>
            <p className="mb-2 text-sm font-semibold text-ink">Type de plat</p>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Type de plat">
              {COURSE_OPTIONS.map((c) => (
                <OptionTile key={c.code} selected={state.course === c.code} onClick={() => set('course', c.code as RecipeCourse)} role="radio">
                  <span aria-hidden="true">{c.emoji}</span>
                  {c.label}
                </OptionTile>
              ))}
            </div>
            <p className="mt-4 mb-2 text-sm font-semibold text-ink">Moments de la journée</p>
            <div className="flex flex-wrap gap-1.5">
              {SLOT_OPTIONS.map((s) => (
                <OptionTile key={s.value} selected={state.mealSlots.includes(s.value)} onClick={() => set('mealSlots', toggle<MealSlot>(state.mealSlots, s.value))} role="checkbox" invalid={!!errors.mealSlots}>
                  <span aria-hidden="true">{s.emoji}</span>
                  {s.label}
                </OptionTile>
              ))}
            </div>
            {errors.mealSlots && <p className="mt-1.5 text-[13px] font-medium text-danger-ink">{errors.mealSlots}</p>}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle icon="🏷️">Classement</CardTitle>
            </CardHeader>
            <Field label="Mots-clés" hint="Entrée ou virgule pour valider.">
              <TagInput value={state.tags} onChange={(v) => set('tags', v)} suggestions={TAG_SUGGESTIONS} maxTags={20} placeholder="rapide, enfants, hiver…" aria-label="Mots-clés" />
            </Field>
            <p className="mt-4 mb-2 text-sm font-semibold text-ink">On la fait…</p>
            <div className="grid gap-1.5" role="radiogroup" aria-label="Fréquence">
              {[...FREQUENCY_OPTIONS, { value: null, label: 'Sans préférence', hint: 'Le planificateur décide', emoji: '🤷' }].map((f) => {
                const on = state.frequency === f.value;
                return (
                  <button
                    key={f.label}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => set('frequency', f.value as RecipeFrequency | null)}
                    className={cn(
                      'flex min-h-12 items-center gap-3 rounded-2xl border px-3 py-2 text-left transition-colors',
                      on ? 'border-tomato/40 bg-tomato-soft' : 'border-line-strong bg-surface hover:bg-surface-2',
                    )}
                  >
                    <span className="text-xl leading-none" aria-hidden="true">
                      {f.emoji}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-semibold text-ink">{f.label}</span>
                      <span className="block text-[12.5px] text-ink-soft">{f.hint}</span>
                    </span>
                    {on && <Check className="size-4 text-tomato-ink" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <Switch className="mt-4" checked={state.isFavorite} onChange={(v) => set('isFavorite', v)} label="Favorite" description="Mise en avant dans les recettes et le planificateur." tone="tomato" />
          </Card>

          <Card>
            <CardHeader>
              <CardTitle icon="⚠️">Allergènes et régimes</CardTitle>
            </CardHeader>
            <AllergenPicker allergens={state.allergens} dietFlags={state.dietFlags} onAllergensChange={(v) => set('allergens', v)} onDietFlagsChange={(v) => set('dietFlags', v)} />
          </Card>

          <Card>
            <CardHeader>
              <CardTitle icon="👵">Son histoire</CardTitle>
            </CardHeader>
            <Field label="Source ou note" optional hint={'«\u00A0Recette de mamie\u00A0», un livre, un site…'}>
              <Input value={state.sourceNote} onChange={(e) => set('sourceNote', e.target.value.slice(0, 500))} placeholder="Recette de mamie Jeanne" />
            </Field>
            <Field label="Cuisine" optional className="mt-4">
              <Input value={state.cuisine} onChange={(e) => set('cuisine', e.target.value.slice(0, 60))} placeholder="Française, italienne, tex-mex…" />
            </Field>
          </Card>
        </aside>
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>

      <div className="fixed inset-x-0 bottom-app z-40 border-t border-line/70 bg-surface/95 px-4 pt-3 pb-3 pr-[5.5rem] backdrop-blur sm:hidden">
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => void leave()} disabled={saving} leftIcon={<X />} aria-label="Annuler" className="w-11 px-0" />
          <Button fullWidth leftIcon={<Save />} onClick={save} loading={saving}>
            {saveLabel}
          </Button>
        </div>
      </div>
    </>
  );
}

function OptionTile({ selected, onClick, role, invalid, children }: { selected: boolean; onClick: () => void; role: 'radio' | 'checkbox'; invalid?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        "relative inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-left text-[14px] font-semibold transition-colors after:absolute after:inset-x-0 after:-inset-y-0.5 after:content-['']",
        selected ? 'border-tomato/40 bg-tomato-soft text-tomato-ink' : invalid ? 'border-danger/50 bg-surface text-ink' : 'border-line-strong bg-surface text-ink hover:bg-surface-2',
      )}
    >
      {children}
    </button>
  );
}

/** Aperçu de la carte telle qu'elle apparaîtra dans le carnet. */
function PreviewCard({ state, emoji, totalMinutes, className }: { state: RecipeFormState; emoji: string; totalMinutes: number; className?: string }) {
  const title = state.title.trim() || 'Titre de la recette';
  const count = state.ingredients.filter((i) => i.name.trim()).length;
  return (
    <div className={className}>
      <p className="mb-2 px-1 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">Aperçu</p>
      <div className="overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-card">
        <div className="relative">
          <RecipeVisual recipe={{ title, emoji, imageUrl: null, course: state.course }} className="aspect-[4/3] w-full" />
          <div className="absolute top-2.5 left-2.5">
            <MinutesBadge minutes={totalMinutes || null} variant="surface" />
          </div>
        </div>
        <div className="p-4 pt-3.5">
          <p className={cn('line-clamp-2 font-display text-[19px] leading-snug font-semibold', state.title.trim() ? 'text-ink' : 'text-ink-faint')}>{title}</p>
          <p className="mt-1 text-[13px] text-ink-soft">
            {state.servings}
            {NBSP}pers. · {count}
            {NBSP}
            {plural(count, 'ingrédient')}
            {state.tags.length ? ` · ${state.tags.slice(0, 2).join(', ')}` : ''}
          </p>
        </div>
      </div>
    </div>
  );
}
