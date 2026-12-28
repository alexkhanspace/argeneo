import type { PantryStats } from '@shared/api-types';
import { Card, RingProgress, Section, StatTile } from '@/components/ui';
import { formatDateFr, formatPercent, NBSP, plural } from '@/lib/format';

/** Bilan anti-gaspillage du mois : utilisés vs jetés, ajoutés, part sauvée. */
export function PantryStatsCard({ stats }: { stats: PantryStats }) {
  const consumed = stats.used + stats.thrown;
  const ratio = consumed ? stats.used / consumed : 0;
  const month = formatDateFr(stats.from, 'monthYear');

  return (
    <Section title="Ce mois-ci" icon="📊" description={`Bilan anti-gaspillage de ${month}.`}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="col-span-2 flex items-center gap-4 lg:col-span-2" padding="md">
          <RingProgress value={ratio} size={84} tone={consumed === 0 ? 'blueberry' : ratio >= 0.8 ? 'basil' : ratio >= 0.5 ? 'saffron' : 'tomato'} aria-label="Part des articles utilisés plutôt que jetés">
            <span className="tabular font-display text-lg font-semibold text-ink">{consumed ? formatPercent(ratio) : '—'}</span>
          </RingProgress>
          <div className="min-w-0">
            <p className="font-display text-lg leading-tight font-semibold text-ink">
              {consumed === 0 ? 'Rien de consommé pour l’instant' : ratio >= 0.8 ? 'Bravo, presque rien de perdu\u00A0!' : ratio >= 0.5 ? 'Pas mal, on peut encore mieux faire' : 'Beaucoup de pertes ce mois-ci'}
            </p>
            <p className="mt-1 text-sm text-ink-soft">
              {consumed === 0
                ? 'Touchez « Utilisé » ou « Jeté » sur un article pour suivre le gaspillage.'
                : `${stats.used}${NBSP}${plural(stats.used, 'article utilisé', 'articles utilisés')} sur ${consumed} ${plural(consumed, 'terminé', 'terminés')}.`}
            </p>
          </div>
        </Card>
        <StatTile size="sm" tone="basil" icon="✅" label={plural(stats.used, 'Utilisé', 'Utilisés')} value={stats.used} />
        <StatTile size="sm" tone="tomato" icon="🗑️" label={plural(stats.thrown, 'Jeté', 'Jetés')} value={stats.thrown} hint={stats.expired ? `${stats.expired} en date dépassée` : undefined} />
      </div>
    </Section>
  );
}
