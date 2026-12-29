import { useState } from 'react';
import { PromoBadge } from '@/components/catalog/PromoBadge';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Barcode, Check, Info, Minus, Pencil, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import type { AllergenCode, Nutrition, PriceSource, ProductDetail, ProductOfferDto, QualityPreferences } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useMe } from '@/api/queries/auth';
import { useDeleteProduct, useEnrichProduct, useProduct } from '@/api/queries/catalog';
import { useRefMaps } from '@/api/queries/reference';
import { ProductImage } from '@/components/catalog/ProductThumb';
import { QUALITY_TIERS, QualityBadges, qualityBadgeSpecs, QualityTierScale } from '@/components/catalog/QualityBadges';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, EmptyState, LinkButton, PageHeader, Price, Skeleton, SkeletonText, useConfirm } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, formatGrams, formatKcal, formatNumber, formatTimeFr, NBSP } from '@/lib/format';
import { formatPack, formatPackTotal, formatProductUnitPrice, nivactifLabel, packSourceLabel, SOURCE_LABEL } from '@/features/catalog/format';
import { PriceHistoryChart, priceHistorySummary } from '@/features/catalog/PriceHistoryChart';
import { ProductCorrectionDialog } from '@/features/catalog/ProductCorrectionDialog';
import { NutriScore } from '@/features/catalog/ProductBits';

/** Page « Produit » (/catalogue/:id) : photo, prix et offres, historique, contenance, nutrition. */
export default function ProductPage() {
  const params = useParams();
  const id = Number(params.id);
  const valid = Number.isInteger(id) && id > 0;
  const product = useProduct(valid ? id : null);

  if (!valid || (product.isError && product.error instanceof ApiError && (product.error.status === 404 || product.error.status === 400))) {
    return (
      <>
        <PageHeader title="Produit introuvable" back="/catalogue" backLabel="Retour au catalogue" />
        <EmptyState
          emoji="🕵️"
          title="Ce produit n’existe pas ou n’est plus visible"
          description="Il a peut-être été supprimé, ou le lien est incomplet."
          action={<LinkButton to="/catalogue">Retour au catalogue</LinkButton>}
        />
      </>
    );
  }
  if (product.isError) {
    return (
      <>
        <PageHeader title="Produit" back="/catalogue" backLabel="Retour au catalogue" />
        <EmptyState
          emoji="📡"
          title="Fiche indisponible"
          description={errorMessage(product.error)}
          action={
            <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void product.refetch()}>
              Réessayer
            </Button>
          }
        />
      </>
    );
  }
  if (!product.data) return <ProductSkeleton />;
  return <ProductView product={product.data} />;
}

function ProductSkeleton() {
  return (
    <div aria-hidden="true">
      <div className="mb-8 flex items-start gap-3">
        <Skeleton shape="circle" className="size-11" />
        <div className="flex-1">
          <Skeleton shape="text" className="mb-3 w-24" />
          <Skeleton shape="text" className="h-8 w-3/4" />
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Skeleton className="aspect-square w-full rounded-3xl" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-40 rounded-3xl" />
          <Skeleton className="h-28 rounded-3xl" />
          <SkeletonText lines={4} />
        </div>
      </div>
    </div>
  );
}

