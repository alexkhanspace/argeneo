import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, RefreshCw, RotateCcw, Search, UploadCloud } from 'lucide-react';
import type { CatalogStats, ProductSummary, RayonCode } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useMe } from '@/api/queries/auth';
import { flattenPages, useCatalogStats, useProductSearch } from '@/api/queries/catalog';
import { useReference } from '@/api/queries/reference';
import { CatalogImportCard } from '@/components/catalog/CatalogImportCard';
import { ProductPicker } from '@/components/catalog/ProductPicker';
import { Blob, Button, Card, CardDescription, CardHeader, CardTitle, EmptyState, PageHeader, SearchInput, Section, SegmentedControl, Skeleton, Spinner, StatTile, Switch } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatPercent, plural } from '@/lib/format';
import { useDebounce } from '@/lib/hooks';
import { CreateCustomProductDialog, CustomProductsSection } from '@/features/catalog/CustomProducts';
import { formatCount, SOURCE_LABEL } from '@/features/catalog/format';
import { useInfiniteSentinel } from '@/features/catalog/hooks';
import { ProductCard, ProductCardSkeleton } from '@/features/catalog/ProductCard';
import { RayonDonut } from '@/features/catalog/RayonDonut';
import { RayonFilter } from '@/features/catalog/RayonFilter';
import { RayonTiles } from '@/features/catalog/RayonTiles';

type FoodFilter = 'all' | 'food' | 'nonfood';

const IMPORT_ANCHOR = 'mise-a-jour';
const BROWSE_ANCHOR = 'parcourir';

