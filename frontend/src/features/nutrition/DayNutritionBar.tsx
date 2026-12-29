import { Fragment, useId, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowDown, ArrowUp, Check, Info } from 'lucide-react';
import type { DayNutrition, PersonDayNutrition, PersonDto } from '@shared/api-types';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { IconButton, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatGrams, formatKcal, formatNumber, formatPercent, NBSP, plural } from '@/lib/format';
import { countedSlotsText, DAY_BAR_MAX, DAY_INTAKE_STATUS, dayIntakeRatio, dayIntakeStatus, type DayIntakeStatus } from './model';
import { STATUS_FILL, STATUS_SOFT, STATUS_TRACK } from './palette';

export type DayNutritionPerson = Pick<PersonDto, 'id' | 'name' | 'avatar' | 'color'>;

export interface DayNutritionBarProps {
  /** `WeekDayDto.nutrition` : rien n'est affiché si null ou sans personne. */
  nutrition: DayNutrition | null | undefined;
  /** Personnes du foyer (avatars et couleurs, retrouvées par `personId`) ; repli sur le prénom. */
  persons?: DayNutritionPerson[];
  /**
   * full (défaut) : une ligne par personne (avatar, état, barre avec repère du besoin, kcal,
   * macronutriments) et explication dépliable. compact : avatars + mini-barres + %, détail en
   * info-bulle (en-tête de colonne d'un jour, carte dense).
   */
  variant?: 'full' | 'compact';
  /** Jour concerné, pour les libellés accessibles (« lundi 4 janvier »). */
  dayLabel?: string;
  /** full : protéines, glucides, lipides et sel sous chaque barre (défaut true). */
  showMacros?: boolean;
  /** full : titre (défaut « Apports du jour ») ; null : sans en-tête. */
  title?: ReactNode | null;
  className?: string;
}

const STATUS_ICON: Record<DayIntakeStatus, ReactNode> = {
  low: <ArrowDown aria-hidden="true" strokeWidth={2.75} />,
  light: <ArrowDown aria-hidden="true" strokeWidth={2.75} />,
  ok: <Check aria-hidden="true" strokeWidth={3} />,
  rich: <ArrowUp aria-hidden="true" strokeWidth={2.75} />,
  high: <ArrowUp aria-hidden="true" strokeWidth={2.75} />,
};

interface Line {
  p: PersonDayNutrition;
  person: DayNutritionPerson;
  ratio: number | null;
  status: DayIntakeStatus | null;
}

function linesOf(nutrition: DayNutrition, persons: DayNutritionPerson[] | undefined): Line[] {
  const byId = new Map((persons ?? []).map((p) => [p.id, p]));
  return nutrition.perPerson.map((p) => {
    const ratio = dayIntakeRatio(p);
    return {
      p,
      person: byId.get(p.personId) ?? { id: p.personId, name: p.name, avatar: null, color: null },
      ratio,
      status: ratio === null ? null : dayIntakeStatus(ratio),
    };
  });
}

/** Phrase complète d'une personne (lecteurs d'écran, info-bulle). */
function lineText(l: Line): string {
  const status = l.status ? DAY_INTAKE_STATUS[l.status] : null;
  const parts = [
    `${l.p.name} : ${formatKcal(l.p.kcal)}`,
    l.p.kcalTarget > 0 ? `pour un besoin de ${formatKcal(l.p.kcalTarget)}${l.ratio !== null ? ` (${formatPercent(l.ratio)})` : ''}` : null,
    status ? status.label.toLowerCase() : null,
  ];
  return parts.filter(Boolean).join(', ');
}

/**
 * Apports estimés du jour par personne face à son besoin pour les repas comptés : barre teintée
 * vert (85–115 % du besoin), orange (à compléter / copieux), rouge (< 60 % ou > 135 %), avec un
 * repère vertical au niveau du besoin ; l'état est aussi écrit (icône + mot).
 *   <DayNutritionBar nutrition={day.nutrition} persons={persons} />
 *   <DayNutritionBar nutrition={day.nutrition} persons={persons} variant="compact" dayLabel="lundi 4 janvier" />
 */
export function DayNutritionBar({ nutrition, persons, variant = 'full', dayLabel, showMacros = true, title = 'Apports du jour', className }: DayNutritionBarProps) {
  if (!nutrition || !nutrition.perPerson.length) return null;
  const lines = linesOf(nutrition, persons);
  return variant === 'compact' ? <CompactBar lines={lines} dayLabel={dayLabel} className={className} /> : <FullBar lines={lines} dayLabel={dayLabel} showMacros={showMacros} title={title} className={className} />;
}

