import { useId, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowDown, ArrowUp, Check, ChevronDown, Flame } from 'lucide-react';
import type { DayNutrition, PersonDayNutrition, WeekDayDto, WeekDetail } from '@shared/api-types';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { countedSlotsText, DAY_BAR_MAX, DAY_INTAKE_STATUS, DayNutritionBar, dayIntakeRatio, dayIntakeStatus, type DayIntakeStatus } from '@/features/nutrition';
import { STATUS_FILL, STATUS_SOFT, STATUS_TEXT, STATUS_TRACK } from '@/features/nutrition/palette';
import { cn } from '@/lib/cn';
import { formatDateFr, formatKcal, formatNumber, formatPercent, NBSP, plural } from '@/lib/format';
import type { PersonLite } from './meta';

/**
 * Nutrition dans la page Semaine : résumé repliable en tête de chaque jour (liste), ligne
 * « Apports » de la grille, moyenne de la semaine par personne (bandeau). Les valeurs viennent
 * du serveur (`WeekDayDto.nutrition`) : plats prévus, portion adulte × facteur de chacun.
 */

const STATUS_ICON: Record<DayIntakeStatus, typeof Check> = { low: ArrowDown, light: ArrowDown, ok: Check, rich: ArrowUp, high: ArrowUp };

// ---------------------------------------------------------------------------
// Calculs
// ---------------------------------------------------------------------------

export interface PersonWeekNutrition {
  personId: string;
  name: string;
  /** Jours comptés (au moins un repas chiffré). */
  days: number;
  /** Moyenne par jour compté (kcal) et besoin moyen correspondant. */
  kcalAvg: number;
  targetAvg: number;
  ratio: number;
  status: DayIntakeStatus;
  targetShare?: number;
  kcalPerDay?: number;
}

/** Moyenne par jour, par personne, des apports estimés de la semaine face au besoin des repas comptés. */
export function weekNutritionByPerson(week: Pick<WeekDetail, 'days'>): PersonWeekNutrition[] {
  const acc = new Map<string, { name: string; days: number; kcal: number; target: number; targetShare?: number; kcalPerDay?: number }>();
  for (const day of week.days) {
    for (const p of day.nutrition?.perPerson ?? []) {
      if (!(p.kcalTarget > 0) || !Number.isFinite(p.kcal)) continue;
      const e = acc.get(p.personId) ?? { name: p.name, days: 0, kcal: 0, target: 0, targetShare: p.targetShare, kcalPerDay: p.kcalPerDay };
      e.days += 1;
      e.kcal += p.kcal;
      e.target += p.kcalTarget;
      acc.set(p.personId, e);
    }
  }
  return [...acc.entries()].map(([personId, e]) => {
    const ratio = e.kcal / e.target;
    return { personId, name: e.name, days: e.days, kcalAvg: e.kcal / e.days, targetAvg: e.target / e.days, ratio, status: dayIntakeStatus(ratio), targetShare: e.targetShare, kcalPerDay: e.kcalPerDay };
  });
}

/** Résumé d'un jour : état de chacun et moyenne des ratios (null sans valeurs). */
export function daySummary(nutrition: DayNutrition | null | undefined): { lines: { p: PersonDayNutrition; ratio: number; status: DayIntakeStatus }[]; avg: number } | null {
  const lines = (nutrition?.perPerson ?? [])
    .map((p) => ({ p, ratio: dayIntakeRatio(p) }))
    .filter((l): l is { p: PersonDayNutrition; ratio: number } => l.ratio !== null)
    .map((l) => ({ ...l, status: dayIntakeStatus(l.ratio) }));
  if (!lines.length) return null;
  return { lines, avg: lines.reduce((s, l) => s + l.ratio, 0) / lines.length };
}

/** « Équilibré pour tous », « Équilibré pour 3 sur 4 », « Copieux pour 2 sur 4 »… */
function daySummaryText(s: NonNullable<ReturnType<typeof daySummary>>): string {
  const n = s.lines.length;
  const ok = s.lines.filter((l) => l.status === 'ok').length;
  if (ok === n) return n > 1 ? 'Équilibré pour tous' : 'Équilibré';
  if (ok > 0) return `Équilibré pour ${ok}${NBSP}sur${NBSP}${n}`;
  return DAY_INTAKE_STATUS[dayIntakeStatus(s.avg)].label;
}

// ---------------------------------------------------------------------------
// Jauge (même échelle que DayNutritionBar : besoin à 1 / 1,4 de la piste)
// ---------------------------------------------------------------------------

