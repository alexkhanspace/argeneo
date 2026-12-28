import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, ChevronDown, FileSpreadsheet, Leaf, Lock, RefreshCw, UploadCloud, X } from 'lucide-react';
import type { CatalogImportDto, PriceSource } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useMe } from '@/api/queries/auth';
import { useCatalogImport, useCatalogImports, useCatalogStats, useFreshPack, useImportCatalog } from '@/api/queries/catalog';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, IconButton, ProgressBar, SegmentedControl, Skeleton, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatPercent, formatTimeFr, NBSP, plural } from '@/lib/format';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { formatBytes, formatCount, SOURCE_EMOJI, SOURCE_LABEL } from '@/features/catalog/format';
import { checkImportFile, countCsvRows, estimateFor, guessSource, importDuration, importProgress, isXlsx, rememberEstimate } from '@/features/catalog/importUtils';

/** « le 28 déc. à 11 h 40 ». */
function formatWhen(iso: string): string {
  return `le ${formatDateFr(iso, 'short')} à ${formatTimeFr(iso)}`;
}

/**
 * Carte d'import des CSV Leclerc + état du catalogue (utilisée dans Réglages et sur la page Catalogue) :
 * état par source, import par glisser-déposer avec suivi en direct, historique, pack de produits frais.
 */
