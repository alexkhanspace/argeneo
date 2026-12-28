import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { CalendarPlus, History, MoreHorizontal, PartyPopper, RefreshCw, Repeat, RotateCcw, Share2, Store, Sun, Tags, X } from 'lucide-react';
import { toast } from 'sonner';
import type { ProductSummary, ShoppingItemDto, ShoppingListDetail, UpdateShoppingItemRequest } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useReference } from '@/api/queries/reference';
import { useAddItem, useAdoptPromo, useCompleteList, useCurrentList, useDeleteItem, useGenerateList, useList, useShoppingSync, useUpdateItem, type GenerateListVars } from '@/api/queries/shopping';
import { ProductPicker } from '@/components/catalog/ProductPicker';
import { Button, Card, DropdownMenu, EmptyState, IconButton, LinkButton, PageHeader, SegmentedControl, StatTile, useConfirm, type DropdownItem } from '@/components/ui';
import { cn } from '@/lib/cn';
import { addDays, formatDateFr, formatEuros, formatWeekRange, mondayOf, NBSP, plural, todayIso } from '@/lib/format';
import { useLocalStorage, useOnline, usePrefersReducedMotion } from '@/lib/hooks';
import { CelebrationDialog, CompleteDialog, type CompleteChoice } from '@/features/shopping/CompleteDialog';
import { ExportDialog } from '@/features/shopping/ExportDialog';
import { HistoryDialog } from '@/features/shopping/HistoryDialog';
import { ItemEditDialog } from '@/features/shopping/ItemEditDialog';
import { BottomBar, GenerationNotice, ShoppingEmpty, ShoppingSkeleton, SyncNotice } from '@/features/shopping/ListNotices';
import { MissingDialog } from '@/features/shopping/MissingDialog';
import { displayLabel, groupByRayon, hasDeal, matchesFilter, type FoodFilter } from '@/features/shopping/model';
import { QuickAddBar } from '@/features/shopping/QuickAddBar';
import { BasketSection, RayonSection } from '@/features/shopping/RayonSection';
import { RecurringDialog } from '@/features/shopping/RecurringDialog';
import type { ShoppingItemActions } from '@/features/shopping/ShoppingItemRow';
import { ShoppingSummary, StoreProgress } from '@/features/shopping/ShoppingSummary';
import { useStoreMode, type WakeLockState } from '@/features/shopping/useStoreMode';

/** Durée pendant laquelle un article coché reste dans son rayon (célébration) avant de rejoindre le panier. */
const SETTLE_MS = 750;

/** Page « Courses » : liste en cours (/courses) ou liste passée en lecture (/courses/:listId). */
export default function ShoppingPage() {
  const { listId } = useParams();
  if (listId) return <ArchivedList listId={listId} />;
  return <CurrentList />;
}

// ---------------------------------------------------------------------------
// Liste en cours
// ---------------------------------------------------------------------------

function CurrentList() {
  const current = useCurrentList();
  const list = current.data;

  if (!list) {
    return (
      <>
        <PageHeader title="Courses" emoji="🛒" subtitle="La liste de la semaine, rangée par rayon et chiffrée." />
        {current.isError ? (
          <Card variant="soft">
            <EmptyState
              size="sm"
              emoji="📡"
              title="Liste injoignable"
              description={errorMessage(current.error)}
              action={
                <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void current.refetch()}>
                  Réessayer
                </Button>
              }
            />
          </Card>
        ) : current.fetchStatus === 'paused' ? (
          <Card variant="soft">
            <EmptyState
              size="sm"
              emoji="📶"
              title="Hors ligne"
              description="La liste n’a pas encore été ouverte sur cet appareil. Elle s’affichera dès le retour du réseau, puis restera consultable hors ligne."
            />
          </Card>
        ) : (
          <ShoppingSkeleton />
        )}
      </>
    );
  }
  return <ListScreen list={list} refreshing={current.isFetching} />;
}

