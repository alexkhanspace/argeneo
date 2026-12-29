import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { PromoBadge } from './PromoBadge';
import { QualityBadges, qualityBadgeSpecs } from './QualityBadges';
import { toast } from 'sonner';
import { ArrowLeft, Plus, RefreshCw } from 'lucide-react';
import type { ProductSummary, RayonCode } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { flattenPages, useCreateCustomProduct, useProductSearch } from '@/api/queries/catalog';
import { Button, Dialog, EmptyState, Price, SearchInput, Skeleton, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useDebounce } from '@/lib/hooks';
import { CustomProductForm } from '@/features/catalog/CustomProductForm';
import { formatCount } from '@/features/catalog/format';
import { useInfiniteSentinel } from '@/features/catalog/hooks';
import { ProductBadges, productMetaText } from '@/features/catalog/ProductBits';
import { RayonFilter } from '@/features/catalog/RayonFilter';
import { ProductThumb } from './ProductThumb';

/** Recherche + choix d'un produit du catalogue (dialogue). */
export interface ProductPickerProps {
  open: boolean;
  onClose: () => void;
  onPick: (product: ProductSummary) => void;
  initialQuery?: string;
  /** true : alimentaire seulement ; false : non alimentaire seulement ; undefined : tout. */
  food?: boolean;
  title?: string;
}

/**
 * Dialogue de choix d'un produit : recherche instantanée, filtres par rayon, clavier (↑ ↓ Entrée)
 * ou toucher ; si rien ne convient, création d'un produit personnel du foyer.
 * Après un choix, `onPick(produit)` puis `onClose()` sont appelés.
 *
 *   <ProductPicker open={open} onClose={() => setOpen(false)} food={false} title="Ajouter un article"
 *     onPick={(p) => addItem.mutate({ productId: p.id })} />
 */
export function ProductPicker(props: ProductPickerProps) {
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title={props.title ?? 'Choisir un produit'}
      description={props.food === false ? 'Hygiène, entretien, maison, animaux…' : props.food === true ? 'Produits alimentaires du catalogue Leclerc et vos produits perso.' : undefined}
      size="lg"
      flush
      className="h-[88dvh] sm:h-[min(84dvh,780px)]"
    >
      <PickerBody {...props} />
    </Dialog>
  );
}

