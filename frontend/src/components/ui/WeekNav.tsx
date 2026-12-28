import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import type { IsoDate } from '@shared/api-types';
import { cn } from '@/lib/cn';
import { addDays, formatWeekRange, mondayOf, todayIso } from '@/lib/format';

export interface WeekNavProps {
  /** Lundi de la semaine affichée. */
  monday: IsoDate;
  /** Reçoit le lundi de la nouvelle semaine. */
  onChange: (monday: IsoDate) => void;
  /** Bornes optionnelles (lundis). */
  min?: IsoDate;
  max?: IsoDate;
  className?: string;
}

/** Navigation de semaine : « ‹ Semaine du 29 déc. – 4 janv. › » + bouton « Aujourd’hui ». */
export function WeekNav({ monday, onChange, min, max, className }: WeekNavProps) {
  const current = mondayOf(todayIso());
  const isCurrent = monday === current;
  const prev = addDays(monday, -7);
  const next = addDays(monday, 7);
  const label = isCurrent ? 'Cette semaine' : monday === addDays(current, 7) ? 'Semaine prochaine' : monday === addDays(current, -7) ? 'Semaine dernière' : 'Semaine du';
  const arrow =
    'relative inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink transition-[background-color,transform] duration-150 hover:bg-surface-3 active:scale-90 disabled:pointer-events-none disabled:opacity-35';
  return (
    <div className={cn('flex min-w-0 items-center gap-2', className)}>
      <div className="flex min-w-0 flex-1 items-center rounded-full border border-line/80 bg-surface p-1 shadow-soft sm:flex-none">
        <button type="button" className={arrow} onClick={() => onChange(prev)} disabled={!!min && prev < min} aria-label="Semaine précédente">
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <div className="min-w-0 flex-1 px-1 text-center sm:min-w-52" aria-live="polite">
          <div className="text-[11px] leading-tight font-bold tracking-[0.08em] text-tomato-ink uppercase">{label}</div>
          <div className="tabular truncate font-display text-[17px] leading-tight font-semibold text-ink">{formatWeekRange(monday)}</div>
        </div>
        <button type="button" className={arrow} onClick={() => onChange(next)} disabled={!!max && next > max} aria-label="Semaine suivante">
          <ChevronRight className="size-5" aria-hidden="true" />
        </button>
      </div>
      {!isCurrent && (
        <button
          type="button"
          onClick={() => onChange(current)}
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-tomato-soft px-3.5 text-sm font-semibold text-tomato-ink transition-[transform,background-color] duration-150 hover:bg-[color-mix(in_oklab,var(--color-tomato-soft),var(--color-tomato)_12%)] active:scale-95"
        >
          <CalendarDays className="size-4" aria-hidden="true" />
          <span>Aujourd’hui</span>
        </button>
      )}
    </div>
  );
}
