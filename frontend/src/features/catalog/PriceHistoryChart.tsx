import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import type { PriceSource, ProductDetail } from '@shared/api-types';
import { formatDateFr, formatEuros, formatTimeFr } from '@/lib/format';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { SOURCE_LABEL } from './format';

const SERIES: Record<PriceSource, { color: string; label: string }> = {
  drive: { color: 'var(--color-tomato)', label: SOURCE_LABEL.drive },
  magasin: { color: 'var(--color-blueberry)', label: SOURCE_LABEL.magasin },
};

interface Point {
  t: number;
  drive: number | null;
  magasin: number | null;
  /** Un relevé réel de cette source à cet instant (sinon valeur reportée). */
  driveRec: boolean;
  magasinRec: boolean;
  now?: boolean;
}

const DAY = 86_400_000;

function buildPoints(history: ProductDetail['priceHistory'], offers: ProductDetail['offers']): { points: Point[]; sources: PriceSource[] } {
  const rows = [...history]
    .map((h) => ({ ...h, t: new Date(h.recordedAt).getTime() }))
    .filter((h) => Number.isFinite(h.t))
    .sort((a, b) => a.t - b.t);
  const sources = (['drive', 'magasin'] as const).filter((s) => rows.some((r) => r.source === s));
  const last: Record<PriceSource, number | null> = { drive: null, magasin: null };
  const points: Point[] = [];
  for (const r of rows) {
    const prev = points[points.length - 1];
    last[r.source] = r.priceCents;
    if (prev && prev.t === r.t) {
      prev[r.source] = r.priceCents;
      prev[`${r.source}Rec`] = true;
      continue;
    }
    points.push({ t: r.t, drive: last.drive, magasin: last.magasin, driveRec: r.source === 'drive', magasinRec: r.source === 'magasin' });
  }
  // Prolonge les marches jusqu'à aujourd'hui avec le prix actuel des offres disponibles.
  if (points.length) {
    const now = Date.now();
    const current = (s: PriceSource) => offers.find((o) => o.source === s && o.available)?.priceCents ?? null;
    const lastT = points[points.length - 1].t;
    if (now - lastT > 60_000) {
      points.push({
        t: now,
        drive: last.drive === null ? null : (current('drive') ?? null),
        magasin: last.magasin === null ? null : (current('magasin') ?? null),
        driveRec: false,
        magasinRec: false,
        now: true,
      });
    }
  }
  return { points, sources };
}

/** Courbe en marches de l'historique des prix (une ligne par source). */
export function PriceHistoryChart({ history, offers }: { history: ProductDetail['priceHistory']; offers: ProductDetail['offers'] }) {
  const reduced = usePrefersReducedMotion();
  const { points, sources } = useMemo(() => buildPoints(history, offers), [history, offers]);
  const span = points.length ? points[points.length - 1].t - points[0].t : 0;
  const shortSpan = span < 2 * DAY;

  const values = points.flatMap((p) => [p.drive, p.magasin]).filter((v): v is number => v !== null);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max(10, Math.round((max - min) * 0.25));
  const domain: [number, number] = [Math.max(0, min - pad), max + pad];

  const tickX = (t: number) => (shortSpan ? formatTimeFr(new Date(t).toISOString()) : formatDateFr(new Date(t).toISOString(), 'short'));

  return (
    <div>
      {sources.length > 1 && (
        <ul className="mb-2 flex flex-wrap gap-4 text-[13px] text-ink-soft" aria-label="Légende">
          {sources.map((s) => (
            <li key={s} className="flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded-full" style={{ background: SERIES[s].color }} aria-hidden="true" />
              {SERIES[s].label}
            </li>
          ))}
        </ul>
      )}
      <div className="h-56 w-full sm:h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-line)" strokeWidth={1} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={['dataMin', 'dataMax']}
              tickFormatter={tickX}
              tick={{ fill: 'var(--color-ink-soft)', fontSize: 12 }}
              tickLine={false}
              axisLine={{ stroke: 'var(--color-line-strong)' }}
              minTickGap={28}
            />
            <YAxis
              domain={domain}
              tickFormatter={(c: number) => formatEuros(c)}
              tick={{ fill: 'var(--color-ink-soft)', fontSize: 12 }}
              tickLine={false}
              axisLine={false}
              width={64}
              tickCount={4}
              allowDecimals={false}
            />
            <Tooltip content={HistoryTooltip} cursor={{ stroke: 'var(--color-ink-faint)', strokeWidth: 1 }} wrapperStyle={{ outline: 'none' }} />
            {sources.map((s) => (
              <Line
                key={s}
                dataKey={s}
                name={SERIES[s].label}
                type="stepAfter"
                stroke={SERIES[s].color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                connectNulls={false}
                isAnimationActive={!reduced}
                animationDuration={500}
                dot={(props: { cx?: number; cy?: number; payload?: Point; index?: number }) => {
                  const rec = props.payload?.[`${s}Rec`];
                  if (!rec || props.cx === undefined || props.cy === undefined) return <g key={`${s}-${props.index}`} />;
                  return <circle key={`${s}-${props.index}`} cx={props.cx} cy={props.cy} r={4} fill={SERIES[s].color} stroke="var(--color-surface)" strokeWidth={2} />;
                }}
                activeDot={{ r: 5, stroke: 'var(--color-surface)', strokeWidth: 2 }}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function HistoryTooltip({ active, payload, label }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as Point;
  const iso = new Date(typeof label === 'number' ? label : p.t).toISOString();
  return (
    <div className="rounded-xl border border-line/70 bg-surface px-3 py-2 text-sm shadow-lift">
      <div className="mb-1 text-xs font-semibold text-ink-soft">{p.now ? 'Aujourd’hui' : `${formatDateFr(iso, 'short')} à ${formatTimeFr(iso)}`}</div>
      {(['drive', 'magasin'] as const).map((s) =>
        p[s] === null ? null : (
          <div key={s} className="flex items-center gap-2">
            <span className="h-0.5 w-3 rounded-full" style={{ background: SERIES[s].color }} aria-hidden="true" />
            <span className="tabular font-semibold text-ink">{formatEuros(p[s])}</span>
            <span className="text-[13px] text-ink-soft">{SERIES[s].label}</span>
          </div>
        ),
      )}
    </div>
  );
}

/** Résumé textuel de l'historique (alternative au graphique, et cas d'un seul relevé). */
export function priceHistorySummary(history: ProductDetail['priceHistory']): { changes: number; first: ProductDetail['priceHistory'][number] | null } {
  const first = history[0] ?? null;
  const bySource = new Map<PriceSource, number>();
  for (const h of history) bySource.set(h.source, (bySource.get(h.source) ?? 0) + 1);
  const changes = [...bySource.values()].reduce((s, n) => s + Math.max(0, n - 1), 0);
  return { changes, first };
}
