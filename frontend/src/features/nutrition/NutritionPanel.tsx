import { useId, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Check, Info } from 'lucide-react';
import type { MealSlot, Nutrition, NutritionSource, PersonDto } from '@shared/api-types';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Card, RingProgress } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatGrams, formatKcal, formatNumber, formatPercent, NBSP } from '@/lib/format';
import {
  coverageLabel,
  hasNutrition,
  kcalOf,
  MEAL_ENERGY_LEVELS,
  macroShares,
  mealEnergyLevel,
  mealKcalReference,
  mealKindText,
  num,
  nutrientFlag,
  REFERENCE_INTAKES,
  roundedPercents,
  type NutrientFlag,
  type NutrientKey,
} from './model';
import { MACRO_FILL, nutrientFill, nutrientTrack, STATUS_FILL, STATUS_SOFT } from './palette';

export type NutritionPanelPerson = Pick<PersonDto, 'id' | 'name' | 'avatar' | 'color' | 'portionFactor'>;

export interface NutritionPanelProps {
  /** Apports d'une portion adulte (`RecipeDetail.nutritionPerServing`, `MealDto.nutrition.perPortion`). */
  nutrition: Nutrition | null | undefined;
  /** Part du poids des ingrédients aux valeurs connues (0–1) : « Estimé à 85 % ». */
  coverage?: number | null;
  /** Origine : calcul d'après les ingrédients ou valeurs saisies sur la recette. */
  source?: NutritionSource | null;
  /** Portions affichées : ajoute le total « Pour 4 portions : 2 432 kcal » (si > 1). */
  servings?: number | null;
  /** Créneau du repas : repère d'énergie (« équilibré pour un dîner »). Défaut : repas principal. */
  slot?: MealSlot | null;
  /**
   * Niveau du repas (« Équilibré pour un dîner ») et teinte de l'anneau (défaut true). false pour
   * ce qui n'est pas un repas complet (dessert, entrée, accompagnement, goûter).
   */
  showLevel?: boolean;
  /** Personnes : apports de leur portion (portion adulte × facteur de portion). */
  persons?: NutritionPanelPerson[];
  /** true (défaut) : tableau complet (sucres, saturés, fibres, sel, % des apports) ; false : résumé. */
  detail?: boolean;
  /** card (défaut) : carte autonome ; plain : sans carte (dans une fiche ou un tiroir). */
  variant?: 'card' | 'plain';
  /** Titre (défaut « Valeurs nutritionnelles »). */
  title?: ReactNode;
  /** Message sans valeurs (défaut : explication + conseil). `null` : ne rien afficher sans valeurs. */
  emptyHint?: ReactNode | null;
  id?: string;
  className?: string;
}

interface Row {
  key: NutrientKey;
  label: string;
  sub?: boolean;
}

const ROWS: Row[] = [
  { key: 'proteins', label: 'Protéines' },
  { key: 'carbs', label: 'Glucides' },
  { key: 'sugars', label: 'dont sucres', sub: true },
  { key: 'fat', label: 'Lipides' },
  { key: 'saturatedFat', label: 'dont saturés', sub: true },
  { key: 'fiber', label: 'Fibres' },
  { key: 'salt', label: 'Sel' },
];

const FLAG_NOUN: Partial<Record<NutrientKey, string>> = {
  proteins: 'protéines',
  fiber: 'fibres',
  fat: 'lipides',
  saturatedFat: 'graisses saturées',
  sugars: 'sucres',
  salt: 'sel',
};

/**
 * Valeurs nutritionnelles d'une portion : énergie (anneau = part des apports journaliers de
 * référence, teinte = niveau du repas), répartition de l'énergie protéines / glucides / lipides,
 * tableau par nutriment (barre = part des apports de référence, repères « élevé » / « riche »),
 * couverture du calcul et, en option, apports de la portion de chaque personne.
 *   <NutritionPanel nutrition={recipe.nutritionPerServing} coverage={recipe.nutritionCoverage}
 *     source={recipe.nutritionSource} servings={servings} persons={activePersons} />
 */
