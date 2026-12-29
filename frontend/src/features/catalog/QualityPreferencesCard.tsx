import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ShieldCheck } from 'lucide-react';
import type { BioPreference, HouseholdDto, QualityPreferences, QualityPriority } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useUpdateHousehold } from '@/api/queries/household';
import { qk } from '@/api/queryKeys';
import { QUALITY_TIERS } from '@/components/catalog/QualityBadges';
import { Button, Card, CardDescription, CardHeader, CardTitle, Chip, ProgressBar, SegmentedControl, Switch } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros } from '@/lib/format';

/**
 * Réglages « Qualité des produits » (settings.quality, PATCH /household) : priorité prix / équilibre /
 * qualité, bio, premiers prix, Label Rouge, marques distributeur, avec l'impact estimé sur le budget.
 * Le serveur choisit ensuite, pour chaque ingrédient, le produit équivalent qui respecte ces
 * préférences (liens automatiques recalculés, produit acheté sur la liste de courses).
 */

interface Draft {
  priority: QualityPriority;
  /** null : pas de préférence (le bio n'est ni recherché ni écarté). */
  bio: BioPreference | null;
  avoidPremierPrix: boolean;
  preferLabelRouge: boolean;
  preferMdd: boolean;
}

function draftOf(q: QualityPreferences | undefined): Draft {
  return {
    priority: q?.priority ?? 'equilibre',
    bio: q?.bio ?? null,
    avoidPremierPrix: q?.avoidPremierPrix === true,
    preferLabelRouge: q?.preferLabelRouge === true,
    preferMdd: q?.preferMdd === true,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return a.priority === b.priority && a.bio === b.bio && a.avoidPremierPrix === b.avoidPremierPrix && a.preferLabelRouge === b.preferLabelRouge && a.preferMdd === b.preferMdd;
}

// ---------------------------------------------------------------------------
// Textes
// ---------------------------------------------------------------------------

const PRIORITIES: { value: QualityPriority; emoji: string; label: string; title: string; text: string; position: number }[] = [
  {
    value: 'prix',
    emoji: '💶',
    label: 'Prix',
    title: 'Toujours le moins cher en caisse',
    text: 'Le produit qui coûte le moins en caisse pour la quantité nécessaire, quelle que soit sa gamme. Seules vos exigences ci-dessous (bio, Label Rouge…) peuvent passer avant le prix.',
    position: 0.08,
  },
  {
    value: 'equilibre',
    emoji: '⚖️',
    label: 'Équilibre',
    title: 'Le moins cher, sauf si mieux coûte à peine plus',
    text: 'Un produit bio, labellisé ou d’une meilleure gamme est retenu s’il ne coûte que quelques pour cent de plus (10 % au plus).',
    position: 0.5,
  },
  {
    value: 'qualite',
    emoji: '✨',
    label: 'Qualité',
    title: 'La qualité d’abord, sans folie',
    text: 'Labels (bio, Label Rouge, AOP, fermier…) et haut de gamme favorisés : jusqu’à 60 % plus cher par produit, 6 € de plus par article au maximum. Un premier prix n’est retenu que s’il est nettement moins cher.',
    position: 0.9,
  },
];

/** Préférence bio : « none » = pas de préférence (clé absente côté serveur). */
type BioChoice = BioPreference | 'none';

const BIO_OPTIONS: { value: BioChoice; emoji: string; label: string; text: string }[] = [
  { value: 'jamais', emoji: '🚫', label: 'Jamais', text: 'Un produit bio n’est retenu que s’il coûte nettement moins cher que les autres (au moins 30 % de moins).' },
  { value: 'none', emoji: '🤷', label: 'Peu importe', text: 'Le bio n’est ni recherché ni écarté : il est pris quand c’est le meilleur choix selon votre priorité.' },
  {
    value: 'fruits_legumes',
    emoji: '🥕',
    label: 'Fruits et légumes',
    text: 'Bio pour les fruits et légumes, même jusqu’à 80 % plus cher (15 € de plus par article au maximum). Les autres rayons suivent votre priorité.',
  },
  { value: 'quand_possible', emoji: '🌱', label: 'Quand c’est possible', text: 'Bio dans tous les rayons quand le surcoût reste modéré (jusqu’à 35 % plus cher).' },
  { value: 'toujours', emoji: '🌿', label: 'Toujours', text: 'Bio dès qu’il existe, dans tous les rayons, même jusqu’à 80 % plus cher (15 € de plus par article au maximum).' },
];

// ---------------------------------------------------------------------------
// Impact estimé sur le budget
// ---------------------------------------------------------------------------

/**
 * Surcoût de chaque préférence (en % de la liste), mesuré sur un menu type de 4 personnes aux prix
 * Leclerc (catalogue de Belfort) : qualité +2,6 %, bio partout +4,2 %, sans premier prix +4,8 %,
 * bio fruits et légumes +0,4 %… Label Rouge : estimation (viandes et volailles ≈ 1/4 de la liste).
 * Les effets se recouvrent (un produit bio n'est souvent plus un premier prix) : combinaison
 * quadratique, qui retrouve les +7,5 % mesurés pour « tout à la fois ».
 */
const IMPACT = {
  priority: { prix: 0, equilibre: 0.1, qualite: 2.6 } satisfies Record<QualityPriority, number>,
  bio: { none: 0, jamais: 0.3, fruits_legumes: 0.4, quand_possible: 1.8, toujours: 4.2 } satisfies Record<BioChoice, number>,
  avoidPremierPrix: 4.6,
  preferLabelRouge: 3,
  preferMdd: 0.2,
};

function estimateImpact(d: Draft): number {
  const parts = [IMPACT.priority[d.priority], IMPACT.bio[d.bio ?? 'none'], d.avoidPremierPrix ? IMPACT.avoidPremierPrix : 0, d.preferLabelRouge ? IMPACT.preferLabelRouge : 0, d.preferMdd ? IMPACT.preferMdd : 0];
  return Math.sqrt(parts.reduce((s, x) => s + x * x, 0));
}

function impactLevel(pct: number): { label: string; tone: 'basil' | 'saffron' | 'tomato'; text: string } {
  if (pct < 0.5) return { label: 'Aucun surcoût notable', tone: 'basil', text: 'Le moins cher en caisse, ou presque.' };
  if (pct < 2) return { label: 'Surcoût léger', tone: 'basil', text: 'Quelques centimes par article, sur les produits concernés.' };
  if (pct < 6) return { label: 'Surcoût modéré', tone: 'saffron', text: 'Une meilleure qualité sur une bonne partie de la liste.' };
  return { label: 'Surcoût marqué', tone: 'tomato', text: 'Vos exigences passent avant le prix : la liste coûte sensiblement plus.' };
}

// ---------------------------------------------------------------------------
// Composants
// ---------------------------------------------------------------------------

/** Échelle des gammes avec le curseur de la priorité (illustration). */
function PriorityScale({ position }: { position: number }) {
  return (
    <div aria-hidden="true" className="px-1">
      <div className="relative h-3 rounded-full bg-[linear-gradient(90deg,var(--color-surface-3),color-mix(in_oklab,var(--color-blueberry)_45%,var(--color-surface-3)),color-mix(in_oklab,var(--color-aubergine)_70%,var(--color-surface-3)))]">
        <motion.span
          className="absolute top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface bg-tomato-strong shadow-soft"
          initial={false}
          animate={{ left: `${position * 100}%` }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        />
      </div>
      <div className="mt-2 grid grid-cols-4 text-[11px] font-semibold text-ink-soft sm:text-xs">
        {QUALITY_TIERS.map((t, i) => (
          <span key={t.tier} className={cn('leading-tight', i === 0 ? 'text-left' : i === 3 ? 'text-right' : 'text-center')}>
            {t.short}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Choix bio : puces en radiogroup (flèches du clavier). */
function BioPicker({ value, onChange }: { value: BioChoice; onChange: (v: BioChoice) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = BIO_OPTIONS.findIndex((o) => o.value === value);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % BIO_OPTIONS.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + BIO_OPTIONS.length) % BIO_OPTIONS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = BIO_OPTIONS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(BIO_OPTIONS[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label="Produits bio" aria-describedby="quality-bio-help" onKeyDown={onKeyDown} className="flex flex-wrap gap-2">
      {BIO_OPTIONS.map((o, i) => {
        const on = o.value === value;
        return (
          <Chip
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="radio"
            aria-checked={on}
            aria-pressed={undefined}
            tabIndex={on ? 0 : -1}
            selected={on}
            tone="basil"
            size="sm"
            icon={o.emoji}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </Chip>
        );
      })}
    </div>
  );
}

function Block({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="border-b border-line/70 py-5 first:pt-0 last:border-b-0">
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {description && <p className="mt-0.5 text-[13px] text-ink-soft">{description}</p>}
      <div className="mt-3">{children}</div>
    </div>
  );
}

function Fade({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.16 }} className={className}>
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** Carte des préférences de qualité (Réglages) ; enregistrement explicite (le serveur recalcule les liens automatiques). */
export function QualityPreferencesCard({ household }: { household: HouseholdDto }) {
  const update = useUpdateHousehold();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const saved = useMemo(() => draftOf(household.settings.quality), [household.settings.quality]);
  const [draft, setDraft] = useState<Draft>(saved);

  // Après un enregistrement (ou une modification ailleurs), repartir de l'état serveur sans
  // effacer une saisie en cours lors d'un simple rafraîchissement.
  const savedKey = JSON.stringify(saved);
  useEffect(() => {
    setDraft(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const dirty = !sameDraft(saved, draft);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const priority = PRIORITIES.find((p) => p.value === draft.priority) ?? PRIORITIES[1];
  const bioChoice: BioChoice = draft.bio ?? 'none';
  const bio = BIO_OPTIONS.find((o) => o.value === bioChoice) ?? BIO_OPTIONS[1];

  const impact = estimateImpact(draft);
  const level = impactLevel(impact);
  const pct = Math.round(impact);
  const budget = household.weeklyBudgetCents;
  const reference = budget && budget > 0 ? budget : 10_000;
  // Même arrondi que le pourcentage affiché (« ≈ +5 % … soit environ 5 € pour 100 € »).
  const extraCents = Math.round((reference * pct) / 100 / 10) * 10;

  const save = async () => {
    // Le serveur fusionne : une clé à null supprime la préférence (bio « peu importe »).
    const quality = {
      priority: draft.priority,
      bio: draft.bio,
      avoidPremierPrix: draft.avoidPremierPrix,
      preferLabelRouge: draft.preferLabelRouge,
      preferMdd: draft.preferMdd,
    } as unknown as QualityPreferences;
    try {
      await update.mutateAsync({ settings: { quality } });
      // Liens ingrédient → produit automatiques recalculés côté serveur : coûts des recettes,
      // produits liés et bons plans changent.
      void qc.invalidateQueries({ queryKey: qk.recipes() });
      void qc.invalidateQueries({ queryKey: ['recipe'] });
      void qc.invalidateQueries({ queryKey: ['ingredient-match'] });
      void qc.invalidateQueries({ queryKey: qk.shopping() });
      toast.success('Préférences de qualité enregistrées', {
        description: 'Elles s’appliquent à la prochaine liste de courses : régénérez la liste en cours depuis la semaine pour en profiter.',
        action: { label: 'Courses', onClick: () => navigate('/courses') },
        duration: 7000,
      });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <Card className="pb-0 sm:pb-0">
        <CardHeader className="mb-5">
          <CardTitle icon="🧺">Comment Kourses choisit vos produits</CardTitle>
          <CardDescription>
            Pour chaque ingrédient, Kourses compare les produits Leclerc équivalents et retient celui qui respecte vos exigences, sans laisser la note s’envoler.
          </CardDescription>
        </CardHeader>

        <Block title="Votre priorité" description="Ce qui compte le plus quand deux produits font l’affaire.">
          <SegmentedControl<QualityPriority>
            aria-label="Priorité pour le choix des produits"
            fullWidth
            value={draft.priority}
            onChange={(v) => set('priority', v)}
            options={PRIORITIES.map((p) => ({
              value: p.value,
              label: p.label,
              // Emoji masqué sur téléphone : les trois libellés tiennent en entier sur 320 px.
              icon: (
                <span aria-hidden="true" className="hidden text-base leading-none sm:inline">
                  {p.emoji}
                </span>
              ),
            }))}
          />
          <div className="mt-4 rounded-2xl bg-surface-2 p-4">
            <PriorityScale position={priority.position} />
            <div aria-live="polite" className="mt-4">
              <Fade id={priority.value} className="flex items-start gap-3">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-surface text-xl shadow-soft" aria-hidden="true">
                  {priority.emoji}
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-ink">{priority.title}</p>
                  <p className="mt-0.5 text-[13px] leading-snug text-ink-soft">{priority.text}</p>
                </div>
              </Fade>
            </div>
          </div>
        </Block>

        <Block title="Produits bio" description="Pour les produits qui existent en version bio chez Leclerc.">
          <BioPicker value={bioChoice} onChange={(v) => set('bio', v === 'none' ? null : v)} />
          <p id="quality-bio-help" className="mt-2.5 min-h-[2.5em] text-[13px] leading-snug text-ink-soft" aria-live="polite">
            {bio.text}
          </p>
        </Block>

        <div className="flex flex-col gap-2 border-b border-line/70 py-4">
          <Switch
            checked={draft.preferLabelRouge}
            onChange={(v) => set('preferLabelRouge', v)}
            label={
              <>
                Label Rouge pour la viande et la volaille <span aria-hidden="true">🏅</span>
              </>
            }
            description="À défaut, fermier. Jusqu’à 80 % plus cher (35 % pour le fermier), 15 € de plus par article au maximum."
          />
          <Switch
            checked={draft.avoidPremierPrix}
            onChange={(v) => set('avoidPremierPrix', v)}
            label="Éviter les premiers prix"
            description="Les produits Eco+ sont écartés dès qu’une autre gamme coûte moins du double."
          />
          <Switch
            checked={draft.preferMdd}
            onChange={(v) => set('preferMdd', v)}
            label="Préférer les marques distributeur"
            description="Marque Repère, Bio Village, Délisse… plutôt qu’une marque nationale, même jusqu’à 15 % plus cher."
          />
        </div>

        <div className="py-5">
          <div className="rounded-2xl border border-line/70 bg-surface-2/70 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-[15px] font-semibold text-ink">Impact sur le budget</p>
              <Fade id={level.label}>
                <p className={cn('text-[13px] font-bold', level.tone === 'basil' ? 'text-basil-ink' : level.tone === 'saffron' ? 'text-saffron-ink' : 'text-tomato-ink')}>{level.label}</p>
              </Fade>
            </div>
            <ProgressBar value={Math.max(0.03, impact / 10)} tone={level.tone} size="sm" className="mt-2.5" aria-label={`Surcoût estimé : environ ${pct} %`} />
            <p className="mt-2.5 text-[13px] leading-snug text-ink">
              {pct < 1 ? (
                level.text
              ) : (
                <>
                  <span className="tabular font-bold">≈ +{pct}&nbsp;%</span> sur la liste de courses, soit environ{' '}
                  <span className="tabular font-bold">{formatEuros(extraCents, { auto: true })}</span> {budget && budget > 0 ? `pour votre budget de ${formatEuros(budget)} par semaine` : 'pour 100 € de courses'}. {level.text}
                </>
              )}
            </p>
            <p className="mt-2 flex items-start gap-1.5 text-[12px] leading-snug text-ink-soft">
              <ShieldCheck className="mt-px size-3.5 shrink-0 text-basil-ink" aria-hidden="true" />
              <span>
                Garde-fou : jamais plus de 6&nbsp;€ de plus par article pour une préférence générale, 15&nbsp;€ pour une exigence (bio, Label Rouge, marque distributeur). Le
                surcoût de chaque produit est indiqué sur la liste de courses. Ordre de grandeur mesuré sur un menu type de 4&nbsp;personnes : il dépend de vos recettes.
              </span>
            </p>
          </div>
        </div>

        <div className="sticky z-20 -mx-4 sm:-mx-5" style={{ bottom: 'calc(var(--app-bottom-offset) + 0.75rem)' }}>
          <AnimatePresence initial={false}>
            {dirty && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                transition={{ duration: 0.18 }}
                className="mx-2 mb-2 flex items-center gap-2 rounded-2xl border border-line/70 bg-surface/95 p-2 pl-4 shadow-pop backdrop-blur max-sm:mr-20"
                role="region"
                aria-label="Préférences de qualité non enregistrées"
              >
                {/* Sur téléphone, la place manque à côté du micro : les deux boutons suffisent. */}
                <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink max-sm:sr-only">Qualité des produits : modifications non enregistrées</p>
                <span className="flex-1 sm:hidden" aria-hidden="true" />
                <Button size="sm" variant="ghost" onClick={() => setDraft(saved)} disabled={update.isPending}>
                  Annuler
                </Button>
                <Button size="sm" onClick={() => void save()} loading={update.isPending}>
                  Enregistrer
                </Button>
              </motion.div>
            )}
          </AnimatePresence>
          {!dirty && <div className="h-1" aria-hidden="true" />}
        </div>
      </Card>
    </MotionConfig>
  );
}
