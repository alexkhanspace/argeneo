import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Check, PenLine, RefreshCw, Sparkles, Tag, Wand2 } from 'lucide-react';
import type { DealPromo, RecipeDraft } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { isAiUnavailableError } from '@/api/queries/ai';
import { useDeals } from '@/api/queries/deals';
import { useCreateRecipe, useSuggestRecipes } from '@/api/queries/recipes';
import { ProductImage } from '@/components/catalog/ProductThumb';
import { Button, Chip, Dialog, EmptyState, Field, FoodVisual, MinutesBadge, NumberStepper, Skeleton, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { discountText, prettyProductLabel } from '@/features/deals/format';
import { COURSE_BY_CODE } from './constants';
import { quoted } from './format';
import { draftToInput } from './draft';

const IDEA_PROMPTS = ['Rapide pour les soirs de semaine', 'Plutôt végétarien', 'Petit budget', 'De saison', 'Que les enfants aiment', 'Pour recevoir'];
const PROMO_PROMPTS = ['Plat complet pas cher', 'Rapide pour les soirs de semaine', 'Que les enfants aiment', 'À préparer à l’avance', 'Plutôt végétarien'];

/** Hypothèse de Gemini qui parle des promotions (« Profite des promotions de la semaine : … »). */
export function promoAssumption(draft: RecipeDraft): string | null {
  return draft.assumptions?.find((a) => /promo/i.test(a)) ?? null;
}

export interface SuggestionsDialogProps {
  open: boolean;
  onClose: () => void;
  /** Idées qui utilisent les promotions alimentaires de la semaine (POST /recipes/suggest { usePromos: true }). */
  promos?: boolean;
}

/** « Idées de Gemini » : recettes nouvelles adaptées au foyer (avec les promos de la semaine si `promos`), à relire et adopter. */
export function SuggestionsDialog({ open, onClose, promos = false }: SuggestionsDialogProps) {
  const navigate = useNavigate();
  const suggest = useSuggestRecipes();
  const create = useCreateRecipe();
  const [instructions, setInstructions] = useState('');
  const [count, setCount] = useState(3);
  const deals = useDeals({}, { enabled: open && promos });
  const prompts = promos ? PROMO_PROMPTS : IDEA_PROMPTS;
  const [drafts, setDrafts] = useState<RecipeDraft[] | null>(null);
  const [adopted, setAdopted] = useState<Record<number, string>>({});
  const [savingIndex, setSavingIndex] = useState<number | null>(null);

  // Chaque ouverture repart des réglages, sans les idées précédentes.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDrafts(null);
      setAdopted({});
    }
  }
  const { reset } = suggest;
  useEffect(() => {
    if (open) reset();
  }, [open, reset]);

  const run = () => {
    setAdopted({});
    suggest.mutate(
      { count, instructions: instructions.trim() || undefined, usePromos: promos || undefined },
      {
        onSuccess: (res) => setDrafts(res),
      },
    );
  };

  const review = (draft: RecipeDraft) => {
    onClose();
    navigate('/recettes/nouvelle', { state: { draft: { ...draft, origin: draft.origin ?? 'gemini' }, source: 'suggestion' } });
  };

  const saveAsIs = (draft: RecipeDraft, index: number) => {
    setSavingIndex(index);
    create.mutate(draftToInput({ ...draft, origin: draft.origin ?? 'gemini' }), {
      onSuccess: (recipe) => {
        setAdopted((a) => ({ ...a, [index]: recipe.id }));
        toast.success(`${quoted(recipe.title)} ajoutée à vos recettes`, {
          action: { label: 'Voir', onClick: () => navigate(`/recettes/${recipe.id}`) },
        });
      },
      onError: (err) => toast.error(errorMessage(err)),
      onSettled: () => setSavingIndex(null),
    });
  };

  const aiDown = suggest.isError && isAiUnavailableError(suggest.error);
  const showForm = !suggest.isPending && !drafts && !suggest.isError;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={promos ? 'Idées avec les promos' : 'Idées de Gemini'}
      description={
        promos
          ? 'Des recettes nouvelles qui tirent parti des promotions Leclerc de la semaine, adaptées à votre foyer (allergies, goûts, budget). Rien n’est enregistré sans votre accord.'
          : 'Des recettes nouvelles pensées pour votre foyer : profils, allergies, saison et budget. Rien n’est enregistré sans votre accord.'
      }
      emoji={promos ? '🏷️' : '✨'}
      size="lg"
      footer={
        showForm ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Annuler
            </Button>
            <Button tone="aubergine" leftIcon={<Wand2 />} onClick={run}>
              Proposer {count}
              {NBSP}
              {plural(count, 'idée')}
            </Button>
          </>
        ) : drafts && drafts.length > 0 ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Fermer
            </Button>
            <Button variant="outline" leftIcon={<RefreshCw />} onClick={run}>
              D’autres idées
            </Button>
          </>
        ) : undefined
      }
    >
      {showForm && (
        <div className="space-y-5">
          {promos && <PromoPreview promos={deals.data?.promos} loading={deals.isPending} total={deals.data?.totalPromos ?? 0} />}
          <Field label="Une envie particulière ?" optional hint="Gemini évite déjà les allergènes et les recettes que vous connaissez.">
            <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value.slice(0, 1000))} rows={2} placeholder="Ex. un plat au four réconfortant, sans trop de vaisselle" />
          </Field>
          <div className="flex flex-wrap gap-2" aria-label="Envies fréquentes">
            {prompts.map((p) => {
              const on = instructions.toLowerCase().includes(p.toLowerCase());
              return (
                <Chip
                  key={p}
                  size="sm"
                  tone="aubergine"
                  selected={on}
                  onClick={() =>
                    setInstructions((cur) => {
                      if (on) return cur.replace(new RegExp(`(,\\s*)?${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), '').replace(/^,\s*/, '').trim();
                      return cur.trim() ? `${cur.trim()}, ${p.toLowerCase()}` : p;
                    })
                  }
                >
                  {p}
                </Chip>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-surface-2 px-4 py-3">
            <div>
              <p className="text-[15px] font-semibold text-ink">Nombre d’idées</p>
              <p className="text-[13px] text-ink-soft">Entre 1 et 6 propositions.</p>
            </div>
            <NumberStepper value={count} onChange={setCount} min={1} max={6} aria-label="Nombre d’idées" size="sm" />
          </div>
        </div>
      )}

      {suggest.isPending && (
        <div aria-live="polite" aria-busy="true">
          <p className="mb-4 flex items-center gap-2 text-[15px] font-semibold text-aubergine-ink">
            <Sparkles className="size-[18px] animate-pulse" aria-hidden="true" />
            {promos ? 'Gemini compare les promos de la semaine…' : 'Gemini feuillette ses carnets…'}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {Array.from({ length: count }, (_, i) => (
              <div key={i} className="overflow-hidden rounded-3xl border border-line/70">
                <Skeleton className="aspect-[16/9] w-full rounded-none" />
                <div className="space-y-2 p-4">
                  <Skeleton shape="text" className="h-4 w-3/4" />
                  <Skeleton shape="text" className="w-full" />
                  <Skeleton shape="text" className="w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {suggest.isError && (
        <EmptyState
          size="sm"
          emoji={aiDown ? '🔌' : '😕'}
          tone="aubergine"
          title={aiDown ? 'L’assistant IA n’est pas disponible' : 'Les idées n’ont pas pu être préparées'}
          description={
            aiDown ? (
              <>
                Les idées de recettes demandent l’assistant IA, qui ne répond pas pour le moment. En attendant, saisissez une recette à la main
                {promos ? ' ou parcourez vos recettes qui profitent déjà des promos' : ''}.
                <span className="mt-1.5 block text-xs text-ink-faint">{errorMessage(suggest.error)}</span>
              </>
            ) : (
              errorMessage(suggest.error)
            )
          }
          action={
            aiDown && promos ? (
              <Button
                variant="outline"
                leftIcon={<Tag />}
                onClick={() => {
                  onClose();
                  navigate('/recettes?promo=1');
                }}
              >
                Voir les recettes en promo
              </Button>
            ) : (
              <Button variant="outline" leftIcon={<RefreshCw />} onClick={run}>
                Réessayer
              </Button>
            )
          }
          secondaryAction={
            <Button
              variant="ghost"
              leftIcon={<PenLine />}
              onClick={() => {
                onClose();
                navigate('/recettes/nouvelle');
              }}
            >
              Saisir une recette à la main
            </Button>
          }
        />
      )}

      {drafts && !suggest.isPending && !suggest.isError && (
        drafts.length === 0 ? (
          <EmptyState
            size="sm"
            emoji="🤔"
            tone="aubergine"
            title="Aucune idée compatible"
            description="Gemini n’a rien trouvé qui respecte toutes les allergies et régimes du foyer. Reformulez votre envie ou réessayez."
            action={
              <Button variant="outline" onClick={() => setDrafts(null)}>
                Modifier ma demande
              </Button>
            }
          />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {drafts.map((d, i) => (
              <DraftIdeaCard
                key={`${d.title}-${i}`}
                draft={d}
                adoptedId={adopted[i]}
                saving={savingIndex === i}
                disabled={savingIndex !== null}
                onReview={() => review(d)}
                onSave={() => saveAsIs(d, i)}
                onOpen={(id) => {
                  onClose();
                  navigate(`/recettes/${id}`);
                }}
              />
            ))}
          </ul>
        )
      )}
    </Dialog>
  );
}

interface DraftIdeaCardProps {
  draft: RecipeDraft;
  adoptedId?: string;
  saving: boolean;
  disabled: boolean;
  onReview: () => void;
  onSave: () => void;
  onOpen: (id: string) => void;
}

/** Promotions dont l'assistant va s'inspirer (aperçu du formulaire « Idées avec les promos »). */
function PromoPreview({ promos, loading, total }: { promos: DealPromo[] | undefined; loading: boolean; total: number }) {
  if (loading) return <Skeleton className="h-[92px] w-full rounded-2xl" />;
  const shown = (promos ?? []).slice(0, 6);
  if (!shown.length) {
    return (
      <p className="flex gap-2 rounded-2xl bg-saffron-soft p-3.5 text-[13px] leading-snug text-saffron-ink">
        <span aria-hidden="true">🪙</span>
        <span>Aucune promotion utile en cuisine cette semaine{NBSP}: l’assistant proposera des recettes particulièrement économiques.</span>
      </p>
    );
  }
  return (
    <div className="rounded-2xl bg-tomato-soft/60 p-3.5">
      <p className="mb-2.5 flex items-center gap-1.5 text-[13px] font-bold text-tomato-ink">
        <Tag className="size-4" aria-hidden="true" />
        L’assistant s’inspire de {total > shown.length ? `${total}${NBSP}promos, dont` : 'ces promos'}{NBSP}:
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {shown.map((p) => (
          <li key={p.product.id} className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full bg-surface pr-2.5 pl-1 shadow-soft" title={p.product.label}>
            <ProductImage product={p.product} className="size-6 rounded-full" emojiClassName="text-[13px]" />
            <span className="max-w-[9.5rem] truncate text-[13px] font-semibold text-ink">{prettyProductLabel(p.product.label)}</span>
            <span className="tabular shrink-0 text-xs font-bold text-tomato-ink">{discountText(p.discountPct)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DraftIdeaCard({ draft, adoptedId, saving, disabled, onReview, onSave, onOpen }: DraftIdeaCardProps) {
  const minutes = (draft.prepMinutes ?? 0) + (draft.cookMinutes ?? 0);
  const course = draft.course ? COURSE_BY_CODE[draft.course] : null;
  const n = draft.ingredients.length;
  const promoNote = promoAssumption(draft);
  return (
    <li className={cn('flex flex-col overflow-hidden rounded-3xl border bg-surface shadow-soft transition-colors', adoptedId ? 'border-basil/40' : 'border-line/70')}>
      <div className="relative">
        <FoodVisual seed={draft.title} emoji={draft.emoji || foodEmojiFor(draft.title)} size="fill" className="aspect-[16/9] w-full" />
        <div className="absolute top-2.5 left-2.5 flex gap-1.5">
          <MinutesBadge minutes={minutes || null} variant="surface" />
          {course && (
            <span className="inline-flex h-6 items-center gap-1 rounded-full bg-surface/90 px-2 text-xs font-semibold text-ink shadow-soft backdrop-blur">
              <span aria-hidden="true">{course.emoji}</span>
              {course.label}
            </span>
          )}
        </div>
        {adoptedId && (
          <span className="absolute top-2.5 right-2.5 inline-flex h-7 items-center gap-1 rounded-full bg-basil-strong px-2.5 text-xs font-bold text-white shadow-soft">
            <Check className="size-3.5" aria-hidden="true" />
            Ajoutée
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="font-display text-lg leading-snug font-semibold text-ink">{draft.title}</h3>
        {draft.description && <p className="mt-1 line-clamp-3 text-sm leading-snug text-ink-soft">{draft.description}</p>}
        {promoNote && (
          <p className="mt-2 flex gap-1.5 rounded-xl bg-tomato-soft px-2.5 py-1.5 text-[13px] leading-snug font-medium text-tomato-ink">
            <span aria-hidden="true">🏷️</span>
            <span>{promoNote}</span>
          </p>
        )}
        <p className="mt-2 text-[13px] font-medium text-ink-soft">
          {n}
          {NBSP}
          {plural(n, 'ingrédient')} · {draft.servings}
          {NBSP}
          {plural(draft.servings, 'portion')}
          {draft.tags?.length ? ` · ${draft.tags.slice(0, 2).join(', ')}` : ''}
        </p>
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          {adoptedId ? (
            <Button size="sm" variant="soft" tone="basil" onClick={() => onOpen(adoptedId)}>
              Voir la fiche
            </Button>
          ) : (
            <>
              <Button size="sm" onClick={onReview} disabled={disabled} leftIcon={<PenLine />}>
                Relire et adopter
              </Button>
              <Button size="sm" variant="ghost" onClick={onSave} loading={saving} disabled={disabled && !saving}>
                Ajouter tel quel
              </Button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}