export function NutritionPanel({
  nutrition,
  coverage,
  source,
  servings,
  slot,
  showLevel = true,
  persons,
  detail = true,
  variant = 'card',
  title = 'Valeurs nutritionnelles',
  emptyHint,
  id,
  className,
}: NutritionPanelProps) {
  const titleId = useId();
  const kcal = kcalOf(nutrition);
  const has = hasNutrition(nutrition) && kcal !== undefined;
  if (!has && emptyHint === null) return null;

  const cov = num(coverage ?? undefined);
  const header = (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="min-w-0">
        <h2 id={titleId} className="flex items-center gap-2 font-display text-lg leading-tight font-semibold tracking-[-0.01em] text-ink">
          <span className="text-xl leading-none" aria-hidden="true">
            🥗
          </span>
          {title}
        </h2>
        {has && <p className="mt-1 text-[13px] text-ink-soft">Par portion adulte · {sourceText(source)}</p>}
      </div>
      {has && <CoverageChip coverage={cov} source={source} />}
    </div>
  );

  const body = has ? (
    <PanelBody nutrition={nutrition} kcal={kcal} coverage={cov} source={source} servings={servings} slot={slot} showLevel={showLevel} persons={persons} detail={detail} />
  ) : (
    <EmptyBody hint={emptyHint} />
  );

  if (variant === 'plain') {
    return (
      <section id={id} aria-labelledby={titleId} className={cn('min-w-0', className)}>
        {header}
        {body}
      </section>
    );
  }
  return (
    <Card id={id} aria-labelledby={titleId} role="region" className={cn('min-w-0 scroll-mt-6', className)}>
      {header}
      {body}
    </Card>
  );
}

function sourceText(source: NutritionSource | null | undefined): string {
  if (source === 'recipe') return 'valeurs saisies sur la recette';
  if (source === 'computed') return 'calculé d’après les ingrédients';
  return 'estimation';
}

function CoverageChip({ coverage, source }: { coverage: number | undefined; source: NutritionSource | null | undefined }) {
  if (source === 'recipe') {
    return <span className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-surface-3 px-2.5 text-[12.5px] font-semibold text-ink-soft">Valeurs saisies</span>;
  }
  // Couverture inconnue : le sous-titre dit déjà « estimation ».
  if (coverage === undefined) return null;
  const full = coverage >= 0.99;
  return (
    <span
      className={cn(
        'tabular inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-semibold [&_svg]:size-3.5',
        full ? STATUS_SOFT.basil : coverage >= 0.85 ? 'bg-surface-3 text-ink-soft' : STATUS_SOFT.saffron,
      )}
      title="Part du poids des ingrédients dont les valeurs sont connues"
    >
      {full ? <Check aria-hidden="true" strokeWidth={3} /> : <Info aria-hidden="true" />}
      {coverageLabel(coverage)}
    </span>
  );
}

interface BodyProps {
  nutrition: Nutrition | null | undefined;
  kcal: number;
  coverage: number | undefined;
  source: NutritionSource | null | undefined;
  servings: number | null | undefined;
  slot: MealSlot | null | undefined;
  showLevel: boolean;
  persons: NutritionPanelPerson[] | undefined;
  detail: boolean;
}

