import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarCheck2, Check, CircleHelp, RefreshCw, Sparkles, Wand2 } from 'lucide-react';
import type { BudgetAdvice, HouseholdSettings, Uuid, WeekDetail } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useDeals } from '@/api/queries/deals';
import { useGenerateWeek } from '@/api/queries/weeks';
import { Badge, BudgetGauge, Button, Dialog, Field, Input, NumberStepper, SegmentedControl, Switch, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, formatWeekRange, NBSP, plural, todayIso } from '@/lib/format';
import { savingRecipes } from '@/features/deals/format';
import { allMeals, isToPlan, promoSavingsNote, splitNotes, weekSlots, weekStats } from './meta';
import { promoCutoff } from './promo';
import { InstructionChips } from './InstructionChips';

export interface GenerateDialogProps {
  open: boolean;
  onClose: () => void;
  week: WeekDetail;
  settings: HouseholdSettings | undefined;
  householdBudgetCents: number | null;
  aiConfigured: boolean;
  advice: BudgetAdvice | undefined;
}

type Step = 'form' | 'running' | 'done' | 'error';

/** Délai minimal de l'animation (évite un clignotement quand l'heuristique répond en 50 ms). */
const MIN_ANIMATION_MS = 1400;

/**
 * Dialogue « Générer la semaine » : consignes, budget, nouveautés ; animation puis résultat.
 * Monter avec une `key` renouvelée à chaque ouverture pour repartir du formulaire.
 */