function ProductView({ product }: { product: ProductDetail }) {
  const { rayon } = useRefMaps();
  const r = rayon(product.rayon);
  const me = useMe();
  const preferred: PriceSource = me.data?.household.priceSource ?? 'drive';
  // Produit Leclerc partagé par tous les foyers : seul l'administrateur de Kourses corrige sa
  // contenance ou son rayon (SEC-1 / CAT-1) ; un produit perso reste modifiable par son foyer.
  const canEdit = product.custom === true || me.data?.user.isAdmin === true;
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();
  const remove = useDeleteProduct();
  const confirm = useConfirm();
  const showLong = product.labelLong && product.labelLong.trim().toLowerCase() !== product.label.trim().toLowerCase();

  const del = async () => {
    const ok = await confirm({
      title: `Supprimer « ${product.label} » ?`,
      description: 'Le produit disparaît de vos produits perso. Les recettes et listes qui l’utilisaient devront être rapprochées d’un autre produit.',
      confirmLabel: 'Supprimer',
      emoji: '🗑️',
    });
    if (!ok) return;
    remove.mutate(product.id, {
      onSuccess: () => {
        toast.success(`« ${product.label} » supprimé.`);
        navigate('/catalogue', { replace: true });
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <>
      <PageHeader
        back
        backLabel="Retour"
        eyebrow={r ? `${r.emoji} ${r.label}` : undefined}
        title={product.label}
        subtitle={showLong ? product.labelLong : undefined}
        actions={
          <>
            {canEdit && (
              <Button variant="outline" leftIcon={<Pencil />} onClick={() => setEditing(true)}>
                {product.custom ? 'Modifier' : 'Corriger'}
              </Button>
            )}
            {product.custom && (
              <Button variant="ghost" className="text-danger-ink hover:bg-danger-soft" leftIcon={<Trash2 />} loading={remove.isPending} onClick={() => void del()}>
                Supprimer
              </Button>
            )}
          </>
        }
      />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-8">
        <div className="flex flex-col gap-3 lg:sticky lg:top-6">
          <Card padding="none" className="overflow-hidden">
            <ProductImage product={product} className="aspect-[4/3] w-full sm:aspect-square" alt={product.label} eager />
          </Card>
          <div className="flex flex-wrap items-center gap-2">
            {product.nutriscore && <NutriScore grade={product.nutriscore} size="sm" />}
            <QualityBadges quality={product.quality} size="sm" />
            {product.custom && (
              <Badge tone="aubergine" icon="🏡">
                Produit perso
              </Badge>
            )}
            {product.available ? <Badge tone="basil">Disponible</Badge> : <Badge tone="neutral">Indisponible</Badge>}
            <Badge tone={product.isFood ? 'saffron' : 'blueberry'}>{product.isFood ? 'Alimentaire' : 'Non alimentaire'}</Badge>
          </div>
          {!product.custom && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-soft">
              <span className="inline-flex items-center gap-1.5">
                <Barcode className="size-4" aria-hidden="true" />
                <span className="tabular">EAN {product.ean}</span>
              </span>
              {product.codelec && <span className="tabular">Codelec {product.codelec}</span>}
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <PriceCard product={product} preferred={preferred} onEdit={canEdit ? () => setEditing(true) : undefined} />
          <QualityCard product={product} prefs={me.data?.household.settings.quality} />
          <PackCard product={product} onEdit={canEdit ? () => setEditing(true) : undefined} />
          <HistoryCard product={product} />
        </div>
      </div>

      <div className="mt-8 grid items-start gap-4 sm:mt-10 lg:grid-cols-2">
        <NutritionCard product={product} />
        <div className="flex flex-col gap-4">
          <AllergensCard product={product} />
          <OffCard product={product} />
        </div>
      </div>

      {canEdit && <ProductCorrectionDialog product={product} open={editing} onClose={() => setEditing(false)} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Prix et offres
// ---------------------------------------------------------------------------

function PriceCard({ product, preferred, onEdit }: { product: ProductDetail; preferred: PriceSource; onEdit?: () => void }) {
  const unit = formatProductUnitPrice(product);
  const offers = [...product.offers].sort((a, b) => (a.source === preferred ? -1 : b.source === preferred ? 1 : 0));
  const fallback = product.priceSource && product.priceSource !== preferred;
  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <p className="text-[13px] font-semibold text-ink-soft">
            {product.custom ? 'Prix saisi par votre foyer' : product.priceSource ? `Prix ${SOURCE_LABEL[product.priceSource].toLowerCase()}` : 'Prix'}
          </p>
          <Price cents={product.priceCents} size="xl" empty="Prix inconnu" previousCents={regularPrice(product.promo, product.priceCents)} />
          {product.promo?.active && (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <PromoBadge promo={product.promo} size="md" />
              {product.promo.effectivePriceCents != null && product.promo.effectivePriceCents !== product.priceCents && (
                <span className="text-sm font-semibold text-tomato-ink">
                  soit <Price cents={product.promo.effectivePriceCents} size="md" />
                  {(product.promo.minQuantity ?? 1) > 1 ? ` l’unité dès ${product.promo.minQuantity}` : ''}
                </span>
              )}
            </div>
          )}
        </div>
        {unit && <span className="tabular rounded-full bg-surface-2 px-3 py-1 text-sm font-semibold text-ink">{unit}</span>}
      </div>
      {product.priceIsEstimate && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl bg-saffron-soft px-3.5 py-2.5 text-[13px] text-saffron-ink">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">Prix indicatif ajouté par le pack de produits frais : ajustez-le au prix constaté pour des listes justes.</span>
          {onEdit && (
            <Button size="sm" variant="ghost" className="-my-1 text-saffron-ink" onClick={onEdit}>
              Ajuster
            </Button>
          )}
        </div>
      )}
      {fallback && (
        <p className="mt-3 text-[13px] text-ink-soft">
          Pas d’offre {SOURCE_LABEL[preferred].toLowerCase()} disponible : prix {SOURCE_LABEL[product.priceSource as PriceSource].toLowerCase()} retenu.
        </p>
      )}
      {product.custom && product.priceCents === null && onEdit && (
        <Button size="sm" variant="soft" className="mt-3" leftIcon={<Pencil />} onClick={onEdit}>
          Ajouter un prix
        </Button>
      )}
      {offers.length > 0 && (
        <ul className="mt-4 divide-y divide-line/70 rounded-2xl border border-line/70">
          {offers.map((o) => (
            <OfferRow key={o.source} offer={o} retained={o.source === product.priceSource} />
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Gamme et labels (qualité)
// ---------------------------------------------------------------------------

interface PreferenceNote {
  ok: boolean;
  text: string;
}

/**
 * Le produit au regard des préférences de qualité du foyer (settings.quality), mêmes règles que le
 * serveur (catalog/quality.ts) ; la préférence Label Rouge vaut ici pour le rayon boucherie.
 */
function preferenceNotes(p: ProductDetail, prefs: QualityPreferences | undefined): PreferenceNote[] {
  const q = p.quality;
  if (!q || !prefs || !p.isFood) return [];
  const notes: PreferenceNote[] = [];
  const bio = q.labels.includes('bio');
  const fruitsLegumes = p.rayon === 'fruits_legumes';
  const bioWanted = prefs.bio === 'toujours' || prefs.bio === 'quand_possible' || (prefs.bio === 'fruits_legumes' && fruitsLegumes);
  if (bioWanted) notes.push(bio ? { ok: true, text: 'Bio, comme vous le préférez' } : { ok: false, text: prefs.bio === 'fruits_legumes' ? 'Pas bio : vous préférez le bio pour les fruits et légumes' : 'Pas bio : vous préférez le bio' });
  else if (prefs.bio === 'jamais' && bio) notes.push({ ok: false, text: 'Bio : vous préférez ne pas payer le surcoût du bio' });
  if (prefs.preferLabelRouge && p.rayon === 'boucherie') {
    if (q.labels.includes('label_rouge')) notes.push({ ok: true, text: 'Label Rouge, comme vous le préférez pour la viande' });
    else if (q.labels.includes('fermier')) notes.push({ ok: true, text: 'Fermier, à défaut de Label Rouge' });
    else notes.push({ ok: false, text: 'Pas Label Rouge : vous le préférez pour la viande et la volaille' });
  }
  if (prefs.avoidPremierPrix && q.tier === 'premier_prix') notes.push({ ok: false, text: 'Premier prix : vous préférez l’éviter' });
  if (prefs.preferMdd && q.storeBrand && q.tier !== 'premier_prix') notes.push({ ok: true, text: 'Marque distributeur, comme vous le préférez' });
  return notes;
}

function QualityCard({ product, prefs }: { product: ProductDetail; prefs: QualityPreferences | undefined }) {
  const q = product.quality;
  if (!q || (!product.isFood && !qualityBadgeSpecs(q).length)) return null;
  const tier = QUALITY_TIERS.find((t) => t.tier === q.tier);
  const labels = qualityBadgeSpecs(q).filter((s) => !s.tier);
  const notes = preferenceNotes(product, prefs);
  return (
    <Card>
      <CardHeader>
        <CardTitle icon="🏷️">Gamme et labels</CardTitle>
        <CardDescription>
          {tier?.label}
          {q.brand && q.brand !== tier?.label ? ` · ${q.brand}` : ''}
          {q.tier === 'marque' ? ' : marque nationale ou produit sans marque.' : q.tier === 'premier_prix' ? ' : la gamme la moins chère.' : '.'}
        </CardDescription>
      </CardHeader>
      <QualityTierScale tier={q.tier} />
      {labels.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2">
          {labels.map((l) => (
            <li key={l.kind} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-soft">
              <Badge tone={l.tone} icon={l.icon ? <span aria-hidden="true">{l.icon}</span> : undefined}>
                {l.label}
              </Badge>
              <span>{l.description}</span>
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <div className="mt-4 rounded-2xl bg-surface-2 px-3.5 py-3">
          <p className="text-[13px] font-semibold text-ink">Selon vos préférences</p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {notes.map((n) => (
              <li key={n.text} className="flex items-start gap-1.5 text-[13px] text-ink-soft">
                {n.ok ? <Check className="mt-0.5 size-3.5 shrink-0 text-basil-ink" strokeWidth={3} aria-hidden="true" /> : <Minus className="mt-0.5 size-3.5 shrink-0 text-saffron-ink" strokeWidth={3} aria-hidden="true" />}
                <span>{n.text}</span>
              </li>
            ))}
          </ul>
          <LinkButton to="/reglages" variant="ghost" size="sm" className="mt-1 -ml-3">
            Modifier mes préférences
          </LinkButton>
        </div>
      )}
    </Card>
  );
}

/** Prix habituel barré d'une baisse de prix active (prix en rayon déjà baissé), sinon null. */
function regularPrice(promo: ProductOfferDto['promo'], priceCents: number | null): number | null {
  if (!promo?.active || promo.kind !== 'price_cut' || promo.regularPriceCents == null || priceCents == null) return null;
  return promo.regularPriceCents > priceCents ? promo.regularPriceCents : null;
}

function OfferRow({ offer, retained }: { offer: ProductOfferDto; retained: boolean }) {
  return (
    <li className="flex items-center gap-3 px-3.5 py-3">
      <span className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-lg', offer.source === 'drive' ? 'bg-tomato-soft' : 'bg-blueberry-soft')} aria-hidden="true">
        {offer.source === 'drive' ? '🚗' : '🏬'}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-ink">{SOURCE_LABEL[offer.source]}</span>
          {retained && <Badge tone="tomato">Prix retenu</Badge>}
        </div>
        <p className="text-[13px] text-ink-soft">
          <span className={cn('mr-1 inline-block size-2 rounded-full align-middle', offer.available ? 'bg-basil' : 'bg-ink-faint')} aria-hidden="true" />
          {nivactifLabel(offer.nivactif)} · relevé le {formatDateFr(offer.updatedAt, 'short')}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <Price cents={offer.priceCents} size="md" tone={offer.available ? 'ink' : 'soft'} previousCents={offer.available ? regularPrice(offer.promo, offer.priceCents) : null} />
        {offer.promo?.active && <PromoBadge promo={offer.promo} size="sm" />}
      </div>
    </li>
  );
}

function HistoryCard({ product }: { product: ProductDetail }) {
  const { changes, first } = priceHistorySummary(product.priceHistory);
  if (product.custom && !product.priceHistory.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle icon="📈">Évolution du prix</CardTitle>
        <CardDescription>
          {changes > 0
            ? `${changes} ${changes > 1 ? 'changements' : 'changement'} de prix relevé${changes > 1 ? 's' : ''} au fil des imports.`
            : first
              ? `Prix inchangé depuis le premier relevé du ${formatDateFr(first.recordedAt, 'dayMonth')} à ${formatTimeFr(first.recordedAt)}. Les évolutions apparaîtront après les prochains imports.`
              : 'Aucun relevé de prix pour l’instant.'}
        </CardDescription>
      </CardHeader>
      {changes > 0 && <PriceHistoryChart history={product.priceHistory} offers={product.offers} />}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Contenance
// ---------------------------------------------------------------------------

function PackCard({ product, onEdit }: { product: ProductDetail; onEdit?: () => void }) {
  const pack = formatPack(product);
  const total = formatPackTotal(product);
  return (
    <Card className="flex flex-wrap items-center gap-4">
      <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-saffron-soft text-xl" aria-hidden="true">
        ⚖️
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold text-ink-soft">Contenance</p>
        {pack ? (
          <p className="tabular font-display text-xl font-semibold text-ink">
            {pack}
            {total && <span className="ml-2 font-sans text-sm font-semibold text-ink-soft">soit {total}</span>}
          </p>
        ) : (
          <p className="text-[15px] font-semibold text-ink">Inconnue</p>
        )}
        <p className="text-[13px] text-ink-soft">
          {pack
            ? `Contenance ${product.custom && product.packSource === 'manual' ? 'saisie par votre foyer' : packSourceLabel(product.packSource)}.`
            : 'Sans contenance, ni prix au kilo ni arrondi au conditionnement dans la liste de courses.'}
          {!onEdit && !product.custom && ' Fiche partagée par tous les foyers : seul l’administrateur de Kourses peut la corriger.'}
        </p>
      </div>
      {onEdit && (
        <Button size="sm" variant={pack ? 'ghost' : 'soft'} leftIcon={<Pencil />} onClick={onEdit}>
          {pack ? 'Corriger' : 'Indiquer'}
        </Button>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Nutrition, allergènes, Open Food Facts
// ---------------------------------------------------------------------------

const NUTRITION_ROWS: { key: keyof Nutrition; label: string; sub?: boolean; format: (n: number) => string }[] = [
  { key: 'kcal', label: 'Énergie', format: formatKcal },
  { key: 'fat', label: 'Matières grasses', format: formatGrams },
  { key: 'saturatedFat', label: 'dont acides gras saturés', sub: true, format: formatGrams },
  { key: 'carbs', label: 'Glucides', format: formatGrams },
  { key: 'sugars', label: 'dont sucres', sub: true, format: formatGrams },
  { key: 'fiber', label: 'Fibres alimentaires', format: formatGrams },
  { key: 'proteins', label: 'Protéines', format: formatGrams },
  { key: 'salt', label: 'Sel', format: (n) => `${formatNumber(n, n < 1 ? 2 : 1)}${NBSP}g` },
];

function NutritionCard({ product }: { product: ProductDetail }) {
  const n = product.nutrition;
  const rows = n ? NUTRITION_ROWS.filter((row) => typeof n[row.key] === 'number') : [];
  const per = product.packUnit === 'ml' ? '100 ml' : '100 g';
  return (
    <Card>
      <CardHeader>
        <CardTitle icon="🥗">Valeurs nutritionnelles</CardTitle>
        <CardDescription>
          {rows.length ? `Pour ${per}, ${product.nutritionSource === 'off' ? 'd’après Open Food Facts' : 'd’après l’export Leclerc'}.` : 'Non renseignées pour ce produit.'}
        </CardDescription>
      </CardHeader>
      {rows.length > 0 && n ? (
        <table className="w-full text-sm">
          <caption className="sr-only">Valeurs nutritionnelles pour {per}</caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">Nutriment</th>
              <th scope="col">Pour {per}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/70">
            {rows.map((row) => (
              <tr key={row.key}>
                <th scope="row" className={cn('py-2 text-left font-medium', row.sub ? 'pl-4 text-ink-soft' : 'text-ink')}>
                  {row.label}
                </th>
                <td className="tabular py-2 text-right font-semibold text-ink">{row.format(n[row.key] as number)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="rounded-2xl bg-surface-2 px-4 py-3 text-sm text-ink-soft">
          {product.offEligible === false
            ? product.custom
              ? 'Produit perso sans code-barres : pas de valeurs nutritionnelles automatiques.'
              : 'Code interne au magasin : Open Food Facts ne connaît pas ce produit.'
            : 'Open Food Facts peut souvent les compléter à partir du code-barres.'}
        </p>
      )}
    </Card>
  );
}

function AllergensCard({ product }: { product: ProductDetail }) {
  const { allergen } = useRefMaps();
  const known = product.nutritionSource !== null || product.offCheckedAt;
  return (
    <Card>
      <CardHeader>
        <CardTitle icon="⚠️">Allergènes</CardTitle>
        <CardDescription>
          {product.allergens.length
            ? 'Déclarés pour ce produit : vérifiez toujours l’étiquette.'
            : known
              ? 'Aucun allergène déclaré dans les données disponibles : vérifiez l’étiquette.'
              : 'Inconnus pour l’instant.'}
        </CardDescription>
      </CardHeader>
      {product.allergens.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {product.allergens.map((code: AllergenCode) => {
            const a = allergen(code);
            return (
              <li key={code}>
                <Badge tone="tomato" size="md" icon={a?.emoji}>
                  {a?.label ?? code}
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
      {product.nutriscore && (
        <div className="mt-4 flex items-center gap-3">
          <NutriScore grade={product.nutriscore} />
          <span className="text-[13px] text-ink-soft">Nutri-Score</span>
        </div>
      )}
    </Card>
  );
}

function OffCard({ product }: { product: ProductDetail }) {
  const enrich = useEnrichProduct();
  if (product.offEligible === false) return null;
  const run = () =>
    enrich.mutate(product.id, {
      onSuccess: (next) => {
        const changed =
          JSON.stringify(next.nutrition) !== JSON.stringify(product.nutrition) ||
          next.nutriscore !== product.nutriscore ||
          next.imageUrl !== product.imageUrl ||
          next.allergens.length !== product.allergens.length ||
          next.packQty !== product.packQty;
        if (changed) toast.success('Fiche complétée avec Open Food Facts.');
        else if (!next.nutrition && !next.nutriscore) toast.info('Open Food Facts ne connaît pas encore ce produit.');
        else toast.success('Fiche déjà à jour avec Open Food Facts.');
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  return (
    <Card variant="tinted" tone="blueberry" className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <span className="text-3xl leading-none" aria-hidden="true">
          🍊
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-blueberry-ink">Open Food Facts</p>
          <p className="mt-0.5 text-[13px] text-ink-soft">
            Base collaborative et ouverte : nutrition, allergènes, Nutri-Score et photo à partir du code-barres.
            {product.offCheckedAt && ` Dernière vérification le ${formatDateFr(product.offCheckedAt, 'short')}.`}
          </p>
        </div>
      </div>
      <Button variant="primary" tone="blueberry" leftIcon={<Sparkles />} loading={enrich.isPending} onClick={run} className="self-stretch sm:self-start">
        {product.offCheckedAt ? 'Vérifier à nouveau' : 'Compléter avec Open Food Facts'}
      </Button>
    </Card>
  );
}
