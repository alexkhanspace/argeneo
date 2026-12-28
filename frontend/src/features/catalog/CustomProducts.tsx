import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Check, ChevronDown, Leaf, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { ProductSummary } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { flattenPages, useCreateCustomProduct, useDeleteProduct, useFreshPack, useProductSearch, useUpdateProduct } from '@/api/queries/catalog';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { Badge, Button, Card, Dialog, IconButton, Input, Price, Section, Skeleton, useConfirm } from '@/components/ui';
import { cn } from '@/lib/cn';
import { plural } from '@/lib/format';
import { CustomProductForm, type CustomProductInitial } from './CustomProductForm';
import { centsToInput, formatCount, parseEurosInput } from './format';
import { productMetaText } from './ProductBits';

const PREVIEW = 6;

/** Dialogue de création d'un produit perso (catalogue, recherche sans résultat). */
export function CreateCustomProductDialog({ open, onClose, initial, onCreated }: { open: boolean; onClose: () => void; initial?: CustomProductInitial; onCreated?: (p: ProductSummary) => void }) {
  const create = useCreateCustomProduct();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Nouveau produit perso"
      description="Pour ce qui n’est pas dans l’export Leclerc : vrac, coupe, marché… Visible uniquement par votre foyer."
      emoji="🏡"
      size="md"
    >
      <CustomProductForm
        initial={initial}
        submitLabel="Créer le produit"
        loading={create.isPending}
        onCancel={onClose}
        onSubmit={(body) =>
          create.mutate(body, {
            onSuccess: (p) => {
              toast.success(`« ${p.label} » ajouté à vos produits.`);
              onCreated?.(p);
              onClose();
            },
            onError: (err) => toast.error(errorMessage(err)),
          })
        }
      />
    </Dialog>
  );
}

/** Section « Mes produits » : produits personnels du foyer (prix modifiable, suppression). */
export function CustomProductsSection({ id }: { id?: string }) {
  const search = useProductSearch({ custom: true, availableOnly: false, pageSize: 100 });
  const items = useMemo(() => flattenPages(search.data), [search.data]);
  const total = search.data?.pages[0]?.total ?? 0;
  const [expanded, setExpanded] = useState(false);
  const [creating, setCreating] = useState(false);
  const fresh = useFreshPack();
  const estimates = items.filter((p) => p.priceIsEstimate).length;

  const addFresh = () =>
    fresh.mutate(undefined, {
      onSuccess: (r) => {
        if (r.created === 0) toast.success('Les produits frais courants sont déjà dans vos produits.');
        else toast.success(`${formatCount(r.created)} ${plural(r.created, 'produit frais ajouté', 'produits frais ajoutés')}.`);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });

  const shown = expanded ? items : items.slice(0, PREVIEW);

  return (
    <Section
      id={id}
      title="Mes produits"
      icon="🏡"
      description={
        total
          ? `${formatCount(total)} ${plural(total, 'produit perso', 'produits perso')} : vrac, coupe, marché…${estimates ? ` Dont ${formatCount(estimates)} à prix indicatif, à ajuster.` : ''}`
          : 'Les produits absents de l’export Leclerc, créés par votre foyer.'
      }
      action={
        <Button size="sm" variant="outline" leftIcon={<Plus />} onClick={() => setCreating(true)}>
          Ajouter
        </Button>
      }
    >
      {search.isPending ? (
        <Card padding="sm" className="flex flex-col gap-2" aria-hidden="true">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </Card>
      ) : search.isError ? (
        <Card variant="soft" className="flex items-center justify-between gap-3 text-sm text-ink-soft">
          <span>{errorMessage(search.error)}</span>
          <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} onClick={() => void search.refetch()}>
            Réessayer
          </Button>
        </Card>
      ) : items.length === 0 ? (
        <Card variant="tinted" tone="basil" className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <span className="text-4xl leading-none" aria-hidden="true">
            🥬
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-basil-ink">Pas encore de produit perso</p>
            <p className="mt-0.5 text-sm text-ink-soft">
              Ajoutez en un clic une soixantaine de produits frais courants (fruits, légumes, viandes, fromages à la coupe) à des prix indicatifs, ou créez les vôtres.
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            <Button variant="soft" tone="basil" leftIcon={<Leaf />} loading={fresh.isPending} onClick={addFresh}>
              Produits frais courants
            </Button>
            <Button variant="outline" leftIcon={<Plus />} onClick={() => setCreating(true)}>
              Créer un produit
            </Button>
          </div>
        </Card>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <ul className="divide-y divide-line/70">
            {shown.map((p) => (
              <CustomProductRow key={p.id} product={p} />
            ))}
          </ul>
          {items.length > PREVIEW && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line/70 px-3 py-2">
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={expanded}
                onClick={() => setExpanded((v) => !v)}
                rightIcon={<ChevronDown className={cn('transition-transform', expanded && 'rotate-180')} />}
              >
                {expanded ? 'Réduire' : `Voir les ${formatCount(total)} produits`}
              </Button>
              {expanded && search.hasNextPage && (
                <Button variant="outline" size="sm" loading={search.isFetchingNextPage} onClick={() => void search.fetchNextPage()}>
                  Afficher la suite
                </Button>
              )}
            </div>
          )}
        </Card>
      )}
      <CreateCustomProductDialog open={creating} onClose={() => setCreating(false)} />
    </Section>
  );
}

