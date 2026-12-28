import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence } from 'motion/react';
import { Mic, Plus, RefreshCw } from 'lucide-react';
import type { PantryItemDto, PantryLocation } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { usePantry, usePantryStats } from '@/api/queries/pantry';
import { Button, Card, EmptyState, PageHeader, Section, SegmentedControl, Skeleton } from '@/components/ui';
import { CookWithSection } from '@/features/pantry/CookWithSection';
import { PantryHero, PantryIllustration } from '@/features/pantry/PantryHero';
import { PantryItemCard, PantryItemCardSkeleton } from '@/features/pantry/PantryItemCard';
import { PantryItemDialog } from '@/features/pantry/PantryItemDialog';
import { PantryQuickAdd } from '@/features/pantry/PantryQuickAdd';
import { PantryStatsCard } from '@/features/pantry/PantryStatsCard';
import { PriorityBanner } from '@/features/pantry/PriorityBanner';
import { usePantryActions } from '@/features/pantry/usePantryActions';
import { LOCATION_BY_VALUE, LOCATIONS, PRIORITY_DAYS } from '@/features/pantry/utils';

const ZONE_PARAM = 'zone';

/** Page « Placard » : frigo, congélateur et placard avec leurs dates limites (DLC / DDM). */
export default function PantryPage() {
  const pantry = usePantry();
  const stats = usePantryStats();
  const actions = usePantryActions();
  const [params, setParams] = useSearchParams();

  const [quickOpen, setQuickOpen] = useState(false);
  const [editor, setEditor] = useState<{ open: boolean; item: PantryItemDto | null; location?: PantryLocation }>({ open: false, item: null });

  const items = useMemo(() => pantry.data ?? [], [pantry.data]);
  const counts = useMemo(() => {
    const c: Record<PantryLocation, number> = { frigo: 0, congelateur: 0, placard: 0 };
    for (const i of items) c[i.location]++;
    return c;
  }, [items]);
  const priority = useMemo(() => items.filter((i) => i.daysLeft !== null && i.daysLeft <= PRIORITY_DAYS), [items]);

  const requested = params.get(ZONE_PARAM) as PantryLocation | null;
  const zone: PantryLocation = requested && requested in LOCATION_BY_VALUE ? requested : (LOCATIONS.find((l) => counts[l.value] > 0)?.value ?? 'frigo');
  const setZone = (z: PantryLocation) => {
    const next = new URLSearchParams(params);
    next.set(ZONE_PARAM, z);
    setParams(next, { replace: true });
  };
  const zoneItems = items.filter((i) => i.location === zone);

  const openAdd = (location?: PantryLocation) => setEditor({ open: true, item: null, location });
  const openEdit = (item: PantryItemDto) => setEditor({ open: true, item });
  const closeEditor = () => setEditor((e) => ({ ...e, open: false }));

  const cardHandlers = {
    onEdit: openEdit,
    onUsed: actions.markUsed,
    onThrown: actions.markThrown,
    onDelete: (item: PantryItemDto) => void actions.remove(item),
  };

  return (
    <>
      <PageHeader
        title="Placard"
        emoji="🧊"
        subtitle="Ce qu’on a déjà à la maison, et ce qui doit partir en premier."
      />

      {pantry.isPending ? (
        <PantrySkeleton />
      ) : pantry.isError ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="📡"
            title="Placard injoignable"
            description={errorMessage(pantry.error)}
            action={
              <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void pantry.refetch()}>
                Réessayer
              </Button>
            }
          />
        </Card>
      ) : items.length === 0 ? (
        <>
          <Card variant="tinted" tone="blueberry" padding="lg" className="flex flex-col items-center overflow-hidden text-center">
            <PantryIllustration items={items} className="mt-2 mb-6" />
            <h2 className="font-display text-2xl font-semibold tracking-[-0.01em] text-ink">Votre placard est vide</h2>
            <p className="mt-2 max-w-lg text-[15px] text-ink-soft">
              En rentrant des courses, dictez simplement « les yaourts périment le 5, le poulet mardi » : Kourses calcule les dates, vous prévient avant
              qu’elles ne passent et propose des recettes pour finir ce qui presse.
            </p>
            <div className="mt-6 flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
              <Button size="lg" leftIcon={<Mic />} onClick={() => setQuickOpen(true)}>
                Dicter mes dates
              </Button>
              <Button variant="outline" size="lg" leftIcon={<Plus />} onClick={() => openAdd()}>
                Ajouter à la main
              </Button>
            </div>
          </Card>
          {stats.data && stats.data.used + stats.data.thrown > 0 && <PantryStatsCard stats={stats.data} />}
        </>
      ) : (
        <>
          <PantryHero items={items} onDictate={() => setQuickOpen(true)} onAdd={() => openAdd()} />

          <PriorityBanner items={priority} onUsed={actions.markUsed} onThrown={actions.markThrown} onEdit={openEdit} />

          <Section
            title="Mon inventaire"
            icon="🗂️"
            action={
              <Button variant="ghost" size="sm" leftIcon={<Plus />} onClick={() => openAdd(zone)}>
                Ajouter
              </Button>
            }
          >
            <SegmentedControl<PantryLocation>
              aria-label="Emplacement"
              fullWidth
              className="mb-4 sm:max-w-xl"
              value={zone}
              onChange={setZone}
              options={LOCATIONS.map((l) => ({
                value: l.value,
                label: (
                  <>
                    <span className="mr-1.5 hidden sm:inline" aria-hidden="true">
                      {l.emoji}
                    </span>
                    <span className="sm:hidden">{l.short}</span>
                    <span className="hidden sm:inline">{l.label}</span>
                    <span className="tabular ml-1.5 rounded-full bg-ink/8 px-1.5 text-[12px] leading-5 text-ink-soft dark:bg-white/10">{counts[l.value]}</span>
                  </>
                ),
              }))}
            />
            {zoneItems.length ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <AnimatePresence initial={false}>
                  {zoneItems.map((item) => (
                    <PantryItemCard key={item.id} item={item} {...cardHandlers} busy={actions.pendingId === item.id} />
                  ))}
                </AnimatePresence>
              </div>
            ) : (
              <Card variant="soft">
                <EmptyState
                  size="sm"
                  emoji={LOCATION_BY_VALUE[zone].emoji}
                  tone={LOCATION_BY_VALUE[zone].tone}
                  title={zone === 'frigo' ? 'Rien au frigo' : zone === 'congelateur' ? 'Rien au congélateur' : 'Rien au placard'}
                  description="Ajoutez un article ou dictez plusieurs produits d’un coup."
                  action={
                    <Button variant="outline" leftIcon={<Plus />} onClick={() => openAdd(zone)}>
                      Ajouter ici
                    </Button>
                  }
                />
              </Card>
            )}
          </Section>

          <CookWithSection items={priority} />

          {stats.data && <PantryStatsCard stats={stats.data} />}
        </>
      )}

      <PantryQuickAdd open={quickOpen} onClose={() => setQuickOpen(false)} />
      <PantryItemDialog
        open={editor.open}
        onClose={closeEditor}
        item={editor.item}
        defaultLocation={editor.location}
        onDelete={async (item) => {
          if (await actions.remove(item)) closeEditor();
        }}
      />
    </>
  );
}

function PantrySkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement du placard">
      <Skeleton className="mb-8 h-56 w-full rounded-[32px] sm:h-60" />
      <Skeleton className="mb-4 h-10 w-full rounded-full sm:max-w-xl" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <PantryItemCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