function PanelBody({ nutrition, kcal, coverage, source, servings, slot, showLevel, persons, detail }: BodyProps) {
  const n = nutrition ?? {};
  const level = MEAL_ENERGY_LEVELS[mealEnergyLevel(kcal, slot)];
  const kcalShare = kcal / REFERENCE_INTAKES.kcal;
  const total = servings && servings > 1 ? Math.round(kcal * servings) : null;
  const flags = ROWS.map((r) => ({ row: r, flag: nutrientFlag(r.key, num(n[r.key])) })).filter((x): x is { row: Row; flag: NutrientFlag } => x.flag !== null);

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <RingProgress value={kcalShare} size={88} thickness={8} tone={showLevel ? level.tone : 'aubergine'} aria-label={`${formatPercent(kcalShare)} des apports journaliers de référence en énergie`}>
          <span className="flex flex-col items-center">
            <span className="font-display text-[22px] leading-none font-semibold tracking-[-0.02em] text-ink">{formatNumber(Math.round(kcal), 0)}</span>
            <span className="mt-0.5 text-[11px] font-bold text-ink-soft">kcal</span>
          </span>
        </RingProgress>
        <div className="min-w-0 flex-1 space-y-1.5">
          {showLevel && (
            <span className={cn('inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-2xl px-2.5 py-1 text-[13px] leading-tight font-semibold', STATUS_SOFT[level.tone])}>
              <span className={cn('size-2 shrink-0 rounded-full', STATUS_FILL[level.tone])} aria-hidden="true" />
              <span>
                {level.label} pour {mealKindText(slot)}
              </span>
            </span>
          )}
          <p className="text-[13.5px] leading-snug text-ink-soft">
            <strong className="tabular font-semibold text-ink">{formatPercent(kcalShare)}</strong> des apports d’une journée
            <span className="sr-only"> (2{NBSP}000{NBSP}kcal)</span>
            {showLevel && (
              <span className="block">
                Repère pour {mealKindText(slot)}
                {NBSP}: {formatKcal(mealKcalReference(slot))}
              </span>
            )}
          </p>
          {total !== null && (
            <p className="text-[13.5px] text-ink-soft">
              Pour {servings}
              {NBSP}portions{NBSP}: <strong className="tabular font-semibold text-ink">{formatKcal(total)}</strong>
            </p>
          )}
        </div>
      </div>

      <EnergySplit nutrition={n} />

      {!detail && flags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Points notables">
          {flags.map(({ row, flag }) => (
            <li key={row.key} className={cn('inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12.5px] font-semibold [&_svg]:size-3.5', STATUS_SOFT[flag.tone])}>
              {flag.warning ? <AlertTriangle aria-hidden="true" /> : <Check aria-hidden="true" strokeWidth={3} />}
              {flag.warning ? `${capitalize(FLAG_NOUN[row.key] ?? row.label)} : ${flag.label.toLowerCase()}` : `${flag.label} en ${FLAG_NOUN[row.key] ?? row.label}`}
            </li>
          ))}
        </ul>
      )}

      {detail && <NutrientTable nutrition={n} />}

      {persons && persons.length > 0 && <PersonsKcal persons={persons} kcal={kcal} />}

      <p className="text-[12.5px] leading-relaxed text-ink-soft">
        {source === 'recipe'
          ? 'Valeurs saisies sur la recette (à la main ou estimées par l’IA), complétées par le calcul d’après les ingrédients. '
          : `Estimation d’après les quantités des ingrédients (valeurs moyennes de référence, sinon celles du produit Leclerc associé)${coverage !== undefined && coverage < 0.99 ? ` : ${formatPercent(coverage)} du poids des ingrédients est reconnu` : ''}. `}
        {detail && `* AR${NBSP}: apports de référence d’un adulte (2${NBSP}000${NBSP}kcal par jour${NBSP}; fibres${NBSP}: repère de 30${NBSP}g).`}
      </p>
    </div>
  );
}