export function GenerateDialog(props: GenerateDialogProps) {
  const [step, setStep] = useState<Step>('form');
  const [result, setResult] = useState<WeekDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiRequested, setAiRequested] = useState(false);
  const [economyRequested, setEconomyRequested] = useState(false);
  // Semaine avant la génération : la page reçoit aussitôt la nouvelle version (cache), il faut
  // comparer avec l'ancienne pour compter les repas changés.
  const [before, setBefore] = useState<WeekDetail | null>(null);
  const close = () => {
    if (step === 'running') return;
    props.onClose();
  };
  const title = step === 'running' ? 'On compose votre semaine…' : step === 'done' ? 'Votre semaine est prête' : step === 'error' ? 'La génération a échoué' : 'Générer la semaine';
  const description = step === 'form' ? `Semaine du ${formatWeekRange(props.week.startDate)} : Kourses remplit les repas à venir à partir de vos recettes, de vos goûts et de votre budget.` : undefined;

  return (
    <Dialog open={props.open} onClose={close} title={title} description={description} emoji={step === 'done' ? '🎉' : step === 'error' ? '😕' : step === 'form' ? '🪄' : undefined} dismissible={step !== 'running'} size="md">
      {step === 'form' && (
        <GenerateForm
          {...props}
          onStart={(ai, economy) => {
            setBefore(props.week);
            setAiRequested(ai);
            setEconomyRequested(economy);
            setStep('running');
          }}
          onDone={(week) => {
            setResult(week);
            setStep('done');
          }}
          onError={(message) => {
            setError(message);
            setStep('error');
          }}
        />
      )}
      {step === 'running' && <CookingAnimation ai={aiRequested} economy={economyRequested} />}
      {step === 'done' && result && (
        <GenerationResult week={result} previous={before ?? props.week} advice={props.advice} onClose={props.onClose} aiRequested={aiRequested} economyRequested={economyRequested} />
      )}
      {step === 'error' && (
        <div className="flex flex-col gap-5">
          <p className="rounded-2xl bg-danger-soft p-4 text-[15px] text-danger-ink" role="alert">
            {error}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={props.onClose}>
              Fermer
            </Button>
            <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => setStep('form')}>
              Modifier et réessayer
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

interface FormProps extends GenerateDialogProps {
  onStart: (ai: boolean, economy: boolean) => void;
  onDone: (week: WeekDetail) => void;
  onError: (message: string) => void;
}

function parseEuros(text: string): number | null | 'invalid' {
  const t = text.trim().replace(/\s/g, '').replace('€', '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 10_000) return 'invalid';
  return Math.round(n * 100);
}

function GenerateForm({ week, settings, householdBudgetCents, aiConfigured, advice, onClose, onStart, onDone, onError }: FormProps) {
  const today = todayIso();
  const generate = useGenerateWeek();
  const stats = weekStats(week);
  const initialBudget = week.budgetCents ?? householdBudgetCents;
  const [budgetText, setBudgetText] = useState(initialBudget !== null ? String(initialBudget / 100).replace('.', ',') : '');
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [instructions, setInstructions] = useState('');
  const [newMax, setNewMax] = useState(Math.min(7, Math.max(0, settings?.newRecipesPerWeek ?? 1)));
  const [keepLocked, setKeepLocked] = useState(true);
  const [useAi, setUseAi] = useState(aiConfigured);
  // Mode économies : prérempli avec le réglage du foyer (Réglages > Mode économies par défaut).
  const [economy, setEconomy] = useState(settings?.economyMode === true);
  const deals = useDeals();
  const cutoff = promoCutoff(week.startDate, today);
  const promoRecipeCount = savingRecipes(deals.data).filter((r) => r.promoIngredients.some((i) => !i.endsOn || i.endsOn >= cutoff)).length;

  const slots = useMemo(() => new Set(weekSlots(week)), [week]);
  const upcoming = useMemo(() => allMeals(week).filter((m) => slots.has(m.slot) && m.status === 'planned' && m.date >= today), [week, slots, today]);
  const emptyIds: Uuid[] = upcoming.filter(isToPlan).map((m) => m.id);
  const fillableAll = upcoming.filter((m) => !(keepLocked && m.locked));
  const replaced = fillableAll.filter((m) => !isToPlan(m)).length;
  const [scope, setScope] = useState<'all' | 'empty'>(emptyIds.length > 0 && replaced > 0 ? 'empty' : 'all');
  const showScope = emptyIds.length > 0 && replaced > 0;
  const targetCount = scope === 'empty' && showScope ? emptyIds.length : fillableAll.length;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const budget = parseEuros(budgetText);
    if (budget === 'invalid') {
      setBudgetError('Indiquez un montant entre 0 et 10 000 €.');
      return;
    }
    onStart(aiConfigured && useAi, economy);
    const started = Date.now();
    try {
      const res = await generate.mutateAsync({
        start: week.startDate,
        request: {
          budgetCents: budget,
          instructions: instructions.trim() || undefined,
          keepLocked,
          newRecipesMax: newMax,
          useAi: aiConfigured ? useAi : false,
          economy,
          mealIds: scope === 'empty' && showScope ? emptyIds : undefined,
        },
      });
      const wait = MIN_ANIMATION_MS - (Date.now() - started);
      if (wait > 0) await new Promise((r) => window.setTimeout(r, wait));
      onDone(res);
    } catch (err) {
      const wait = 600 - (Date.now() - started);
      if (wait > 0) await new Promise((r) => window.setTimeout(r, wait));
      onError(err instanceof ApiError && err.status === 409 ? `${err.message} Tous les repas à venir sont déjà fixés (verrouillés, cuisinés ou passés).` : errorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      {showScope && (
        <Field label="Repas à remplir">
          <SegmentedControl
            aria-label="Repas à remplir"
            value={scope}
            onChange={setScope}
            fullWidth
            options={[
              { value: 'empty', label: `Les vides (${emptyIds.length})` },
              { value: 'all', label: `Tous à venir (${fillableAll.length})` },
            ]}
          />
        </Field>
      )}

      <Field
        label="Consignes pour cette semaine"
        optional
        hint="Appliquées comme des règles, avec ou sans IA, en plus de vos consignes permanentes : jours, midi ou soir, « à chaque repas », « pas de… »."
      >
        <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} maxLength={1000} rows={2} placeholder="Ex. viande à chaque repas, poisson le vendredi, rien de long mercredi…" />
      </Field>
      <InstructionChips value={instructions} onChange={setInstructions} maxLength={1000} className="-mt-3" />

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Budget de la semaine" error={budgetError} hint={advice ? `Conseillé${NBSP}: ${formatEuros(advice.recommendedCents, { compact: true })}` : undefined}>
          <Input
            inputMode="decimal"
            value={budgetText}
            onChange={(e) => {
              setBudgetText(e.target.value);
              setBudgetError(null);
            }}
            placeholder="Aucun"
            rightSlot={<span className="text-sm font-semibold text-ink-soft">€</span>}
          />
        </Field>
        <Field label="Nouvelles recettes" hint={aiConfigured && useAi ? 'Au plus, proposées par l’IA.' : 'Avec l’assistant IA uniquement.'}>
          <NumberStepper aria-label="Nombre maximum de nouvelles recettes" value={newMax} onChange={setNewMax} min={0} max={7} suffix={(v) => (v > 1 ? 'nouveautés' : 'nouveauté')} disabled={!aiConfigured || !useAi} />
        </Field>
      </div>

      <div className={cn('rounded-2xl border p-4 transition-colors duration-200', economy ? 'border-basil/30 bg-basil-soft' : 'border-line/70 bg-surface')}>
        <Switch
          checked={economy}
          onChange={setEconomy}
          label={
            <span className="inline-flex items-center gap-1.5">
              Mode économies <span aria-hidden="true">💰</span>
            </span>
          }
          description={
            <>
              Kourses privilégie les plats les moins chers par portion et les recettes qui profitent des promotions Leclerc de la semaine, sans oublier la variété ni les
              allergies.
              {promoRecipeCount > 0 && (
                <span className="mt-1 block font-semibold text-basil-ink">
                  🏷️ {promoRecipeCount} {plural(promoRecipeCount, 'de vos recettes profite', 'de vos recettes profitent')} des promos cette semaine.
                </span>
              )}
            </>
          }
        />
      </div>

      <div className="flex flex-col gap-3 rounded-2xl bg-surface-2 p-4">
        <Switch
          checked={keepLocked}
          onChange={setKeepLocked}
          label="Conserver les repas verrouillés"
          description={stats.lockedCount ? `${stats.lockedCount} ${plural(stats.lockedCount, 'repas verrouillé', 'repas verrouillés')} ${keepLocked ? 'resteront tels quels' : 'seront aussi remplacés'}.` : 'Aucun repas verrouillé pour l’instant (🔒 depuis la fiche d’un repas).'}
        />
        {aiConfigured ? (
          <Switch checked={useAi} onChange={setUseAi} label="Utiliser l’assistant IA" description={useAi ? 'Gemini compose le menu ; sans réponse, Kourses prend le relais.' : 'Menu composé par Kourses à partir de vos recettes, sans IA.'} />
        ) : (
          <p className="flex items-start gap-2 text-[13px] text-ink-soft">
            <span aria-hidden="true">🤖</span>
            <span>L’assistant IA n’est pas configuré{NBSP}: Kourses compose le menu à partir de vos recettes (fréquences, notes, budget, placard).</span>
          </p>
        )}
      </div>

      <p className={cn('text-[13px]', replaced > 0 && scope === 'all' ? 'text-saffron-ink' : 'text-ink-soft')} aria-live="polite">
        {targetCount === 0
          ? 'Aucun repas à venir à remplir : ils sont déjà cuisinés, passés ou verrouillés.'
          : `${targetCount} ${plural(targetCount, 'repas sera rempli', 'repas seront remplis')}${scope === 'all' && replaced > 0 ? `, dont ${replaced} déjà ${plural(replaced, 'prévu', 'prévus')} (remplacé${replaced > 1 ? 's' : ''})` : ''}.`}
      </p>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose}>
          Annuler
        </Button>
        <Button type="submit" leftIcon={<Wand2 />} disabled={targetCount === 0}>
          Générer
        </Button>
      </div>
    </form>
  );
}

const STEPS_AI = ['On relit vos recettes préférées…', 'On vérifie les allergies et les régimes…', 'On demande des idées à l’assistant…', 'On équilibre le budget…', 'On dresse la table…'];
const STEPS_LOCAL = ['On relit vos recettes préférées…', 'On vérifie les allergies et les régimes…', 'On évite les répétitions…', 'On équilibre le budget…', 'On dresse la table…'];
/** Étape « promos » insérée avant l'équilibre du budget en mode économies. */
const STEP_PROMOS = 'On épluche les promos de la semaine…';
const INGREDIENTS = ['🥕', '🍅', '🧄', '🧀', '🥦', '🍗', '🌿', '🍋', '🥔', '🧅'];

/** Animation « marmite » pendant la génération. */
function CookingAnimation({ ai, economy }: { ai: boolean; economy: boolean }) {
  const base = ai ? STEPS_AI : STEPS_LOCAL;
  const steps = economy ? [...base.slice(0, 3), STEP_PROMOS, ...base.slice(3)] : base;
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setI((n) => Math.min(n + 1, steps.length - 1)), 1100);
    return () => window.clearInterval(t);
  }, [steps.length]);
  return (
    <div className="flex flex-col items-center py-4 text-center" role="status" aria-live="polite">
      <div className="relative mb-6 flex size-44 items-end justify-center" aria-hidden="true">
        <div className="absolute inset-4 rounded-full bg-[radial-gradient(circle,var(--color-saffron-soft),transparent_70%)]" />
        {INGREDIENTS.map((emoji, k) => (
          <motion.span
            key={emoji}
            className="absolute bottom-14 text-2xl"
            style={{ left: `${12 + ((k * 37) % 76)}%` }}
            initial={{ y: 0, opacity: 0, scale: 0.6 }}
            animate={{ y: [-10, -110], opacity: [0, 1, 0], scale: [0.6, 1, 0.8], rotate: [0, k % 2 ? 40 : -40] }}
            transition={{ duration: 2.2, repeat: Infinity, delay: k * 0.22, ease: 'easeOut' }}
          >
            {emoji}
          </motion.span>
        ))}
        <motion.span className="relative text-[88px] leading-none drop-shadow-[0_10px_14px_rgb(74_46_24/0.25)]" animate={{ rotate: [-4, 4, -4], y: [0, -3, 0] }} transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}>
          🍲
        </motion.span>
      </div>
      <div className="h-6 overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.p key={i} className="text-[15px] font-semibold text-ink" initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -14, opacity: 0 }} transition={{ duration: 0.25 }}>
            {steps[i]}
          </motion.p>
        </AnimatePresence>
      </div>
      <div className="mt-4 flex gap-1.5" aria-hidden="true">
        {steps.map((_, k) => (
          <span key={k} className={cn('h-1.5 rounded-full transition-all duration-300', k <= i ? 'w-6 bg-tomato' : 'w-1.5 bg-line-strong')} />
        ))}
      </div>
    </div>
  );
}