function PickerBody({ onClose, onPick, initialQuery, food }: ProductPickerProps) {
  const uid = useId().replace(/:/g, '');
  const listId = `pp${uid}-list`;
  const [query, setQuery] = useState(initialQuery ?? '');
  const [rayon, setRayon] = useState<RayonCode | null>(null);
  const [active, setActive] = useState(0);
  const [view, setView] = useState<'search' | 'create'>('search');
  const listRef = useRef<HTMLUListElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const debounced = useDebounce(query.trim(), 200);

  const search = useProductSearch({ q: debounced || undefined, rayon: rayon ?? undefined, food });
  const items = useMemo(() => flattenPages(search.data), [search.data]);
  const total = search.data?.pages[0]?.total ?? 0;
  const create = useCreateCustomProduct();

  useEffect(() => setActive(0), [debounced, rayon]);

  useInfiniteSentinel(
    sentinelRef,
    () => {
      if (search.hasNextPage && !search.isFetchingNextPage) void search.fetchNextPage();
    },
    view === 'search' && !!search.hasNextPage,
    search.data?.pages.length ?? 0,
  );

  // L'option active reste visible quand on navigue au clavier.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (p: ProductSummary) => {
    onPick(p);
    onClose();
  };

  const openCreate = () => {
    setView('create');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length) setActive((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const p = items[active];
      if (p && debounced === query.trim()) pick(p);
      else if (!items.length && query.trim() && !search.isFetching) openCreate();
    }
  };

  const createLabel = query.trim().replace(/\s+/g, ' ').slice(0, 200);

  if (view === 'create') {
    return (
      <div className="px-5 pt-1 pb-6 sm:px-7">
        <Button variant="ghost" size="sm" leftIcon={<ArrowLeft />} className="-ml-3 mb-3" onClick={() => setView('search')}>
          Retour à la recherche
        </Button>
        <div className="mb-4 rounded-2xl bg-aubergine-soft px-4 py-3 text-sm text-aubergine-ink">
          <p className="font-semibold">Nouveau produit perso</p>
          <p className="mt-0.5">Pour ce qui n’est pas dans l’export Leclerc : vrac, coupe, marché… Il reste visible uniquement par votre foyer.</p>
        </div>
        <CustomProductForm
          initial={{ label: createLabel, rayon: rayon ?? undefined }}
          food={food}
          submitLabel="Créer et choisir"
          loading={create.isPending}
          onCancel={() => setView('search')}
          onSubmit={(body) =>
            create.mutate(body, {
              onSuccess: (product) => {
                toast.success(`« ${product.label} » ajouté à vos produits.`);
                pick(product);
              },
              onError: (err) => toast.error(errorMessage(err)),
            })
          }
        />
      </div>
    );
  }

  const firstLoad = search.isPending;
  const showCreateCta = !!createLabel && !firstLoad && !search.isError;
  const activeId = items[active] ? `${listId}-opt-${items[active].id}` : undefined;

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 border-b border-line/70 bg-surface px-5 pt-1 pb-3 sm:px-7">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder={food === false ? 'Lessive, essuie-tout, croquettes…' : 'Penne, lait, poulet…'}
          label="Rechercher un produit"
          data-autofocus="true"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          onKeyDown={onKeyDown}
        />
        <RayonFilter value={rayon} onChange={setRayon} food={food} className="no-scrollbar -mx-5 mt-3 px-5 sm:-mx-7 sm:px-7" />
      </div>

      <div className="flex-1 px-3 py-2 sm:px-5" aria-busy={search.isFetching || undefined}>
        <div className="flex h-8 items-center justify-between px-2 text-[13px] text-ink-soft" aria-live="polite">
          <span>
            {firstLoad ? 'Recherche…' : search.isError ? '' : total === 0 ? 'Aucun produit' : `${formatCount(total)} ${total > 1 ? 'produits' : 'produit'}${debounced ? ` pour « ${debounced} »` : ''}`}
          </span>
          {search.isFetching && !search.isFetchingNextPage && !firstLoad && <Spinner size="xs" label="Mise à jour des résultats" />}
        </div>

        {firstLoad ? (
          <ul className="flex flex-col gap-1" aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => (
              <li key={i} className="flex items-center gap-3 px-2 py-2">
                <Skeleton className="size-14 rounded-2xl" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton shape="text" className="h-4 w-3/4" />
                  <Skeleton shape="text" className="w-1/3" />
                </div>
                <Skeleton shape="text" className="h-5 w-14" />
              </li>
            ))}
          </ul>
        ) : search.isError ? (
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
        ) : items.length === 0 ? (
          <EmptyState
            size="sm"
            emoji={debounced || rayon ? '🔎' : '🏪'}
            title={debounced ? `Rien pour « ${debounced} »` : rayon ? 'Aucun produit dans ce rayon' : 'Le catalogue est vide'}
            description={
              debounced
                ? 'Essayez un autre mot (« lait » plutôt que « lait demi-écrémé bio »), ou créez le produit.'
                : rayon
                  ? 'Choisissez un autre rayon ou retirez le filtre.'
                  : 'Importez l’export CSV Leclerc dans les Réglages, ou créez vos propres produits.'
            }
            action={
              createLabel ? (
                <Button leftIcon={<Plus />} onClick={openCreate}>
                  Créer « {createLabel} »
                </Button>
              ) : rayon ? (
                <Button variant="outline" onClick={() => setRayon(null)}>
                  Tous les rayons
                </Button>
              ) : (
                <Button variant="outline" leftIcon={<Plus />} onClick={openCreate}>
                  Créer un produit perso
                </Button>
              )
            }
          />
        ) : (
          <>
            <ul ref={listRef} id={listId} role="listbox" aria-label="Produits trouvés" className={cn('flex flex-col gap-0.5 transition-opacity', search.isPlaceholderData && 'opacity-60')}>
              {items.map((p, i) => (
                <PickerOption key={p.id} id={`${listId}-opt-${p.id}`} index={i} product={p} active={i === active} onHover={() => setActive(i)} onPick={() => pick(p)} />
              ))}
            </ul>
            <div ref={sentinelRef} className="flex h-12 items-center justify-center">
              {search.isFetchingNextPage && <Spinner size="sm" label="Chargement de la suite" />}
              {search.hasNextPage && !search.isFetchingNextPage && (
                <Button variant="ghost" size="sm" onClick={() => void search.fetchNextPage()}>
                  Afficher plus de produits
                </Button>
              )}
            </div>
          </>
        )}

        {showCreateCta && items.length > 0 && (
          <div className="mx-2 mt-1 mb-4 rounded-2xl border border-dashed border-line-strong p-3 sm:p-4">
            <p className="text-[13px] text-ink-soft">Pas le bon produit ?</p>
            <Button variant="soft" tone="aubergine" leftIcon={<Plus />} className="mt-2 max-w-full" onClick={openCreate}>
              Créer « {createLabel} » comme produit perso
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function PickerOption({ id, index, product, active, onHover, onPick }: { id: string; index: number; product: ProductSummary; active: boolean; onHover: () => void; onPick: () => void }) {
  const meta = productMetaText(product);
  const quality = qualityBadgeSpecs(product.quality).length > 0;
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      data-index={index}
      onMouseMove={active ? undefined : onHover}
      onClick={onPick}
      className={cn(
        'group flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl px-2 py-2 transition-colors duration-100 select-none',
        active ? 'bg-tomato-soft/70' : 'hover:bg-surface-2 active:bg-surface-3',
        !product.available && 'opacity-60',
      )}
    >
      <ProductThumb product={product} size="md" />
      <div className="min-w-0 flex-1">
        <div className="line-clamp-2 text-[15px] leading-snug font-semibold text-ink">{product.label}</div>
        {(meta || product.custom || product.priceIsEstimate || !product.available || quality) && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-soft">
            {meta && <span className="tabular">{meta}</span>}
            {quality && <QualityBadges quality={product.quality} size="sm" />}
            <ProductBadges product={product} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end">
        <Price cents={product.effectivePriceCents ?? product.priceCents} size="md" empty="Prix ?" />
        {product.promo?.active && <PromoBadge promo={product.promo} size="sm" />}
        {product.priceSource && <span className="text-[11px] font-semibold text-ink-faint">{product.priceSource === 'drive' ? 'drive' : 'magasin'}</span>}
      </div>
    </li>
  );
}
