import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Lightbulb, PackageSearch, RotateCcw, Sparkles, WifiOff, X } from 'lucide-react';
import type { MealDto, ProductSummary, ReportMissingResponse, Uuid } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useReportMissing } from '@/api/queries/shopping';
import { useWeek } from '@/api/queries/weeks';
import { ProductPicker } from '@/components/catalog/ProductPicker';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { Badge, Button, Chip, Dialog, Field, IconButton, Input } from '@/components/ui';
import { addDays, mondayOf, todayIso } from '@/lib/format';
import { useOnline } from '@/lib/hooks';
import { toast } from 'sonner';

export interface MissingDialogProps {
  open: boolean;
  onClose: () => void;
  /** Hors ligne : simple ajout à la liste (source « manque »), sans placard ni suggestions. */
  onOfflineAdd: (label: string, product: ProductSummary | null) => void;
}

function mealMoment(meal: MealDto, today: string): string {
  const moment = meal.slot === 'breakfast' ? 'matin' : meal.slot === 'lunch' ? 'midi' : 'soir';
  return meal.date === today ? `ce ${moment}` : `demain ${moment}`;
}

/** Repas avec recette d'aujourd'hui et de demain (pour proposer un remplacement). */
function useUpcomingMeals(enabled: boolean) {
  const today = todayIso();
  const tomorrow = addDays(today, 1);
  const crossesWeek = mondayOf(tomorrow) !== mondayOf(today);
  const week = useWeek(mondayOf(today), { enabled });
  const nextWeek = useWeek(mondayOf(tomorrow), { enabled: enabled && crossesWeek });
  return useMemo(() => {
    const days = [...(week.data?.days ?? []), ...(crossesWeek ? (nextWeek.data?.days ?? []) : [])];
    return days
      .filter((d) => d.date === today || d.date === tomorrow)
      .flatMap((d) => d.meals)
      .filter((m) => m.kind === 'recipe' && m.status === 'planned' && m.recipe)
      .sort((a, b) => a.date.localeCompare(b.date) || ['breakfast', 'lunch', 'dinner'].indexOf(a.slot) - ['breakfast', 'lunch', 'dinner'].indexOf(b.slot));
  }, [week.data, nextWeek.data, crossesWeek, today, tomorrow]);
}

/** « Il manque… » : ajout à la liste, placard mis à jour et, pendant une recette, idées de remplacement. */
export function MissingDialog({ open, onClose, onOfflineAdd }: MissingDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Il manque…" description="Signalez ce qui est fini : c’est ajouté à la liste et retiré du placard." emoji="🫙" size="md">
      {open && <MissingBody onClose={onClose} onOfflineAdd={onOfflineAdd} />}
    </Dialog>
  );
}