/** Barre segmentée fine : part de l'énergie apportée par les protéines, glucides et lipides. */
function EnergySplit({ nutrition }: { nutrition: Nutrition }) {
  const shares = macroShares(nutrition);
  if (!shares) return null;
  const pcts = roundedPercents(shares.map((s) => s.share));
  const label = `Répartition de l’énergie : ${shares.map((s, i) => `${s.label.toLowerCase()} ${pcts[i]} %`).join(', ')}`;
  return (
    <div>
      <p className="mb-2 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">D’où viennent les calories</p>
      <div role="img" aria-label={label} className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full">
        {shares.map((s) =>
          s.share > 0 ? <span key={s.key} className={cn('h-full min-w-[3px] basis-0', MACRO_FILL[s.key])} style={{ flexGrow: s.share }} title={`${s.label} : ${Math.round(s.share * 100)} %`} /> : null,
        )}
      </div>
      <ul className="mt-2.5 grid grid-cols-3 gap-2" aria-hidden="true">
        {shares.map((s, i) => (
          <li key={s.key} className="min-w-0" title={`Repère : ${Math.round(s.advised[0] * 100)} à ${Math.round(s.advised[1] * 100)} % de l’énergie`}>
            <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-soft">
              <span className={cn('size-2.5 shrink-0 rounded-full', MACRO_FILL[s.key])} />
              <span className="truncate">{s.label}</span>
            </span>
            <span className="mt-0.5 block pl-4 text-[15px] leading-tight font-bold text-ink">
              {pcts[i]}
              {NBSP}%<span className="ml-1 text-[12.5px] font-semibold text-ink-soft">· {formatGrams(s.grams)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Tableau par nutriment : valeur d'une portion, jauge et part des apports de référence. */
function NutrientTable({ nutrition }: { nutrition: Nutrition }) {
  const rows = ROWS.filter((r) => num(nutrition[r.key]) !== undefined);
  if (!rows.length) return null;
  return (
    <table className="w-full table-fixed border-collapse text-[14px]">
      <caption className="sr-only">Valeurs nutritionnelles d’une portion et part des apports de référence</caption>
      <colgroup>
        <col className="w-[38%] sm:w-[34%]" />
        <col />
        <col className="w-[4.25rem]" />
        <col className="w-[3.25rem]" />
      </colgroup>
      <thead>
        <tr className="text-[11px] font-bold tracking-[0.06em] text-ink-soft uppercase">
          <th scope="col" className="pb-1.5 text-left font-bold">
            Nutriment
          </th>
          <th scope="col" className="pb-1.5">
            <span className="sr-only">Jauge des apports de référence</span>
          </th>
          <th scope="col" className="pb-1.5 text-right font-bold">
            Portion
          </th>
          <th scope="col" className="pb-1.5 text-right font-bold">
            <abbr title="Part des apports de référence d’un adulte" className="no-underline">
              %{NBSP}AR*
            </abbr>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const value = num(nutrition[r.key]) as number;
          const share = value / REFERENCE_INTAKES[r.key];
          const flag = nutrientFlag(r.key, value);
          return (
            <tr key={r.key} className={cn(!r.sub && 'border-t border-line/70')}>
              <th scope="row" className={cn('py-2 pr-2 text-left align-middle', r.sub ? 'pl-3 text-[13px] font-medium text-ink-soft' : 'font-semibold text-ink')}>
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>{r.label}</span>
                  {flag && (
                    <span className={cn('inline-flex h-5 items-center gap-0.5 rounded-full px-1.5 text-[11px] font-bold [&_svg]:size-3', STATUS_SOFT[flag.tone])}>
                      {flag.warning ? <AlertTriangle aria-hidden="true" /> : <Check aria-hidden="true" strokeWidth={3} />}
                      {flag.label}
                    </span>
                  )}
                </span>
              </th>
              <td className="py-2 align-middle">
                <Meter value={share} fill={nutrientFill(r.key)} track={nutrientTrack(r.key)} thin={r.sub} />
              </td>
              <td className={cn('tabular py-2 text-right align-middle', r.sub ? 'text-[13px] text-ink-soft' : 'font-semibold text-ink')}>{formatGrams(value)}</td>
              <td className="tabular py-2 text-right align-middle text-[13px] font-semibold text-ink-soft">{formatPercent(share)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Meter({ value, fill, track, thin }: { value: number; fill: string; track: string; thin?: boolean }) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <div className={cn('w-full overflow-hidden rounded-full', thin ? 'h-1.5' : 'h-2', track)} aria-hidden="true">
      <motion.div
        className={cn('h-full rounded-full', fill)}
        initial={{ width: 0 }}
        animate={{ width: `${clamped * 100}%` }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        style={{ minWidth: clamped > 0 ? 4 : 0 }}
      />
    </div>
  );
}

/** Énergie de la portion de chacun (portion adulte × facteur de portion). */
function PersonsKcal({ persons, kcal }: { persons: NutritionPanelPerson[]; kcal: number }) {
  return (
    <div>
      <p className="mb-2 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">Selon la portion de chacun</p>
      <ul className="flex flex-wrap gap-1.5">
        {persons.map((p) => {
          const factor = Number.isFinite(p.portionFactor) && p.portionFactor > 0 ? p.portionFactor : 1;
          return (
            <li
              key={p.id}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line/70 bg-surface-2 py-1 pr-3 pl-1 text-[13px]"
              title={`Portion ×${formatNumber(factor)} (besoins estimés de ${p.name})`}
            >
              <PersonAvatar person={p} size="xs" />
              <span className="font-semibold text-ink">{p.name}</span>
              <span className="tabular font-semibold text-ink-soft">{formatKcal(Math.round(kcal * factor))}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function EmptyBody({ hint }: { hint: ReactNode | undefined }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-surface-2 px-4 py-3.5">
      <Info className="mt-0.5 size-5 shrink-0 text-ink-soft" aria-hidden="true" />
      <div className="text-[13.5px] leading-relaxed text-ink-soft">
        {hint ?? (
          <>
            <p className="font-semibold text-ink">Valeurs pas encore calculables</p>
            <p className="mt-0.5">Moins de 70{NBSP}% du poids des ingrédients est reconnu. Précisez les quantités ou associez un produit Leclerc aux ingrédients pour obtenir l’estimation.</p>
          </>
        )}
      </div>
    </div>
  );
}

function capitalize(s: string): string {
  return s ? s[0].toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}