/** Nombre de repas dont le contenu a changé entre deux versions de la semaine. */
function countChangedMeals(before: WeekDetail, after: WeekDetail): { changed: number; hadMenu: boolean } {
  const prev = new Map(before.days.flatMap((d) => d.meals).map((m) => [m.id, m]));
  let changed = 0;
  let hadMenu = false;
  for (const m of after.days.flatMap((d) => d.meals)) {
    const p = prev.get(m.id);
    if (p?.recipe || p?.kind === 'leftovers') hadMenu = true;
    if (!p || p.recipe?.id !== m.recipe?.id || p.kind !== m.kind || p.titleOverride !== m.titleOverride) changed++;
  }
  return { changed, hadMenu };
}

/** Économies réalisées grâce aux promos (phrase des notes de génération), montant mis en avant. */
export function PromoSavingsCallout({ note, amount, className }: { note: string; amount: string | null; className?: string }) {
  return (
    <div className={cn('flex items-center gap-3 rounded-2xl border border-basil/25 bg-basil-soft p-3.5 text-basil-ink', className)} role="status">
      <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-surface text-[22px] shadow-soft" aria-hidden="true">
        {amount ? '💰' : '🧮'}
      </span>
      <div className="min-w-0 flex-1">
        {amount && (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="tabular font-display text-[24px] leading-none font-semibold">{amount}</span>
            <span className="text-[13px] font-semibold">grâce aux promos de la semaine</span>
          </div>
        )}
        <p className={cn('text-[13px] leading-snug', amount && 'mt-1 opacity-90')}>{note}</p>
      </div>
    </div>
  );
}