// ---------------------------------------------------------------------------
// Variante complète
// ---------------------------------------------------------------------------

function FullBar({ lines, dayLabel, showMacros, title, className }: { lines: Line[]; dayLabel?: string; showMacros: boolean; title: ReactNode | null; className?: string }) {
  const [open, setOpen] = useState(false);
  const explainId = useId();
  const titleId = useId();
  const share = lines.find((l) => l.p.targetShare !== undefined)?.p.targetShare;
  const example = lines.find((l) => l.p.kcalPerDay !== undefined && l.p.kcalTarget > 0);

  return (
    <section aria-labelledby={title !== null ? titleId : undefined} aria-label={title === null ? `Apports estimés${dayLabel ? ` du ${dayLabel}` : ' du jour'}` : undefined} className={cn('min-w-0', className)}>
      {title !== null && (
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 id={titleId} className="text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">
            {title}
            {dayLabel && <span className="sr-only"> du {dayLabel}</span>}
          </h3>
          <Tooltip content="Comment est-ce calculé ?">
            <IconButton
              aria-label="Comment les apports sont-ils calculés ?"
              aria-expanded={open}
              aria-controls={explainId}
              icon={<Info />}
              size="sm"
              variant="ghost"
              className="-my-1.5 -mr-1.5 text-ink-soft"
              onClick={() => setOpen((v) => !v)}
            />
          </Tooltip>
        </div>
      )}
      {open && (
        <div id={explainId} className="mb-3 rounded-2xl bg-surface-2 px-3.5 py-3 text-[13px] leading-relaxed text-ink-soft">
          <p>
            Estimation des plats prévus{countedSlotsText(share) ? ` (${countedSlotsText(share)})` : ''}{NBSP}: portion adulte × appétit de chacun (facteur de portion d’après âge, poids et activité).
          </p>
          <p className="mt-1.5">
            Le besoin est la part de la journée couverte par ces repas
            {share !== undefined && ` (${formatPercent(share)} des besoins quotidiens`}
            {share !== undefined && example?.p.kcalPerDay !== undefined && `, soit ${formatKcal(example.p.kcalTarget)} sur ${formatKcal(example.p.kcalPerDay)} pour ${example.p.name}`}
            {share !== undefined && ')'}. Pain, fromage, fruits et desserts ajoutés à table ne sont pas comptés.
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] font-semibold">
            <li className="inline-flex items-center gap-1.5">
              <span className={cn('size-2.5 rounded-full', STATUS_FILL.basil)} aria-hidden="true" />
              85 à 115{NBSP}% du besoin
            </li>
            <li className="inline-flex items-center gap-1.5">
              <span className={cn('size-2.5 rounded-full', STATUS_FILL.saffron)} aria-hidden="true" />
              à compléter ou copieux
            </li>
            <li className="inline-flex items-center gap-1.5">
              <span className={cn('size-2.5 rounded-full', STATUS_FILL.tomato)} aria-hidden="true" />
              moins de 60{NBSP}% ou plus de 135{NBSP}%
            </li>
          </ul>
        </div>
      )}
      <ul className="space-y-3">
        {lines.map((l) => (
          <FullLine key={l.p.personId} line={l} showMacros={showMacros} />
        ))}
      </ul>
    </section>
  );
}