export function CatalogImportCard({ className }: { className?: string } = {}) {
  return (
    <Card className={cn('flex flex-col gap-6', className)}>
      <CardHeader className="mb-0">
        <CardTitle icon="🏪">Catalogue Leclerc</CardTitle>
        <CardDescription>Prix du drive et du magasin de Belfort, importés depuis les exports CSV. Réimportez un fichier récent pour mettre les prix à jour.</CardDescription>
      </CardHeader>
      <CatalogState />
      <ImportPanel />
      <ImportHistory />
      <FreshPackBlock />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// État du catalogue
// ---------------------------------------------------------------------------

function CatalogState() {
  const stats = useCatalogStats();
  if (stats.isPending) {
    return (
      <div className="grid gap-3 sm:grid-cols-2" aria-hidden="true">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );
  }
  if (stats.isError) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger-ink">
        <span>{errorMessage(stats.error)}</span>
        <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} onClick={() => void stats.refetch()}>
          Réessayer
        </Button>
      </div>
    );
  }
  const s = stats.data;
  const catalogProducts = s.totalProducts - (s.customProducts ?? 0);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {s.bySource.map((src) => (
          <div key={src.source} className="flex items-start gap-3 rounded-2xl border border-line/70 bg-surface-2 p-4">
            <span className={cn('inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-xl', src.source === 'drive' ? 'bg-tomato-soft' : 'bg-blueberry-soft')} aria-hidden="true">
              {src.source === 'drive' ? '🚗' : '🏬'}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-ink">{SOURCE_LABEL[src.source]}</div>
              {src.offers > 0 ? (
                <>
                  <div className="tabular mt-0.5 font-display text-xl leading-tight font-semibold text-ink">
                    {formatCount(src.available)}
                    <span className="ml-1 font-sans text-[13px] font-semibold text-ink-soft">{plural(src.available, 'produit disponible', 'produits disponibles')}</span>
                  </div>
                  <div className="mt-0.5 text-[13px] text-ink-soft">{src.lastImportAt ? `Mis à jour ${formatWhen(src.lastImportAt)}` : 'Import en cours…'}</div>
                </>
              ) : (
                <div className="mt-0.5 text-[13px] text-ink-soft">Jamais importé</div>
              )}
            </div>
          </div>
        ))}
      </div>
      {catalogProducts > 0 && (
        <p className="text-[13px] text-ink-soft">
          {formatCount(s.availableProducts)} produits disponibles sur {formatCount(s.totalProducts)} au total · contenance connue pour {formatPercent(s.withPackSize / Math.max(1, s.totalProducts))}
          {s.customProducts ? ` · ${formatCount(s.customProducts)} ${plural(s.customProducts, 'produit perso', 'produits perso')}` : ''}.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/**
 * Imports lancés depuis cet onglet : conservé hors du composant, car la carte peut être
 * remontée (la page Catalogue change de disposition quand le catalogue cesse d'être vide).
 */
const importSession = {
  started: new Set<string>(),
  notified: new Set<string>(),
  dismissed: new Set<string>(),
  lastStarted: null as string | null,
};

function ImportPanel() {
  const me = useMe();
  // Catalogue Leclerc global (partagé par tous les foyers) : import réservé à l'administrateur.
  const isAdmin = me.data?.user.isAdmin === true;
  const imports = useCatalogImports();
  const upload = useImportCatalog();
  const inputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<PriceSource | 'auto'>('auto');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [rows, setRows] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [followId, setFollowId] = useState<string | null>(importSession.lastStarted);
  const [, setDismissTick] = useState(0);

  // Un import lancé ailleurs (autre onglet, autre membre) est suivi aussi.
  const runningElsewhere = imports.data?.find((i) => i.status === 'running');
  useEffect(() => {
    if (runningElsewhere && runningElsewhere.id !== followId) setFollowId(runningElsewhere.id);
  }, [runningElsewhere, followId]);

  const followed = useCatalogImport(followId);
  const current = followed.data ?? null;
  const running = current?.status === 'running';
  const busy = upload.isPending || running;

  // Fin d'un import lancé depuis cet onglet : notification (une seule fois).
  useEffect(() => {
    if (!current || current.status === 'running' || !importSession.started.has(current.id) || importSession.notified.has(current.id)) return;
    importSession.notified.add(current.id);
    if (current.status === 'done')
      toast.success(`Catalogue ${SOURCE_LABEL[current.source].toLowerCase()} mis à jour : ${formatCount(current.rowsImported - (current.unavailableRows ?? 0))} produits disponibles.`);
    else toast.error(current.error ?? 'L’import a échoué.');
  }, [current]);

  // Comptage des lignes du fichier choisi (estimation de l'avancement).
  useEffect(() => {
    setRows(null);
    if (!file || isXlsx(file)) return;
    const ctrl = new AbortController();
    countCsvRows(file, ctrl.signal)
      .then((n) => {
        if (!ctrl.signal.aborted) setRows(n);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [file]);

  const choose = (f: File | undefined | null) => {
    if (!f) return;
    const err = checkImportFile(f);
    setFileError(err);
    setFile(err ? null : f);
    if (!err) {
      if (isXlsx(f)) setSource('auto');
      else {
        const guess = guessSource(f.name);
        if (guess) setSource(guess);
      }
    }
  };

  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    if (!isAdmin || busy) return;
    choose(e.dataTransfer.files?.[0]);
  };

  const start = () => {
    if (!file || busy) return;
    upload.mutate(
      { file, source },
      {
        onSuccess: (created) => {
          importSession.started.add(created.id);
          importSession.lastStarted = created.id;
          if (rows) rememberEstimate(created.id, rows);
          setFollowId(created.id);
          setFile(null);
          if (inputRef.current) inputRef.current.value = '';
        },
        onError: (err) => {
          toast.error(errorMessage(err));
          if (err instanceof ApiError && err.status === 409) void imports.refetch();
        },
      },
    );
  };

  const showResult = current && current.status !== 'running' && !importSession.dismissed.has(current.id) && importSession.started.has(current.id);
  const dismiss = (id: string) => {
    importSession.dismissed.add(id);
    setDismissTick((n) => n + 1);
  };

  return (
    <section aria-labelledby="catalog-import-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 id="catalog-import-title" className="text-[15px] font-semibold text-ink">
          Importer un export Leclerc
        </h4>
        {isAdmin && (
          <SegmentedControl<PriceSource | 'auto'>
            aria-label="Source du fichier"
            size="sm"
            value={source}
            onChange={setSource}
            options={[
              { value: 'auto', label: 'Complet', icon: <span aria-hidden="true">🧾</span>, disabled: busy },
              { value: 'drive', label: 'Drive', icon: <span aria-hidden="true">🚗</span>, disabled: busy },
              { value: 'magasin', label: 'Magasin', icon: <span aria-hidden="true">🏬</span>, disabled: busy },
            ]}
          />
        )}
      </div>

      {!isAdmin && me.data && (
        <p className="flex items-start gap-2 rounded-2xl bg-surface-2 px-4 py-3 text-sm text-ink-soft">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Le catalogue Leclerc est géré par l’administrateur de Kourses. Vous pouvez ajouter vos propres produits et le pack de produits frais.
        </p>
      )}

      {isAdmin && (
        <>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              'relative flex cursor-pointer flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed px-4 py-7 text-center transition-[border-color,background-color] duration-150',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
              dragging ? 'border-tomato bg-tomato-soft/60' : file ? 'border-basil/50 bg-basil-soft/50' : 'border-line-strong bg-surface-2/60 hover:border-ink-faint/60 hover:bg-surface-2',
              busy && 'pointer-events-none opacity-60',
            )}
          >
            <input ref={inputRef} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" disabled={busy} onChange={(e) => choose(e.target.files?.[0])} aria-describedby="catalog-import-hint" />
            {file ? (
              <>
                <FileSpreadsheet className="size-9 text-basil-ink" aria-hidden="true" />
                <span className="max-w-full truncate text-[15px] font-semibold text-ink">{file.name}</span>
                <span id="catalog-import-hint" className="tabular text-[13px] text-ink-soft">
                  {formatBytes(file.size)}
                  {isXlsx(file) ? ' · classeur Excel' : rows !== null ? ` · ${formatCount(rows)} lignes` : ' · comptage des lignes…'} · cliquez pour changer de fichier
                </span>
              </>
            ) : (
              <>
                <UploadCloud className={cn('size-9 transition-colors', dragging ? 'text-tomato-ink' : 'text-ink-faint')} aria-hidden="true" />
                <span className="text-[15px] font-semibold text-ink">{dragging ? 'Déposez le fichier ici' : 'Glissez l’export ici ou cliquez pour le choisir'}</span>
                <span id="catalog-import-hint" className="text-[13px] text-ink-soft">
                  {source === 'auto'
                    ? `Export complet « belfort_articles.xlsx » (drive + magasin, avec les promos), 80${NBSP}Mo au maximum`
                    : `Export « ${source === 'drive' ? 'belfort_drive_d01.csv' : 'belfort_magasin_h01.csv'} », 80${NBSP}Mo au maximum`}
                </span>
              </>
            )}
          </label>
          {fileError && (
            <p role="alert" className="flex items-center gap-1.5 text-[13px] font-medium text-danger-ink">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              {fileError}
            </p>
          )}
          {file && !busy && (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="ghost"
                onClick={() => {
                  setFile(null);
                  if (inputRef.current) inputRef.current.value = '';
                }}
              >
                Annuler
              </Button>
              <Button leftIcon={<UploadCloud />} onClick={start}>
                {source === 'auto' ? 'Importer le catalogue (drive + magasin)' : `Importer dans le catalogue ${source}`}
              </Button>
            </div>
          )}
        </>
      )}

      <MotionConfig reducedMotion="user">
        <AnimatePresence initial={false}>
          {upload.isPending && (
            <motion.div key="upload" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              <ProgressPanel title="Envoi du fichier…" detail={upload.variables ? `${upload.variables.file.name} (${formatBytes(upload.variables.file.size)})` : undefined} progress={null} />
            </motion.div>
          )}
          {!upload.isPending && current && running && (
            <motion.div key="running" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              <RunningImport imp={current} />
            </motion.div>
          )}
          {showResult && current && (
            <motion.div key={`result-${current.id}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              <ImportResult imp={current} onDismiss={() => dismiss(current.id)} />
            </motion.div>
          )}
        </AnimatePresence>
      </MotionConfig>
    </section>
  );
}

function IndeterminateBar() {
  const reduced = usePrefersReducedMotion();
  return (
    <div role="progressbar" aria-label="Traitement en cours" className="relative h-2.5 w-full overflow-hidden rounded-full bg-surface-3">
      {reduced ? (
        <div className="h-full w-full rounded-full bg-tomato/50" />
      ) : (
        <motion.div
          className="absolute inset-y-0 w-1/3 rounded-full bg-tomato"
          initial={{ left: '-33%' }}
          animate={{ left: '100%' }}
          transition={{ duration: 1.3, ease: 'easeInOut', repeat: Infinity }}
        />
      )}
    </div>
  );
}

function ProgressPanel({ title, detail, progress, children }: { title: string; detail?: string; progress: number | null; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line/70 bg-surface-2 p-4" aria-live="polite">
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Spinner size="sm" label="" className="text-tomato-ink" />
          <span className="truncate text-sm font-semibold text-ink">{title}</span>
        </div>
        {progress !== null && <span className="tabular text-sm font-semibold text-ink-soft">{formatPercent(progress)}</span>}
      </div>
      {progress === null ? <IndeterminateBar /> : <ProgressBar value={progress} tone="tomato" aria-label={title} />}
      {detail && <p className="mt-2 truncate text-[13px] text-ink-soft">{detail}</p>}
      {children}
    </div>
  );
}

function RunningImport({ imp }: { imp: CatalogImportDto }) {
  const estimate = estimateFor(imp.id);
  const progress = importProgress(imp, estimate);
  const read = estimate ? `${formatCount(imp.rowsTotal)} / ${formatCount(estimate)}` : formatCount(imp.rowsTotal);
  return (
    <ProgressPanel title={`Import ${SOURCE_LABEL[imp.source].toLowerCase()} en cours…`} detail={imp.filename ?? undefined} progress={progress}>
      <dl className="tabular mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[13px] sm:grid-cols-4">
        <Counter label="Lignes lues" value={read} wide />
        <Counter label="Nouveaux produits" value={formatCount(imp.newProducts ?? 0)} />
        <Counter label="Prix modifiés" value={formatCount(imp.priceChanges)} />
      </dl>
      <p className="mt-3 text-[13px] text-ink-soft">Vous pouvez quitter cette page : l’import continue sur le serveur.</p>
    </ProgressPanel>
  );
}

function Counter({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={cn('min-w-0', wide && 'col-span-2')}>
      <dt className="text-ink-soft">{label}</dt>
      <dd className="truncate font-semibold text-ink">{value}</dd>
    </div>
  );
}

function ImportResult({ imp, onDismiss }: { imp: CatalogImportDto; onDismiss: () => void }) {
  const ok = imp.status === 'done';
  const available = imp.rowsImported - (imp.unavailableRows ?? 0);
  const duration = importDuration(imp);
  return (
    <div className={cn('relative rounded-2xl border p-4', ok ? 'border-basil/25 bg-basil-soft' : 'border-danger/25 bg-danger-soft')} role="status">
      <div className="absolute top-2 right-2">
        <IconButton aria-label="Masquer le résultat" icon={<X />} size="sm" onClick={onDismiss} />
      </div>
      <div className="flex items-start gap-2.5 pr-8">
        {ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-basil-ink" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 size-5 shrink-0 text-danger-ink" aria-hidden="true" />}
        <div className="min-w-0">
          <p className={cn('font-semibold', ok ? 'text-basil-ink' : 'text-danger-ink')}>
            {ok ? `Import ${SOURCE_LABEL[imp.source].toLowerCase()} terminé${duration ? ` en ${duration}` : ''}` : 'L’import a échoué'}
          </p>
          {!ok && imp.error && <p className="mt-0.5 text-sm text-danger-ink">{imp.error}</p>}
        </div>
      </div>
      {ok && (
        <dl className="tabular mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-3">
          <Counter label="Produits disponibles" value={formatCount(available)} />
          <Counter label="Nouveaux produits" value={formatCount(imp.newProducts ?? 0)} />
          <Counter label="Prix modifiés" value={formatCount(imp.priceChanges)} />
          <Counter label="Non disponibles (masqués)" value={formatCount(imp.unavailableRows ?? 0)} />
          <Counter label="Lignes ignorées" value={formatCount(imp.rowsSkipped)} />
          <Counter label="Retirés de l’export" value={formatCount(imp.retiredOffers ?? 0)} />
        </dl>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Historique
// ---------------------------------------------------------------------------

const HISTORY_PREVIEW = 3;

function ImportHistory() {
  const imports = useCatalogImports();
  const [expanded, setExpanded] = useState(false);
  const list = useMemo(() => imports.data ?? [], [imports.data]);
  if (imports.isPending) return <Skeleton className="h-16" />;
  if (imports.isError || !list.length) return null;
  const shown = expanded ? list : list.slice(0, HISTORY_PREVIEW);
  return (
    <section aria-labelledby="catalog-history-title">
      <h4 id="catalog-history-title" className="mb-2 text-[15px] font-semibold text-ink">
        Derniers imports
      </h4>
      <ul className="divide-y divide-line/70 rounded-2xl border border-line/70">
        {shown.map((imp) => (
          <li key={imp.id} className="flex items-start gap-3 px-4 py-3">
            <span className="mt-0.5 text-lg leading-none" aria-hidden="true">
              {SOURCE_EMOJI[imp.source]}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="truncate text-sm font-semibold text-ink">{imp.filename ?? `Export ${SOURCE_LABEL[imp.source].toLowerCase()}`}</span>
                <StatusBadge status={imp.status} />
              </div>
              <p className="tabular mt-0.5 text-[13px] text-ink-soft">
                {SOURCE_LABEL[imp.source]} · {formatWhen(imp.startedAt)}
                {imp.status === 'done' && ` · ${formatCount(imp.rowsImported)} lignes · ${formatCount(imp.priceChanges)} ${plural(imp.priceChanges, 'prix modifié', 'prix modifiés')}`}
                {imp.status === 'running' && ` · ${formatCount(imp.rowsTotal)} lignes lues`}
              </p>
              {imp.status === 'failed' && imp.error && <p className="mt-0.5 text-[13px] text-danger-ink">{imp.error}</p>}
            </div>
          </li>
        ))}
      </ul>
      {list.length > HISTORY_PREVIEW && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-1"
          rightIcon={<ChevronDown className={cn('transition-transform', expanded && 'rotate-180')} />}
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          {expanded ? 'Réduire' : `Voir les ${list.length} imports`}
        </Button>
      )}
    </section>
  );
}

function StatusBadge({ status }: { status: CatalogImportDto['status'] }) {
  if (status === 'running')
    return (
      <Badge tone="saffron" icon={<Spinner size="xs" label="" />}>
        En cours
      </Badge>
    );
  if (status === 'done') return <Badge tone="basil">Terminé</Badge>;
  return <Badge tone="danger">Échec</Badge>;
}

// ---------------------------------------------------------------------------
// Pack de produits frais
// ---------------------------------------------------------------------------

function FreshPackBlock() {
  const fresh = useFreshPack();
  const run = () =>
    fresh.mutate(undefined, {
      onSuccess: (r) => {
        if (r.created === 0) toast.success('Les produits frais courants sont déjà dans votre catalogue.');
        else toast.success(`${formatCount(r.created)} ${plural(r.created, 'produit frais ajouté', 'produits frais ajoutés')} à vos produits perso.`);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-basil/20 bg-basil-soft p-4 sm:flex-row sm:items-center">
      <span className="text-3xl leading-none" aria-hidden="true">
        🥬
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-basil-ink">Produits frais courants</p>
        <p className="mt-0.5 text-[13px] text-ink-soft">
          Fruits et légumes en vrac, boucherie et fromage à la coupe ne figurent pas dans l’export Leclerc. Ce pack ajoute une soixantaine de produits frais à des{' '}
          <strong className="font-semibold text-ink">prix indicatifs</strong>, à ajuster ensuite dans le catalogue (« Mes produits »).
        </p>
      </div>
      <Button variant="soft" tone="basil" leftIcon={<Leaf />} loading={fresh.isPending} onClick={run} className="shrink-0">
        Ajouter les produits frais courants
      </Button>
    </div>
  );
}