const UNDERSTOOD_RE = /^Consignes comprises\s*:\s*(.+?)\.?$/;
const IGNORED_RE = /^(?:Consignes? non comprises?|Transmis tel quel à l’assistant[^:]*)\s*:\s*(.+?)(?:\s*\(essayez.*)?\.?$/;

/**
 * Consignes comprises / non comprises : champs de la réponse de génération, sinon phrases
 * « Consignes comprises : … » des notes. Les phrases correspondantes sont retirées des notes.
 */
export function instructionReport(week: Pick<WeekDetail, 'generationNotes' | 'understoodInstructions' | 'ignoredInstructions'>): {
  understood: string[];
  ignored: string[];
  rest: string[];
} {
  const lines = splitNotes(week.generationNotes);
  let understood: string[] = [];
  let ignored: string[] = [];
  const rest: string[] = [];
  for (const l of lines) {
    const u = UNDERSTOOD_RE.exec(l);
    const i = IGNORED_RE.exec(l);
    if (u) understood = u[1].split(/\s*;\s*/).filter(Boolean);
    else if (i) ignored = [...i[1].matchAll(/«\s*([^»]+?)\s*»/g)].map((m) => m[1]);
    else rest.push(l);
  }
  return { understood: week.understoodInstructions ?? understood, ignored: week.ignoredInstructions ?? ignored, rest };
}

function capFirst(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}

/** Ce que Kourses a compris des consignes (✓) et ce qu'il n'a pas su lire (à reformuler). */
export function InstructionReport({ understood, ignored, ai = false, className }: { understood: string[]; ignored: string[]; ai?: boolean; className?: string }) {
  return (
    <section className={cn('rounded-2xl border border-line/70 bg-surface p-4', className)} aria-labelledby="instruction-report-title">
      <h3 id="instruction-report-title" className="mb-2.5 text-sm font-bold text-ink">
        Vos consignes
      </h3>
      {understood.length > 0 && (
        <ul className="flex flex-col gap-1.5" aria-label="Consignes comprises">
          {understood.map((u) => (
            <li key={u} className="flex items-start gap-2 text-[14px] leading-snug text-ink">
              <span className="mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-basil-soft text-basil-ink" aria-hidden="true">
                <Check className="size-3.5" strokeWidth={3} />
              </span>
              <span>
                {capFirst(u)}
                <span className="sr-only"> : comprise</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {ignored.length > 0 && (
        <div className={cn('flex items-start gap-2 rounded-xl bg-saffron-soft p-3 text-[13px] leading-snug text-saffron-ink', understood.length > 0 && 'mt-3')} role="status">
          <CircleHelp className="mt-px size-4 shrink-0" aria-hidden="true" />
          {ai ? (
            <p>
              <span className="font-semibold">
                Transmis tel quel à l’assistant{NBSP}: {ignored.map((x) => `«${NBSP}${x}${NBSP}»`).join(', ')}.
              </span>{' '}
              Kourses n’a pas pu le vérifier automatiquement{NBSP}: pour une règle stricte, écrivez par exemple «{NBSP}poisson le vendredi{NBSP}» ou «{NBSP}pas de porc{NBSP}».
            </p>
          ) : (
            <p>
              <span className="font-semibold">
                {ignored.length > 1 ? 'Pas comprises' : 'Pas comprise'}{NBSP}: {ignored.map((x) => `«${NBSP}${x}${NBSP}»`).join(', ')}.
              </span>{' '}
              Reformulez simplement, par exemple «{NBSP}poisson le vendredi{NBSP}», «{NBSP}pas de porc{NBSP}» ou «{NBSP}rapide le soir{NBSP}».
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Résultat : méthode, repas remplis, coût estimé, économies grâce aux promos, notes de génération. */
function GenerationResult({
  week,
  previous,
  advice,
  onClose,
  aiRequested,
  economyRequested,
}: {
  week: WeekDetail;
  previous: WeekDetail;
  advice: BudgetAdvice | undefined;
  onClose: () => void;
  aiRequested: boolean;
  economyRequested: boolean;
}) {
  const stats = weekStats(week);
  const diff = countChangedMeals(previous, week);
  const { understood, ignored, rest: allNotes } = instructionReport(week);
  const { note: savingsNote, amount: savingsAmount, rest: notes } = promoSavingsNote(allNotes);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {week.generatedBy === 'gemini' ? (
          <Badge tone="aubergine" variant="solid" icon={<Sparkles />} size="md">
            Composé par l’assistant IA
          </Badge>
        ) : (
          <Badge tone="neutral" icon="🧮" size="md">
            Menu proposé sans IA
          </Badge>
        )}
        <Badge tone="basil" icon={<CalendarCheck2 />} size="md">
          {stats.planned}/{stats.total} repas planifiés
        </Badge>
        {economyRequested && (
          <Badge tone="basil" variant="solid" icon="💰" size="md">
            Mode économies
          </Badge>
        )}
        {diff.hadMenu && diff.changed > 0 && (
          <Badge tone="tomato" icon="🔄" size="md">
            {diff.changed} {diff.changed > 1 ? 'repas changés' : 'repas changé'}
          </Badge>
        )}
      </div>
      {diff.hadMenu && diff.changed === 0 && (
        <p className="rounded-2xl bg-saffron-soft p-3 text-[13px] text-saffron-ink" role="status">
          Même menu qu’avant{NBSP}: toutes vos recettes adaptées à ces repas sont déjà utilisées. Ajoutez quelques recettes (ou le pack de démarrage) pour plus de variété.
        </p>
      )}
      {aiRequested && week.generatedBy !== 'gemini' && (
        <p className="rounded-2xl bg-saffron-soft p-3 text-[13px] text-saffron-ink" role="status">
          L’assistant IA n’a pas pu répondre{NBSP}: Kourses a composé le menu sans IA, à partir de vos recettes. Vous pourrez réessayer plus tard.
        </p>
      )}
      <div className="flex justify-center rounded-3xl bg-surface-2 py-4">
        <BudgetGauge label="Estimé" valueCents={week.estimatedCostCents ?? 0} budgetCents={week.budgetCents} markerCents={advice?.recommendedCents ?? null} size="sm" />
      </div>
      {savingsNote && <PromoSavingsCallout note={savingsNote} amount={savingsAmount} />}
      {(understood.length > 0 || ignored.length > 0) && <InstructionReport understood={understood} ignored={ignored} ai={week.generatedBy === 'gemini'} />}
      {notes.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-bold text-ink">Comment ce menu a été composé</h3>
          <ul className="flex flex-col gap-2">
            {notes.map((n, k) => (
              <li key={k} className="flex gap-2 text-[14px] leading-snug text-ink-soft">
                <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-tomato" aria-hidden="true" />
                <span>{n}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {stats.toPlan > 0 && (
        <p className="rounded-2xl bg-saffron-soft p-3 text-[13px] text-saffron-ink">
          {stats.toPlan} {plural(stats.toPlan, 'repas reste', 'repas restent')} à planifier{NBSP}: ajoutez des recettes compatibles ou choisissez un plat à la main.
        </p>
      )}
      <Button onClick={onClose} size="lg" fullWidth>
        Voir ma semaine
      </Button>
    </div>
  );
}