/** Page « Catalogue » : état du catalogue Leclerc, recherche, produits perso, import. */
export default function CatalogPage() {
  const stats = useCatalogStats();
  const me = useMe();
  const priceSource = me.data?.household.priceSource ?? 'drive';
  const isAdmin = me.data?.user.isAdmin === true;
  const browseRef = useRef<HTMLDivElement>(null);
  const [params, setParams] = useSearchParams();
  const rayon = (params.get('rayon') as RayonCode | null) ?? null;

  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const selectRayon = (r: RayonCode) => {
    const next = new URLSearchParams(params);
    if (rayon === r) next.delete('rayon');
    else next.set('rayon', r);
    setParams(next, { replace: true });
    window.setTimeout(() => browseRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const s = stats.data;
  const empty = !!s && s.totalProducts === 0;
  const navigate = useNavigate();
  const [quickOpen, setQuickOpen] = useState(false);

  return (
    <>
      <PageHeader
        title="Catalogue"
        emoji="🏪"
        subtitle={`Prix Leclerc Belfort, source préférée : ${SOURCE_LABEL[priceSource].toLowerCase()} (repli sur l’autre source).`}
        actions={
          !empty && (
            <>
              <Button leftIcon={<Search />} onClick={() => setQuickOpen(true)}>
                Rechercher
              </Button>
              {isAdmin && (
                <Button variant="outline" leftIcon={<UploadCloud />} onClick={() => scrollTo(IMPORT_ANCHOR)}>
                  Mettre à jour
                </Button>
              )}
            </>
          )
        }
      />
      <ProductPicker open={quickOpen} onClose={() => setQuickOpen(false)} title="Recherche rapide" onPick={(p) => navigate(`/catalogue/${p.id}`)} />

      {stats.isPending ? (
        <OverviewSkeleton />
      ) : stats.isError ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="📡"
            title="Catalogue injoignable"
            description={errorMessage(stats.error)}
            action={
              <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void stats.refetch()}>
                Réessayer
              </Button>
            }
          />
        </Card>
      ) : empty || !s ? (
        <>
          <Card variant="tinted" tone="saffron" className="mb-6">
            <EmptyState
              size="md"
              emoji="🏪"
              stickers={['🥖', '🧀']}
              tone="saffron"
              title="Le catalogue est encore vide"
              description={
                isAdmin
                  ? 'Importez l’export Leclerc de Belfort (fichier Excel complet ou CSV) : Kourses en tire les prix, les promotions, les contenances et les rayons pour chiffrer vos listes de courses.'
                  : 'Le catalogue Leclerc est géré par l’administrateur de Kourses. En attendant, vous pouvez ajouter vos propres produits et le pack de produits frais.'
              }
              action={
                isAdmin ? (
                  <Button leftIcon={<UploadCloud />} onClick={() => scrollTo(IMPORT_ANCHOR)}>
                    Importer un fichier
                  </Button>
                ) : undefined
              }
            />
          </Card>
          <div id={IMPORT_ANCHOR} className="scroll-mt-6">
            <CatalogImportCard />
          </div>
          <CustomProductsSection />
        </>
      ) : (
        <>
          <Overview stats={s} priceSource={priceSource} selected={rayon} onSelectRayon={selectRayon} />
          <CustomProductsSection />
          <div ref={browseRef} id={BROWSE_ANCHOR} className="mt-8 scroll-mt-6 sm:mt-10">
            <BrowseSection />
          </div>
          <Section id={IMPORT_ANCHOR} title="Mise à jour du catalogue" icon="🔄" className="scroll-mt-6">
            <CatalogImportCard />
          </Section>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Vue d'ensemble
// ---------------------------------------------------------------------------

function lastUpdateText(stats: CatalogStats): string {
  const parts = stats.bySource
    .filter((s) => s.offers > 0)
    .map((s) => `${SOURCE_LABEL[s.source]} ${s.lastImportAt ? `mis à jour le ${formatDateFr(s.lastImportAt, 'dayMonth')}` : 'en cours d’import'}`);
  return parts.length ? parts.join(' · ') : 'Aucun export importé';
}

function Overview({ stats, priceSource, selected, onSelectRayon }: { stats: CatalogStats; priceSource: 'drive' | 'magasin'; selected: RayonCode | null; onSelectRayon: (r: RayonCode) => void }) {
  const leclerc = stats.totalProducts - (stats.customProducts ?? 0);
  const pref = stats.bySource.find((b) => b.source === priceSource);
  return (
    <div className="flex flex-col gap-4">
      <Card variant="tinted" tone="basil" padding="lg" className="relative isolate overflow-hidden">
        <div className="pointer-events-none absolute -top-16 -right-10 size-64 opacity-70 sm:size-80" aria-hidden="true">
          <Blob className="size-full" color="color-mix(in oklab, var(--color-basil) 18%, transparent)" seed="catalogue" />
        </div>
        <div
          className="pointer-events-none absolute top-5 right-4 grid grid-cols-3 gap-1.5 text-[24px] leading-none opacity-90 sm:top-auto sm:right-5 sm:bottom-4 sm:gap-2 sm:text-[34px] sm:opacity-100 lg:right-10 lg:text-[44px]"
          aria-hidden="true"
        >
          <span className="rotate-[-10deg] animate-float">🥕</span>
          <span className="translate-y-3 rotate-6 animate-float [animation-delay:-1.5s]">🧀</span>
          <span className="rotate-[-4deg] animate-float [animation-delay:-3s]">🥖</span>
          <span className="rotate-12 animate-float [animation-delay:-2s]">🍝</span>
          <span className="translate-y-3 rotate-[-8deg] animate-float [animation-delay:-4s]">🧴</span>
          <span className="rotate-3 animate-float [animation-delay:-0.5s]">🧃</span>
        </div>
        <div className="relative max-w-xl">
          <p className="text-xs font-bold tracking-[0.1em] text-basil-ink uppercase">E.Leclerc Belfort</p>
          <p className="mt-2 font-display text-[40px] leading-none font-semibold tracking-[-0.03em] text-ink sm:text-[52px]">
            <span className="tabular">{formatCount(stats.availableProducts)}</span>
          </p>
          <p className="mt-1.5 text-[15px] font-semibold text-ink">{plural(stats.availableProducts, 'produit disponible', 'produits disponibles')} pour vos listes</p>
          <p className="mt-1 text-sm text-ink-soft">{lastUpdateText(stats)}</p>
          {pref && pref.offers === 0 && (
            <p className="mt-3 inline-flex rounded-full bg-surface/80 px-3 py-1 text-[13px] font-semibold text-saffron-ink">
              Aucun prix {SOURCE_LABEL[priceSource].toLowerCase()} importé : les prix viennent de l’autre source.
            </p>
          )}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <StatTile
            icon="🏷️"
            tone="tomato"
            label="Produits Leclerc"
            value={formatCount(leclerc)}
            hint={`dont ${formatCount(Math.max(0, stats.availableProducts - (stats.customProducts ?? 0)))} disponibles`}
          />
          <StatTile icon="⚖️" tone="saffron" label="Contenance connue" value={formatPercent(stats.withPackSize / Math.max(1, stats.totalProducts))} hint="prix au kilo calculable" />
          <StatTile icon="🥗" tone="basil" label="Valeurs nutritionnelles" value={formatCount(stats.withNutrition)} hint="export ou Open Food Facts" />
          <StatTile icon="🏡" tone="aubergine" label="Mes produits" value={formatCount(stats.customProducts ?? 0)} hint="vrac, coupe, marché" />
        </div>
        <Card>
          <CardHeader>
            <CardTitle icon="🧭">Répartition par rayon</CardTitle>
            <CardDescription>Produits disponibles ; touchez un rayon pour le parcourir.</CardDescription>
          </CardHeader>
          <RayonDonut byRayon={stats.byRayon} selected={selected} onSelect={onSelectRayon} />
        </Card>
      </div>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden="true">
      <Skeleton className="h-48 rounded-3xl" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-32 rounded-3xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-3xl" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Parcourir
// ---------------------------------------------------------------------------

function BrowseSection() {
  const [params, setParams] = useSearchParams();
  const { data: ref } = useReference();
  const q = params.get('q') ?? '';
  const rayon = (params.get('rayon') as RayonCode | null) ?? null;
  const foodParam = params.get('type');
  const food: FoodFilter = foodParam === 'alimentaire' ? 'food' : foodParam === 'non-alimentaire' ? 'nonfood' : 'all';
  const availableOnly = params.get('tous') !== '1';
  const [text, setText] = useState(q);
  const debounced = useDebounce(text.trim(), 250);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState(false);

  const update = useCallback(
    (changes: Record<string, string | null>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(changes)) {
            if (v === null || v === '') next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  // Texte de recherche -> URL (après la pause de frappe ; seulement quand la saisie change).
  const qRef = useRef(q);
  qRef.current = q;
  useEffect(() => {
    if (debounced !== qRef.current) update({ q: debounced || null });
  }, [debounced, update]);
  // URL -> champ (navigation arrière, lien).
  useEffect(() => {
    setText((t) => (t.trim() === q ? t : q));
  }, [q]);

  // Un rayon incompatible avec le filtre alimentaire est retiré.
  const rayonRef = rayon ? ref?.rayons.find((r) => r.code === rayon) : undefined;
  const foodBool = food === 'food' ? true : food === 'nonfood' ? false : undefined;
  useEffect(() => {
    if (rayonRef && foodBool !== undefined && rayonRef.isFood !== foodBool) update({ rayon: null });
  }, [rayonRef, foodBool, update]);

  // Sans recherche ni rayon : grille des rayons plutôt qu'un inventaire alphabétique de 200 000 lignes.
  const showTiles = !q && !rayon;
  const search = useProductSearch({ q: q || undefined, rayon: rayon ?? undefined, food: foodBool, availableOnly, pageSize: 40 }, { enabled: !showTiles });
  const items = useMemo(() => flattenPages(search.data), [search.data]);
  const total = search.data?.pages[0]?.total ?? 0;
  const filtered = !!q || !!rayon || food !== 'all' || !availableOnly;

  useInfiniteSentinel(
    sentinelRef,
    () => {
      if (search.hasNextPage && !search.isFetchingNextPage) void search.fetchNextPage();
    },
    !!search.hasNextPage,
    search.data?.pages.length ?? 0,
    '800px 0px',
  );

  const reset = () => {
    setText('');
    setParams(new URLSearchParams(), { replace: true });
  };

  return (
    <Section title="Parcourir le catalogue" icon="🔎" description="Les produits disponibles d’abord, classés par pertinence ; vos produits perso sont inclus.">
      <div className="flex flex-col gap-3">
        <SearchInput value={text} onChange={setText} placeholder="Rechercher : penne, lait demi-écrémé, lessive…" label="Rechercher dans le catalogue" size="lg" />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <SegmentedControl<FoodFilter>
            aria-label="Type de produits"
            size="sm"
            value={food}
            onChange={(v) => update({ type: v === 'food' ? 'alimentaire' : v === 'nonfood' ? 'non-alimentaire' : null })}
            options={[
              { value: 'all', label: 'Tout' },
              { value: 'food', label: 'Alimentaire' },
              { value: 'nonfood', label: 'Non alimentaire' },
            ]}
          />
          <Switch checked={availableOnly} onChange={(v) => update({ tous: v ? null : '1' })} label="Disponibles seulement" className="min-h-10 gap-3" />
        </div>
        {!showTiles && (
          <RayonFilter value={rayon} onChange={(r) => update({ rayon: r })} food={foodBool} counts={!q} className="-mx-4 px-4 pb-1 max-lg:no-scrollbar sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10" />
        )}
      </div>

      {showTiles ? (
        <>
          <p className="mt-4 mb-3 text-sm text-ink-soft">Choisissez un rayon ou lancez une recherche.</p>
          <RayonTiles food={foodBool} onSelect={(r) => update({ rayon: r })} />
        </>
      ) : (
        <BrowseResults q={q} total={total} items={items} search={search} filtered={filtered} reset={reset} sentinelRef={sentinelRef} onCreate={() => setCreating(true)} />
      )}
      <CreateCustomProductDialog open={creating} onClose={() => setCreating(false)} initial={{ label: q, rayon: rayon ?? undefined }} />
    </Section>
  );
}

function BrowseResults({
  q,
  total,
  items,
  search,
  filtered,
  reset,
  sentinelRef,
  onCreate,
}: {
  q: string;
  total: number;
  items: ProductSummary[];
  search: ReturnType<typeof useProductSearch>;
  filtered: boolean;
  reset: () => void;
  sentinelRef: RefObject<HTMLDivElement | null>;
  onCreate: () => void;
}) {
  return (
    <>
      <div className="mt-4 mb-3 flex min-h-9 items-center justify-between gap-3" aria-live="polite">
        <p className="text-sm text-ink-soft">
          {search.isPending ? (
            'Recherche…'
          ) : search.isError ? (
            ''
          ) : (
            <>
              <span className="tabular font-semibold text-ink">{formatCount(total)}</span> {plural(total, 'produit', 'produits')}
              {q && <> pour « {q} »</>}
            </>
          )}
          {search.isFetching && !search.isFetchingNextPage && !search.isPending && <Spinner size="xs" className="ml-2 align-[-2px]" label="Mise à jour" />}
        </p>
        {filtered && (
          <Button variant="ghost" size="sm" leftIcon={<RotateCcw />} onClick={reset}>
            Réinitialiser
          </Button>
        )}
      </div>

      {search.isPending ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <ProductCardSkeleton key={i} />
          ))}
        </div>
      ) : search.isError ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="📡"
            title="Recherche impossible"
            description={errorMessage(search.error)}
            action={
              <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void search.refetch()}>
                Réessayer
              </Button>
            }
          />
        </Card>
      ) : items.length === 0 ? (
        <Card variant="soft">
          <EmptyState
            size="sm"
            emoji="🔎"
            stickers={['🥫']}
            title={q ? `Rien pour « ${q} »` : 'Aucun produit ne correspond'}
            description={
              q
                ? 'Essayez un mot plus court ou un synonyme (« yaourt » plutôt que « yaourts nature bio »). Un produit acheté au marché ou à la coupe ? Créez-le.'
                : 'Retirez un filtre pour voir plus de produits.'
            }
            action={
              q ? (
                <Button leftIcon={<Plus />} onClick={onCreate}>
                  Créer « {q} » comme produit perso
                </Button>
              ) : undefined
            }
            secondaryAction={
              <Button variant="ghost" leftIcon={<RotateCcw />} onClick={reset}>
                Réinitialiser les filtres
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <div className={cn('grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5', search.isPlaceholderData && 'opacity-60')}>
            {items.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
            {search.isFetchingNextPage && Array.from({ length: 5 }, (_, i) => <ProductCardSkeleton key={`s${i}`} />)}
          </div>
          <div ref={sentinelRef} className="mt-6 flex justify-center">
            {search.hasNextPage ? (
              <Button variant="outline" loading={search.isFetchingNextPage} onClick={() => void search.fetchNextPage()}>
                Afficher plus de produits
              </Button>
            ) : (
              items.length > 12 && <p className="text-sm text-ink-soft">C’est tout pour cette recherche.</p>
            )}
          </div>
        </>
      )}
    </>
  );
}