function IntakeMeter({ ratio, status, className }: { ratio: number; status: DayIntakeStatus; className?: string }) {
  const tone = DAY_INTAKE_STATUS[status].tone;
  const filled = Math.max(0, Math.min(1, ratio / DAY_BAR_MAX));
  return (
    <div className={cn('relative h-1.5', className)} aria-hidden="true">
      <div className={cn('absolute inset-0 overflow-hidden rounded-full', STATUS_TRACK[tone])}>
        <motion.div
          className={cn('h-full rounded-full', STATUS_FILL[tone])}
          initial={{ width: 0 }}
          animate={{ width: `${filled * 100}%` }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          style={{ minWidth: filled > 0 ? 4 : 0 }}
        />
      </div>
      <span className="absolute -top-[3px] -bottom-[3px] w-[2px] -translate-x-1/2 rounded-full bg-ink-soft ring-2 ring-surface" style={{ left: `${(1 / DAY_BAR_MAX) * 100}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// En tête d'un jour (liste) : résumé repliable
// ---------------------------------------------------------------------------

export interface DayNutritionSectionProps {
  day: WeekDayDto;
  persons: PersonLite[];
  defaultOpen?: boolean;
  className?: string;
}

/** « 🔥 Apports du jour ●●●● Équilibré pour 3 sur 4 ⌄ » : un toucher déplie les apports de chacun. */
export function DayNutritionSection({ day, persons, defaultOpen = false, className }: DayNutritionSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const summary = daySummary(day.nutrition);
  if (!summary) return null;
  const dayLabel = formatDateFr(day.date, 'day');
  const status = dayIntakeStatus(summary.avg);
  const text = daySummaryText(summary);
  return (
    <div className={cn('min-w-0', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="group -mx-1 flex min-h-11 w-[calc(100%+0.5rem)] min-w-0 items-center gap-2 rounded-2xl px-2 text-left transition-colors hover:bg-surface/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Flame className="size-4 shrink-0 text-tomato-ink" aria-hidden="true" />
        <span className="shrink-0 text-[13px] font-semibold text-ink">Apports</span>
        <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
          {summary.lines.map((l) => (
            <span key={l.p.personId} className={cn('size-2.5 rounded-full', STATUS_FILL[DAY_INTAKE_STATUS[l.status].tone])} title={`${l.p.name} : ${DAY_INTAKE_STATUS[l.status].label.toLowerCase()}`} />
          ))}
        </span>
        <span className={cn('min-w-0 truncate text-[12.5px] font-semibold', STATUS_TEXT[DAY_INTAKE_STATUS[status].tone])}>{text}</span>
        <span className="sr-only">
          {' '}
          — {summary.lines.map((l) => `${l.p.name} ${formatPercent(l.ratio)} du besoin (${DAY_INTAKE_STATUS[l.status].label.toLowerCase()})`).join(', ')}.
          {open ? ' Masquer le détail' : ' Voir le détail'}
        </span>
        <span className="tabular ml-auto shrink-0 text-[12.5px] font-semibold text-ink-soft" aria-hidden="true">
          {Math.round(summary.avg * 100)}
          {NBSP}%
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-ink-soft transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panelId}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="mt-1.5 mb-1 rounded-2xl border border-line/70 bg-surface px-3.5 py-3 shadow-soft">
              <DayNutritionBar nutrition={day.nutrition} persons={persons} dayLabel={dayLabel} title="Apports estimés du jour" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bandeau : moyenne de la semaine par personne
// ---------------------------------------------------------------------------

export interface WeekNutritionSummaryProps {
  week: Pick<WeekDetail, 'days'>;
  persons: PersonLite[];
  className?: string;
}

/** Moyenne kcal/jour de chacun face à son besoin (repas planifiés comptés), avec jauge et état. */
export function WeekNutritionSummary({ week, persons, className }: WeekNutritionSummaryProps) {
  const titleId = useId();
  const rows = weekNutritionByPerson(week);
  if (!rows.length) return null;
  const byId = new Map(persons.map((p) => [p.id, p]));
  const days = Math.max(...rows.map((r) => r.days));
  const slotsText = countedSlotsText(rows.find((r) => r.targetShare !== undefined)?.targetShare);
  return (
    <section aria-labelledby={titleId} className={cn('min-w-0', className)}>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 id={titleId} className="flex items-center gap-1.5 text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">
          <Flame className="size-3.5 text-tomato-ink" aria-hidden="true" />
          Apports moyens par jour
        </h3>
        <p className="text-[12px] text-ink-soft">
          {slotsText ? `Plats prévus ${slotsText}` : 'Plats prévus'} · {days}
          {NBSP}
          {plural(days, 'jour')} · besoin de chacun
        </p>
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4">
        {rows.map((r) => {
          const person = byId.get(r.personId) ?? { id: r.personId, name: r.name, avatar: null, color: null };
          const meta = DAY_INTAKE_STATUS[r.status];
          const Icon = STATUS_ICON[r.status];
          const label = `${r.name} : ${formatKcal(r.kcalAvg)} par jour en moyenne pour un besoin de ${formatKcal(r.targetAvg)} (${formatPercent(r.ratio)}), ${meta.label.toLowerCase()}`;
          return (
            <li key={r.personId} className="min-w-0" title={`${label}${r.kcalPerDay ? ` · besoin d’une journée entière : ${formatKcal(r.kcalPerDay)}` : ''}`}>
              <span className="sr-only">{label}.</span>
              <div className="flex min-w-0 items-center gap-1.5" aria-hidden="true">
                <PersonAvatar person={person} size="xs" />
                <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{r.name}</span>
              </div>
              <IntakeMeter ratio={r.ratio} status={r.status} className="mt-2" />
              <div className="mt-1.5 flex items-center justify-between gap-1.5 text-[11.5px] text-ink-soft" aria-hidden="true">
                <span className="tabular min-w-0 truncate">
                  <span className="font-bold text-ink">{formatNumber(Math.round(r.kcalAvg), 0)}</span> / {formatKcal(r.targetAvg)}
                </span>
                <span className={cn('tabular inline-flex h-5 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[11px] font-bold [&_svg]:size-3', STATUS_SOFT[meta.tone])}>
                  <Icon strokeWidth={3} />
                  <span className="hidden lg:inline">{meta.label} ·{NBSP}</span>
                  {Math.round(r.ratio * 100)}
                  {NBSP}%
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