function ListScreen({ list, refreshing }: { list: ShoppingListDetail; refreshing: boolean }) {
  const reference = useReference();
  const sync = useShoppingSync();
  const online = useOnline();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { storeMode, setStoreMode, wakeLock } = useStoreMode();
  const [filter, setFilter] = useLocalStorage<FoodFilter>('kourses:shopping:filter', 'all');
  const [basketOpen, setBasketOpen] = useLocalStorage<boolean>('kourses:shopping:basket-open', true);

  const monday = mondayOf(todayIso());
  const add = useAddItem();
  const update = useUpdateItem();
  const del = useDeleteItem();
  const generate = useGenerateList(monday);
  const complete = useCompleteList();
  const adopt = useAdoptPromo();
  const reducedMotion = usePrefersReducedMotion();

  const inputRef = useRef<HTMLInputElement>(null);
  const [edit, setEdit] = useState<{ item: ShoppingItemDto; focus?: 'note' } | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<ShoppingItemDto | null>(null);
  const [catalog, setCatalog] = useState<{ open: boolean; query: string }>({ open: false, query: '' });
  const [missingOpen, setMissingOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [celebration, setCelebration] = useState<ShoppingListDetail | null>(null);
  const [recurringOpen, setRecurringOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  // --- Bons plans : lignes qui ont une promotion équivalente plus avantageuse ---------------
  // Les lignes affichées sont figées à l'ouverture : une ligne dont on vient de « Prendre » le bon
  // plan reste visible (nouveau produit) au lieu de disparaître sous le doigt.
  const [dealIds, setDealIds] = useState<ReadonlySet<string> | null>(null);
  const dealsRef = useRef<HTMLDivElement>(null);
  const [scrollToDeals, setScrollToDeals] = useState(0);
  const showDeals = useCallback(() => {
    setDealIds(new Set(list.items.filter(hasDeal).map((i) => i.id)));
    setScrollToDeals((n) => n + 1);
  }, [list.items]);
  useEffect(() => {
    if (!scrollToDeals) return;
    const id = window.requestAnimationFrame(() => dealsRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' }));
    return () => window.cancelAnimationFrame(id);
  }, [scrollToDeals, reducedMotion]);

  // --- Coche : courte célébration avant de rejoindre « Dans le panier » -------------
  const [settling, setSettling] = useState<ReadonlySet<string>>(() => new Set());
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) window.clearTimeout(t);
      map.clear();
    };
  }, []);
  const markSettling = useCallback((id: string, on: boolean) => {
    const prev = timers.current.get(id);
    if (prev) window.clearTimeout(prev);
    timers.current.delete(id);
    setSettling((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    if (!on) return;
    timers.current.set(
      id,
      window.setTimeout(() => {
        timers.current.delete(id);
        setSettling((s) => {
          const next = new Set(s);
          next.delete(id);
          return next;
        });
      }, SETTLE_MS),
    );
  }, []);

  // --- Actions sur les articles -------------------------------------------------------
  const { mutate: mutateItem } = update;
  const { mutate: deleteItem } = del;
  const { mutate: adoptPromo } = adopt;
  const updateItem = useCallback((id: string, patch: UpdateShoppingItemRequest, product?: ProductSummary | null) => mutateItem({ id, patch, product }), [mutateItem]);

  const actions: ShoppingItemActions = useMemo(
    () => ({
      onToggle: (item, checked) => {
        markSettling(item.id, checked);
        if (checked && typeof navigator.vibrate === 'function') navigator.vibrate(12);
        updateItem(item.id, { checked });
      },
      onPackages: (item, packages) => updateItem(item.id, { packages }),
      onEdit: (item, focus) => setEdit({ item, focus }),
      onReplace: (item) => setReplaceTarget(item),
      onRemoveProduct: (item) => {
        updateItem(item.id, { productId: null });
        toast.success(`Produit retiré de « ${item.label} ».`);
      },
      onAdoptPromo: (item) => {
        const alt = item.promoAlternative;
        if (!alt) return;
        adoptPromo(
          { item },
          {
            onSuccess: () =>
              toast.success(`Bon plan pris : ${displayLabel(alt.product.label)}`, {
                description: `${formatEuros(alt.savingCents)} d’économie sur « ${displayLabel(item.label)} ».`,
              }),
            onError: (err) => toast.error(errorMessage(err)),
          },
        );
      },
      onDelete: async (item) => {
        const ok = await confirm({
          title: `Retirer « ${item.label} » ?`,
          description: item.source === 'menu' ? 'Il reviendra si vous régénérez la liste depuis la semaine.' : 'L’article est supprimé de la liste.',
          confirmLabel: 'Retirer',
        });
        if (!ok) return;
        setEdit(null);
        deleteItem(item.id);
      },
    }),
    [adoptPromo, confirm, deleteItem, markSettling, updateItem],
  );

  const addLabel = (label: string) => {
    add.mutate({ listId: list.id, body: { label } });
    toast.success(`« ${label} » ajouté à la liste.`, { duration: 1800 });
  };

  const addProduct = (p: ProductSummary) => {
    add.mutate({ listId: list.id, body: { productId: p.id }, product: p });
    toast.success(`« ${p.label} » ajouté à la liste.`, { duration: 1800 });
  };

  const replaceProduct = (item: ShoppingItemDto, p: ProductSummary) => {
    updateItem(item.id, { productId: p.id }, p);
    setEdit(null);
    toast.success(item.source === 'menu' && item.ingredientKey ? `Produit remplacé. Kourses s’en souviendra pour « ${item.label} ».` : 'Produit remplacé.');
  };

  // --- Génération -----------------------------------------------------------------
  const menuItemCount = list.items.filter((i) => i.source === 'menu').length;
  const runGenerate = async (vars: GenerateListVars = {}, opts: { skipConfirm?: boolean } = {}) => {
    const start = vars.start ?? monday;
    if (!opts.skipConfirm && menuItemCount > 0) {
      const ok = await confirm({
        title: 'Régénérer depuis la semaine ?',
        description: `Semaine du ${formatWeekRange(mondayOf(start))} : les articles du menu sont recalculés. Vos ajouts, les articles récurrents et ce qui est déjà coché sont conservés.`,
        confirmLabel: 'Régénérer',
        tone: 'primary',
        emoji: '✨',
      });
      if (!ok) return;
    }
    generate.mutate(
      { ...vars, start },
      {
        onSuccess: (res) => {
          const g = res.lastGeneration;
          if (g && g.mealCount === 0) {
            toast.info(`Aucun repas à venir — semaine du ${formatWeekRange(g.weekStart)}`, {
              description: 'Planifiez les menus, puis générez la liste.',
              action: { label: 'Voir la semaine', onClick: () => navigate(`/semaine/${g.weekStart}`) },
            });
          } else if (g) {
            toast.success(`${g.menuItemCount}${NBSP}${plural(g.menuItemCount, 'article', 'articles')} pour ${g.mealCount}${NBSP}repas · ${formatEuros(res.estimatedCents)} estimés`);
          }
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };
  const includeStaples = () => void runGenerate({ start: list.lastGeneration?.weekStart, includeStaples: true }, { skipConfirm: true });

  // --- Fin des courses -------------------------------------------------------------
  const openFinish = () => {
    if (!online) {
      toast.error('Pas de réseau : vous pourrez terminer les courses dès que la connexion revient. Vos coches sont gardées.');
      return;
    }
    setCompleteOpen(true);
  };
  const finish = (choice: CompleteChoice) => {
    complete.mutate(
      { listId: list.id, ...choice },
      {
        onSuccess: (done) => {
          setCompleteOpen(false);
          setCelebration(done);
        },
        onError: (err) => toast.error(err instanceof ApiError && err.status === 409 ? 'Cette liste est déjà terminée.' : errorMessage(err)),
      },
    );
  };

  const uncheckAll = async () => {
    const checked = list.items.filter((i) => i.checked);
    if (!checked.length) return;
    const ok = await confirm({
      title: 'Tout décocher ?',
      description: `${checked.length}${NBSP}${plural(checked.length, 'article revient', 'articles reviennent')} dans la liste.`,
      confirmLabel: 'Tout décocher',
      tone: 'primary',
    });
    if (ok) for (const it of checked) updateItem(it.id, { checked: false });
  };

  // --- Vue ---------------------------------------------------------------------------
  const items = list.items;
  const rayons = reference.data?.rayons;
  const counts = useMemo(() => ({ all: items.length, food: items.filter((i) => i.isFood).length, nonfood: items.filter((i) => !i.isFood).length }), [items]);
  const effectiveFilter: FoodFilter = counts[filter] > 0 ? filter : 'all';
  const dealsMode = !storeMode && dealIds !== null && items.some((i) => dealIds.has(i.id));
  const groups = useMemo(
    () =>
      groupByRayon(items, rayons, (i) =>
        dealsMode && dealIds ? dealIds.has(i.id) && (!i.checked || settling.has(i.id)) : matchesFilter(i, effectiveFilter) && (!i.checked || settling.has(i.id)),
      ).filter((g) => g.items.length > 0),
    [items, rayons, effectiveFilter, settling, dealsMode, dealIds],
  );
  const openDeals = useMemo(() => items.filter(hasDeal), [items]);
  const openDealsCents = openDeals.reduce((s, i) => s + (i.promoAlternative?.savingCents ?? 0), 0);
  const basket = useMemo(
    () => items.filter((i) => i.checked && !settling.has(i.id) && matchesFilter(i, effectiveFilter)).sort((a, b) => (b.checkedAt ?? '').localeCompare(a.checkedAt ?? '')),
    [items, settling, effectiveFilter],
  );
  const basketCents = basket.reduce((s, i) => s + (i.estimatedCents ?? 0), 0);
  const remaining = items.filter((i) => !i.checked && matchesFilter(i, effectiveFilter)).length;
  const empty = items.length === 0;

  const menu: DropdownItem[] = [
    { label: 'Générer la semaine prochaine', icon: <CalendarPlus />, onSelect: () => void runGenerate({ start: addDays(monday, 7) }) },
    { label: 'Exporter et partager', icon: <Share2 />, onSelect: () => setExportOpen(true), disabled: empty },
    { label: 'Articles récurrents', icon: <Repeat />, onSelect: () => setRecurringOpen(true) },
    { label: 'Historique des listes', icon: <History />, onSelect: () => setHistoryOpen(true) },
    'separator',
    { label: 'Tout décocher', icon: <RotateCcw />, onSelect: () => void uncheckAll(), disabled: list.checkedCount === 0 },
  ];

  const quickAdd = (
    <QuickAddBar
      ref={inputRef}
      className={empty ? 'mb-6' : 'mb-5'}
      storeMode={storeMode}
      onAddLabel={addLabel}
      onOpenCatalog={(q) => setCatalog({ open: true, query: q })}
      onMissing={() => setMissingOpen(true)}
    />
  );

  return (
    <div>
      <PageHeader
        title="Courses"
        emoji="🛒"
        subtitle={
          <span className="inline-flex items-center gap-2">
            <span>{list.title}</span>
            {refreshing && online && <span className="size-1.5 animate-pulse rounded-full bg-basil" aria-hidden="true" />}
          </span>
        }
        actions={
          <>
            <Button
              variant={storeMode ? 'primary' : 'outline'}
              tone="basil"
              leftIcon={<Store />}
              aria-pressed={storeMode}
              onClick={() => {
                setStoreMode(!storeMode);
                setDealIds(null);
              }}
            >
              Mode magasin
            </Button>
            <DropdownMenu label="Plus d’options pour la liste" items={menu} trigger={<IconButton aria-label="Plus d’options pour la liste" icon={<MoreHorizontal />} variant="outline" />} />
          </>
        }
      />

      {storeMode && <StoreModeBanner wakeLock={wakeLock} onExit={() => setStoreMode(false)} />}
      <SyncNotice sync={sync} online={online} className="mb-4" />

      {empty ? (
        <>
          {quickAdd}
          <ShoppingEmpty onGenerate={() => void runGenerate()} generating={generate.isPending} onAdd={() => inputRef.current?.focus()} />
          {list.lastGeneration && <GenerationNotice info={list.lastGeneration} className="mt-5" busy={generate.isPending} onIncludeStaples={includeStaples} />}
        </>
      ) : (
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-8">
          <div className="min-w-0">
            {storeMode ? (
              <div className="lg:hidden">
                <StoreProgress list={list} />
              </div>
            ) : (
              <>
                <ShoppingSummary list={list} onGenerate={() => void runGenerate()} generating={generate.isPending} onShowDeals={showDeals} className="mb-5 lg:hidden" />
                {list.lastGeneration && <GenerationNotice info={list.lastGeneration} className="mb-5 lg:hidden" busy={generate.isPending} onIncludeStaples={includeStaples} />}
              </>
            )}

            {quickAdd}

            <div ref={dealsRef} className="scroll-mt-4" />
            {dealsMode && (
              <DealsBanner
                count={openDeals.length}
                savingCents={openDealsCents}
                onExit={() => setDealIds(null)}
              />
            )}

            {!dealsMode && counts.food > 0 && counts.nonfood > 0 && (
              <SegmentedControl<FoodFilter>
                aria-label="Filtrer les articles"
                fullWidth
                className="mb-5 sm:max-w-xl"
                value={effectiveFilter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: <FilterLabel text="Tout" count={counts.all} /> },
                  { value: 'food', label: <FilterLabel text="Alimentaire" short="Alim." count={counts.food} /> },
                  { value: 'nonfood', label: <FilterLabel text="Non alimentaire" short="Maison" count={counts.nonfood} /> },
                ]}
              />
            )}

            {!dealsMode && remaining === 0 && <AllTaken filtered={effectiveFilter !== 'all' && list.checkedCount < list.itemCount} onFinish={openFinish} onShowAll={() => setFilter('all')} />}

            <div className="flex flex-col gap-6">
              {groups.map((g) => (
                <RayonSection key={g.rayon} group={g} storeMode={storeMode} settling={settling} unsynced={sync.itemIds} highlighted={dealsMode ? dealIds ?? undefined : undefined} actions={actions} />
              ))}
            </div>

            {dealsMode && (
              <div className="mt-6 flex justify-center">
                <Button variant="outline" onClick={() => setDealIds(null)}>
                  Voir toute la liste
                </Button>
              </div>
            )}

            {!dealsMode && <BasketSection items={basket} totalCents={basketCents} storeMode={storeMode} unsynced={sync.itemIds} actions={actions} open={basketOpen} onOpenChange={setBasketOpen} />}
          </div>

          <aside className="hidden lg:sticky lg:top-6 lg:block" aria-label="Résumé de la liste">
            {storeMode ? (
              <>
                <StoreProgress list={list} />
                <Button tone="basil" fullWidth size="lg" leftIcon={<PartyPopper />} onClick={openFinish}>
                  J’ai fini mes courses
                </Button>
              </>
            ) : (
              <>
                <ShoppingSummary list={list} onGenerate={() => void runGenerate()} generating={generate.isPending} onFinish={openFinish} onShowDeals={showDeals} />
                {list.lastGeneration && <GenerationNotice info={list.lastGeneration} className="mt-4" busy={generate.isPending} onIncludeStaples={includeStaples} />}
              </>
            )}
          </aside>
        </div>
      )}

      {!empty && <BottomBar list={list} storeMode={storeMode} onFinish={openFinish} />}

      <ItemEditDialog
        open={!!edit}
        item={edit ? (items.find((i) => i.id === edit.item.id) ?? edit.item) : null}
        focus={edit?.focus}
        onClose={() => setEdit(null)}
        onSave={(item, patch) => updateItem(item.id, patch)}
        onReplace={(item) => setReplaceTarget(item)}
        onRemoveProduct={actions.onRemoveProduct}
        onDelete={actions.onDelete}
      />
      <ProductPicker
        open={!!replaceTarget}
        onClose={() => setReplaceTarget(null)}
        initialQuery={replaceTarget?.label}
        food={replaceTarget?.isFood ? true : undefined}
        title={replaceTarget ? `Produit pour « ${replaceTarget.label} »` : 'Choisir un produit'}
        onPick={(p) => {
          if (replaceTarget) replaceProduct(replaceTarget, p);
        }}
      />
      <ProductPicker open={catalog.open} onClose={() => setCatalog({ open: false, query: '' })} initialQuery={catalog.query} title="Ajouter depuis le catalogue" onPick={addProduct} />
      <MissingDialog
        open={missingOpen}
        onClose={() => setMissingOpen(false)}
        onOfflineAdd={(label, product) => add.mutate({ listId: list.id, body: product ? { productId: product.id, source: 'missing' } : { label, source: 'missing' }, product })}
      />
      <CompleteDialog open={completeOpen} list={list} loading={complete.isPending} onClose={() => setCompleteOpen(false)} onConfirm={finish} />
      <CelebrationDialog list={celebration} onClose={() => setCelebration(null)} />
      <RecurringDialog open={recurringOpen} onClose={() => setRecurringOpen(false)} />
      <HistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} list={list} />
    </div>
  );
}

/** Bandeau du filtre « bons plans » : nombre de lignes, économie possible, retour à la liste. */
function DealsBanner({ count, savingCents, onExit }: { count: number; savingCents: number; onExit: () => void }) {
  return (
    <div role="status" className="mb-5 flex items-center gap-3 rounded-3xl border border-tomato/25 bg-tomato-soft/70 px-4 py-3">
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-tomato-strong text-white shadow-soft" aria-hidden="true">
        <Tags className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-ink">Bons plans de la semaine</p>
        <p className="tabular text-[13px] text-ink-soft">
          {count > 0
            ? `${count}${NBSP}${plural(count, 'article', 'articles')} moins ${plural(count, 'cher', 'chers')} en promo · ${formatEuros(savingCents)} d’économies possibles`
            : 'Tous les bons plans sont pris. Bien joué !'}
        </p>
      </div>
      <IconButton aria-label="Revenir à toute la liste" icon={<X />} variant="ghost" onClick={onExit} />
    </div>
  );
}

function FilterLabel({ text, short, count }: { text: string; short?: string; count: number }) {
  return (
    <>
      {short ? (
        <>
          <span className="sm:hidden">{short}</span>
          <span className="hidden sm:inline">{text}</span>
        </>
      ) : (
        text
      )}
      <span className="tabular ml-1.5 rounded-full bg-ink/8 px-1.5 text-[12px] leading-5 text-ink-soft dark:bg-white/10">{count}</span>
    </>
  );
}

function StoreModeBanner({ wakeLock, onExit }: { wakeLock: WakeLockState; onExit: () => void }) {
  return (
    <div role="status" className="mb-4 flex items-center gap-3 rounded-3xl bg-basil-strong px-4 py-3 text-white shadow-card">
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-white/15" aria-hidden="true">
        <Store className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Mode magasin</p>
        <p className="flex items-center gap-1 text-[13px] text-white/90">
          {wakeLock.active ? (
            <>
              <Sun className="size-3.5 shrink-0" aria-hidden="true" />
              Écran maintenu allumé · prix masqués
            </>
          ) : wakeLock.supported ? (
            'Texte agrandi, prix masqués'
          ) : (
            'Texte agrandi, prix masqués (mise en veille : réglage du téléphone)'
          )}
        </p>
      </div>
      <IconButton aria-label="Quitter le mode magasin" icon={<X />} variant="ghost" className="text-white hover:bg-white/15 hover:text-white" onClick={onExit} />
    </div>
  );
}

function AllTaken({ filtered, onFinish, onShowAll }: { filtered: boolean; onFinish: () => void; onShowAll: () => void }) {
  return (
    <div className="mb-6 flex flex-col items-center gap-3 rounded-[28px] border border-basil/25 bg-basil-soft px-5 py-6 text-center">
      <span className="animate-pop-in text-5xl leading-none" aria-hidden="true">
        {filtered ? '✅' : '🎉'}
      </span>
      <p className="font-display text-xl font-semibold text-ink">{filtered ? 'Tout est pris dans cette catégorie' : 'Tout est dans le caddie !'}</p>
      {filtered ? (
        <Button variant="outline" onClick={onShowAll}>
          Voir le reste de la liste
        </Button>
      ) : (
        <Button tone="basil" leftIcon={<PartyPopper />} onClick={onFinish}>
          J’ai fini mes courses
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Liste passée (lecture)
// ---------------------------------------------------------------------------

function ArchivedList({ listId }: { listId: string }) {
  const query = useList(listId);
  const reference = useReference();
  const [exportOpen, setExportOpen] = useState(false);
  const list = query.data;

  if (!list) {
    const notFound = query.isError && query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400);
    return (
      <>
        <PageHeader title="Liste de courses" emoji="🧾" back="/courses" backLabel="Retour à la liste en cours" />
        {query.isError ? (
          <Card variant="soft">
            <EmptyState
              size="sm"
              emoji={notFound ? '🔎' : '📡'}
              title={notFound ? 'Liste introuvable' : 'Liste injoignable'}
              description={notFound ? 'Elle a peut-être été supprimée, ou appartient à un autre foyer.' : errorMessage(query.error)}
              action={
                notFound ? (
                  <LinkButton to="/courses" variant="outline">
                    Liste en cours
                  </LinkButton>
                ) : (
                  <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void query.refetch()}>
                    Réessayer
                  </Button>
                )
              }
            />
          </Card>
        ) : (
          <ShoppingSkeleton />
        )}
      </>
    );
  }
  if (list.status === 'active') return <Navigate to="/courses" replace />;

  const groups = groupByRayon(list.items, reference.data?.rayons, () => true);
  const inCart = list.checkedEstimatedCents ?? 0;
  const diff = list.actualCents != null ? list.actualCents - inCart : null;

  return (
    <>
      <PageHeader
        eyebrow="Historique"
        title={list.title}
        back="/courses"
        backLabel="Retour à la liste en cours"
        subtitle={list.completedAt ? `Terminée le ${formatDateFr(list.completedAt)}` : `Créée le ${formatDateFr(list.createdAt)}`}
        actions={
          list.items.length > 0 && (
            <Button variant="outline" leftIcon={<Share2 />} onClick={() => setExportOpen(true)}>
              Exporter
            </Button>
          )
        }
      />
      <div className={cn('mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4')}>
        <StatTile icon="🧾" tone="saffron" label="Ticket" value={list.actualCents != null ? formatEuros(list.actualCents) : '—'} hint={list.actualCents != null ? undefined : 'Non renseigné'} />
        <StatTile
          icon="🛒"
          tone="basil"
          label="Estimé (pris)"
          value={formatEuros(inCart)}
          trend={diff !== null && inCart > 0 ? { label: formatEuros(diff, { signed: true }), direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat', positive: diff <= 0 } : undefined}
        />
        <StatTile icon="✅" tone="blueberry" label="Articles pris" value={`${list.checkedCount}${NBSP}/${NBSP}${list.itemCount}`} />
        <StatTile icon="💶" tone="aubergine" label="Budget" value={list.budgetCents != null ? formatEuros(list.budgetCents, { auto: true }) : '—'} hint={`Liste complète : ${formatEuros(list.estimatedCents)}`} />
      </div>
      {list.items.length === 0 ? (
        <Card variant="soft">
          <EmptyState size="sm" emoji="🧺" title="Liste vide" description="Aucun article n’avait été ajouté à cette liste." />
        </Card>
      ) : (
        <div className="flex flex-col gap-6 lg:max-w-3xl">
          {groups.map((g) => (
            <RayonSection key={g.rayon} group={g} storeMode={false} readOnly />
          ))}
        </div>
      )}
      {list.items.length > 0 && <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} list={list} />}
    </>
  );
}