function MissingBody({ onClose, onOfflineAdd }: Omit<MissingDialogProps, 'open'>) {
  const online = useOnline();
  const report = useReportMissing();
  const meals = useUpcomingMeals(online);
  const today = todayIso();
  const [label, setLabel] = useState('');
  const [product, setProduct] = useState<ProductSummary | null>(null);
  const [mealId, setMealId] = useState<Uuid | null>(null);
  const [note, setNote] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [result, setResult] = useState<{ label: string; res: ReportMissingResponse } | null>(null);
  const trimmed = label.replace(/\s+/g, ' ').trim();
  const canSubmit = !!product || !!trimmed;

  const reset = () => {
    setLabel('');
    setProduct(null);
    setMealId(null);
    setNote('');
    setResult(null);
    report.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const shown = product?.label ?? trimmed;
    if (!online) {
      onOfflineAdd(trimmed || product?.label || '', product);
      toast.success(`« ${shown} » ajouté à la liste (hors ligne).`);
      onClose();
      return;
    }
    report.mutate(
      { label: trimmed || undefined, productId: product?.id ?? null, mealId, note: note.trim() || null },
      {
        onSuccess: (res) => setResult({ label: res.item.label || shown, res }),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  if (result) return <MissingResult label={result.label} res={result.res} onAgain={reset} onClose={onClose} />;

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {!online && (
        <p className="flex items-start gap-2 rounded-2xl bg-saffron-soft px-3.5 py-2.5 text-[13px] font-medium text-saffron-ink">
          <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Hors ligne : l’article sera ajouté à la liste et synchronisé au retour du réseau (sans mise à jour du placard ni idée de remplacement).
        </p>
      )}

      {product ? (
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2 p-2.5">
          <ProductThumb product={product} size="sm" />
          <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">{product.label}</p>
          <IconButton aria-label="Retirer le produit choisi" icon={<X />} size="sm" onClick={() => setProduct(null)} />
        </div>
      ) : (
        <Field label="Qu’est-ce qui manque ?">
          <div className="flex gap-2">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Beurre, crème, lait…" maxLength={120} autoComplete="off" data-autofocus="true" className="flex-1" />
            <IconButton aria-label="Choisir dans le catalogue" icon={<PackageSearch />} variant="soft" tone="blueberry" onClick={() => setPickerOpen(true)} />
          </div>
        </Field>
      )}

      {online && meals.length > 0 && (
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold text-ink">En pleine recette ?</legend>
          <p className="-mt-1 mb-2 text-[13px] text-ink-soft">Choisissez le repas : Kourses propose un remplacement ou un autre plat.</p>
          <div className="flex flex-wrap gap-2">
            {meals.map((m) => (
              <Chip key={m.id} selected={mealId === m.id} tone="saffron" icon={m.recipe?.emoji ?? '🍽️'} onClick={() => setMealId(mealId === m.id ? null : m.id)}>
                {(m.title ?? m.recipe?.title ?? 'Repas') + ' · ' + mealMoment(m, today)}
              </Chip>
            ))}
          </div>
        </fieldset>
      )}

      {online && (
        <Field label="Note" optional>
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Ex. le grand pot" autoComplete="off" />
        </Field>
      )}

      <div className="mt-1 flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onClose}>
          Annuler
        </Button>
        <Button type="submit" tone="tomato" disabled={!canSubmit} loading={report.isPending}>
          {mealId ? 'Signaler et chercher une idée' : 'Signaler le manque'}
        </Button>
      </div>

      <ProductPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        initialQuery={trimmed}
        title="Qu’est-ce qui manque ?"
        onPick={(p) => {
          setProduct(p);
          setLabel('');
        }}
      />
    </form>
  );
}

function MissingResult({ label, res, onAgain, onClose }: { label: string; res: ReportMissingResponse; onAgain: () => void; onClose: () => void }) {
  const substitutes = res.suggestions.filter((s) => s.kind === 'substitute');
  const others = res.suggestions.filter((s) => s.kind === 'other_recipe');
  const used = res.pantryItemsUsed ?? [];
  return (
    <div className="flex flex-col gap-4" aria-live="polite">
      <div className="flex items-center gap-3 rounded-2xl bg-basil-soft px-4 py-3">
        <span className="text-2xl leading-none" aria-hidden="true">
          {res.alreadyListed ? '📝' : '✅'}
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-ink">{res.alreadyListed ? `« ${label} » était déjà sur la liste` : `« ${label} » ajouté à la liste`}</p>
          {used.length > 0 && (
            <p className="text-[13px] text-basil-ink">
              Retiré du placard : {used.map((u) => u.label).join(', ')}
            </p>
          )}
        </div>
      </div>

      {res.suggestions.length > 0 && (
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="font-display text-lg font-semibold text-ink">Idées pour continuer</h3>
            {res.suggestionsSource && (
              <Badge tone={res.suggestionsSource === 'gemini' ? 'aubergine' : 'neutral'} icon={res.suggestionsSource === 'gemini' ? <Sparkles /> : <Lightbulb />}>
                {res.suggestionsSource === 'gemini' ? 'Proposé par Gemini' : 'Astuces Kourses'}
              </Badge>
            )}
          </div>
          <ul className="flex flex-col gap-2">
            {substitutes.map((s, i) => (
              <li key={`s${i}`} className="flex items-start gap-3 rounded-2xl border border-saffron/30 bg-saffron-soft/60 px-3.5 py-3">
                <span className="text-xl leading-none" aria-hidden="true">
                  💡
                </span>
                <p className="min-w-0 text-[15px] text-ink">{s.text}</p>
              </li>
            ))}
            {others.map((s, i) => (
              <li key={`o${i}`} className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2 px-3.5 py-3">
                <span className="text-xl leading-none" aria-hidden="true">
                  🍽️
                </span>
                <p className="min-w-0 flex-1 text-[15px] text-ink">{s.text}</p>
                {s.recipeId && (
                  <Link to={`/recettes/${s.recipeId}`} onClick={onClose} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-tomato-ink hover:bg-tomato-soft">
                    Voir
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-1 flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:justify-end">
        <Button variant="ghost" leftIcon={<RotateCcw />} onClick={onAgain}>
          Signaler autre chose
        </Button>
        <Button tone="basil" onClick={onClose} data-autofocus="true">
          C’est noté
        </Button>
      </div>
    </div>
  );
}