function FullLine({ line: l, showMacros }: { line: Line; showMacros: boolean }) {
  const status = l.status ? DAY_INTAKE_STATUS[l.status] : null;
  const missing = l.p.missingMeals ?? 0;
  const detail = [
    l.p.kcalPerDay !== undefined && l.p.targetShare !== undefined ? `Besoin : ${formatKcal(l.p.kcalPerDay)} par jour × ${formatPercent(l.p.targetShare)} = ${formatKcal(l.p.kcalTarget)}` : null,
    l.p.portionFactor !== undefined ? `portion ×${formatNumber(l.p.portionFactor)}` : null,
    l.p.mealCount !== undefined ? `${l.p.mealCount} ${plural(l.p.mealCount, 'repas')} ${plural(l.p.mealCount, 'compté')}` : null,
    status ? status.hint : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <li className="flex items-start gap-3" title={detail || undefined}>
      <PersonAvatar person={l.person} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="min-w-0 truncate text-[14px] font-semibold text-ink">{l.p.name}</span>
          <span className="tabular shrink-0 text-[13.5px] font-bold text-ink">
            {formatKcal(l.p.kcal)}
            {l.p.kcalTarget > 0 && (
              <span className="font-semibold text-ink-soft">
                {' '}
                / {formatNumber(l.p.kcalTarget, 0)}
              </span>
            )}
          </span>
        </div>
        <DayMeter ratio={l.ratio} tone={status?.tone ?? 'basil'} className="mt-1.5 w-full" />
        <span className="sr-only">{lineText(l)}.</span>
        {(status || showMacros || missing > 0) && (
          <p className="mt-1.5 text-[12px] leading-5 text-ink-soft">
            {status && l.status && (
              <span className={cn('mr-1.5 inline-flex h-5 items-center gap-0.5 rounded-full px-1.5 align-top text-[11px] font-bold [&_svg]:size-3', STATUS_SOFT[status.tone])}>
                {STATUS_ICON[l.status]}
                {status.label}
              </span>
            )}
            {showMacros &&
              [`Prot.${NBSP}${formatGrams(l.p.proteins)}`, `Gluc.${NBSP}${formatGrams(l.p.carbs)}`, `Lip.${NBSP}${formatGrams(l.p.fat)}`, `Sel${NBSP}${formatGrams(l.p.salt)}`].map((m, i) => (
                <Fragment key={m}>
                  {i > 0 && ' · '}
                  <span className="whitespace-nowrap">{m}</span>
                </Fragment>
              ))}
            {showMacros && missing > 0 && ' · '}
            {missing > 0 && (
              <span className="font-semibold whitespace-nowrap">
                {missing} {plural(missing, 'repas')} sans valeurs
              </span>
            )}
          </p>
        )}
      </div>
    </li>
  );
}

/** Barre du jour : 0 → 140 % du besoin, repère vertical à 100 %. Largeur fixée par `className`. */
function DayMeter({ ratio, tone, size = 'md', className }: { ratio: number | null; tone: keyof typeof STATUS_FILL; size?: 'sm' | 'md'; className?: string }) {
  const filled = ratio === null ? 0 : Math.max(0, Math.min(1, ratio / DAY_BAR_MAX));
  const target = 1 / DAY_BAR_MAX;
  return (
    <div className={cn('relative', size === 'sm' ? 'h-1.5' : 'h-2', className)} aria-hidden="true">
      <div className={cn('absolute inset-0 overflow-hidden rounded-full', STATUS_TRACK[tone])}>
        <motion.div
          className={cn('h-full rounded-full', STATUS_FILL[tone])}
          initial={{ width: 0 }}
          animate={{ width: `${filled * 100}%` }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          style={{ minWidth: filled > 0 ? 4 : 0 }}
        />
      </div>
      <span
        className={cn('absolute w-[2px] -translate-x-1/2 rounded-full bg-ink-soft ring-2 ring-surface', size === 'sm' ? '-top-[3px] -bottom-[3px]' : '-top-1 -bottom-1')}
        style={{ left: `${target * 100}%` }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Variante compacte
// ---------------------------------------------------------------------------

function CompactBar({ lines, dayLabel, className }: { lines: Line[]; dayLabel?: string; className?: string }) {
  const label = `Apports estimés${dayLabel ? ` du ${dayLabel}` : ' du jour'} : ${lines.map(lineText).join(' ; ')}.`;
  const tip = (
    <div className="space-y-1">
      <p className="font-bold">Apports estimés{dayLabel ? ` du ${dayLabel}` : ' du jour'}</p>
      {lines.map((l) => (
        <p key={l.p.personId} className="tabular">
          {l.p.name}{NBSP}: {formatKcal(l.p.kcal)}
          {l.p.kcalTarget > 0 && ` / ${formatNumber(l.p.kcalTarget, 0)}`}
          {l.status && ` · ${DAY_INTAKE_STATUS[l.status].label.toLowerCase()}`}
        </p>
      ))}
      <p className="opacity-75">Plats prévus seulement, besoin rapporté aux repas comptés.</p>
    </div>
  );
  return (
    <Tooltip content={tip}>
      <div role="group" tabIndex={0} aria-label={label} className={cn('flex min-w-0 flex-wrap items-start gap-x-1.5 gap-y-2 rounded-lg', className)}>
        {lines.map((l) => {
          const tone = l.status ? DAY_INTAKE_STATUS[l.status].tone : 'basil';
          return (
            <span key={l.p.personId} className="inline-flex w-9 flex-col items-center gap-1" aria-hidden="true">
              <PersonAvatar person={l.person} size="xs" />
              <DayMeter ratio={l.ratio} tone={tone} size="sm" className="w-8" />
              <span className="tabular text-[10.5px] leading-none font-bold whitespace-nowrap text-ink-soft">{l.ratio !== null ? `${Math.round(l.ratio * 100)}${NBSP}%` : '—'}</span>
            </span>
          );
        })}
      </div>
    </Tooltip>
  );
}