function CustomProductRow({ product }: { product: ProductSummary }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const update = useUpdateProduct();
  const remove = useDeleteProduct();
  const confirm = useConfirm();
  const meta = productMetaText(product);

  const startEdit = () => {
    setValue(centsToInput(product.priceCents));
    setError(null);
    setEditing(true);
    window.setTimeout(() => inputRef.current?.select(), 30);
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseEurosInput(value);
    if (cents !== null && (Number.isNaN(cents) || cents > 10_000_000)) {
      setError('Prix invalide (exemple : 2,49).');
      return;
    }
    if (cents === product.priceCents && !product.priceIsEstimate) {
      setEditing(false);
      return;
    }
    update.mutate(
      { id: product.id, priceCents: cents },
      {
        onSuccess: () => {
          setEditing(false);
          toast.success(`Prix de « ${product.label} » mis à jour.`);
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  };

  const del = async () => {
    const ok = await confirm({
      title: `Supprimer « ${product.label} » ?`,
      description: 'Le produit disparaît de vos produits perso. Les recettes et listes qui l’utilisaient devront être rapprochées d’un autre produit.',
      confirmLabel: 'Supprimer',
      emoji: '🗑️',
    });
    if (!ok) return;
    remove.mutate(product.id, {
      onSuccess: () => toast.success(`« ${product.label} » supprimé.`),
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <li className={cn('flex flex-wrap items-center gap-3 px-3 py-2.5 sm:flex-nowrap sm:px-4', remove.isPending && 'opacity-50')}>
      <Link to={`/catalogue/${product.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl">
        <ProductThumb product={product} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-ink hover:text-tomato-ink">{product.label}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-ink-soft">
            {meta && <span className="tabular">{meta}</span>}
            {product.priceIsEstimate && <Badge tone="saffron">Prix indicatif</Badge>}
          </span>
        </span>
      </Link>
      {editing ? (
        <form onSubmit={save} className="flex w-full items-start gap-1.5 sm:w-auto">
          <div className="min-w-0 flex-1 sm:w-32 sm:flex-none">
            <Input
              ref={inputRef}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setEditing(false);
                }
              }}
              inputMode="decimal"
              aria-label={`Prix de ${product.label} en euros`}
              aria-invalid={error ? true : undefined}
              placeholder="2,49"
              rightSlot={<span className="pr-2">€</span>}
              autoFocus
            />
            {error && (
              <p role="alert" className="mt-1 text-xs font-medium text-danger-ink">
                {error}
              </p>
            )}
          </div>
          <IconButton type="submit" aria-label="Enregistrer le prix" icon={<Check />} variant="primary" tone="basil" loading={update.isPending} />
          <IconButton aria-label="Annuler" icon={<X />} onClick={() => setEditing(false)} disabled={update.isPending} />
        </form>
      ) : (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={startEdit}
            className="group/price inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 transition-colors hover:bg-surface-2"
            aria-label={`Modifier le prix de ${product.label}`}
          >
            <Price cents={product.priceCents} size="md" empty="Ajouter un prix" tone={product.priceIsEstimate ? 'soft' : 'ink'} />
            <Pencil className="size-3.5 text-ink-faint group-hover/price:text-ink" aria-hidden="true" />
          </button>
          <IconButton aria-label={`Supprimer ${product.label}`} icon={<Trash2 />} variant="danger" size="sm" onClick={() => void del()} loading={remove.isPending} />
        </div>
      )}
    </li>
  );
}
