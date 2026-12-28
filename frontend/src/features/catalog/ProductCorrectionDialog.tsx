import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import type { BaseUnit, ProductDetail, RayonCode, UpdateProductRequest } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useUpdateProduct } from '@/api/queries/catalog';
import { Button, Dialog, Field, Input, SegmentedControl } from '@/components/ui';
import { formatQuantity } from '@/lib/format';
import { RayonSelect } from './CustomProductForm';
import { centsToInput, formatPack, parseEurosInput, parseQtyInput, qtyToInput } from './format';

type UnitChoice = BaseUnit | 'none';

interface Errors {
  label?: string;
  price?: string;
  qty?: string;
  count?: string;
}

/**
 * Correction d'une fiche : contenance (lot « 6 × 33 cl », pièces), rayon ;
 * pour un produit perso, aussi le libellé et le prix. Une correction n'est jamais écrasée par un ré-import.
 */
export function ProductCorrectionDialog({ product, open, onClose }: { product: ProductDetail; open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={product.custom ? 'Modifier le produit' : 'Corriger la fiche'}
      description={product.custom ? undefined : 'Vos corrections sont conservées lors des prochains imports Leclerc.'}
      size="md"
    >
      <CorrectionForm product={product} onDone={onClose} />
    </Dialog>
  );
}

function CorrectionForm({ product, onDone }: { product: ProductDetail; onDone: () => void }) {
  const update = useUpdateProduct();
  const initialCount = product.packCount && product.packCount > 1 ? product.packCount : 1;
  const [unit, setUnit] = useState<UnitChoice>(product.packUnit ?? 'none');
  const [perItem, setPerItem] = useState(product.packQty && product.packUnit && product.packUnit !== 'piece' ? qtyToInput(product.packQty / initialCount) : '');
  const [count, setCount] = useState(String(product.packUnit === 'piece' ? Math.round(product.packQty ?? 1) : initialCount));
  const [rayon, setRayon] = useState<RayonCode>(product.rayon);
  const [label, setLabel] = useState(product.label);
  const [price, setPrice] = useState(centsToInput(product.priceCents));
  const [errors, setErrors] = useState<Errors>({});

  const parsedCount = /^\d+$/.test(count.trim()) ? Number(count.trim()) : Number.NaN;
  const parsedQty = parseQtyInput(perItem);
  const preview =
    unit === 'none'
      ? 'Contenance inconnue'
      : unit === 'piece'
        ? Number.isInteger(parsedCount) && parsedCount > 0
          ? formatPack({ packQty: parsedCount, packUnit: 'piece', packCount: parsedCount })
          : null
        : parsedQty && !Number.isNaN(parsedQty) && Number.isInteger(parsedCount) && parsedCount > 0
          ? `${formatPack({ packQty: parsedQty * parsedCount, packUnit: unit, packCount: parsedCount })}${parsedCount > 1 ? ` (soit ${formatQuantity(parsedQty * parsedCount, unit)})` : ''}`
          : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: Errors = {};
    const body: UpdateProductRequest = {};
    if (unit === 'none') {
      body.packQty = null;
      body.packUnit = null;
      body.packCount = null;
    } else if (unit === 'piece') {
      if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 1000) next.count = 'Nombre de pièces entier, de 1 à 1 000.';
      else {
        body.packQty = parsedCount;
        body.packUnit = 'piece';
        body.packCount = parsedCount;
      }
    } else {
      if (parsedQty === null || Number.isNaN(parsedQty)) next.qty = 'Indiquez la contenance (nombre positif, exemple : 330).';
      if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 1000) next.count = 'Nombre d’éléments entier, de 1 à 1 000.';
      if (!next.qty && !next.count && parsedQty !== null) {
        const total = Math.round(parsedQty * parsedCount * 1000) / 1000;
        if (total > 1_000_000) next.qty = 'Contenance trop grande.';
        body.packQty = total;
        body.packUnit = unit;
        body.packCount = parsedCount;
      }
    }
    if (rayon !== product.rayon) body.rayon = rayon;
    if (product.custom) {
      const clean = label.trim().replace(/\s+/g, ' ');
      if (!clean) next.label = 'Indiquez le nom du produit.';
      else if (clean !== product.label) body.label = clean;
      const cents = parseEurosInput(price);
      if (cents !== null && (Number.isNaN(cents) || cents > 10_000_000)) next.price = 'Prix invalide (exemple : 2,49).';
      else if (cents !== product.priceCents || product.priceIsEstimate) body.priceCents = cents;
    }
    setErrors(next);
    if (Object.keys(next).length) return;
    // Rien ne change : on ferme simplement.
    const samePack = body.packQty === product.packQty && body.packUnit === product.packUnit && (body.packCount ?? null) === (product.packCount ?? null);
    if (samePack) {
      delete body.packQty;
      delete body.packUnit;
      delete body.packCount;
    }
    if (!Object.keys(body).length) {
      onDone();
      return;
    }
    update.mutate(
      { id: product.id, ...body },
      {
        onSuccess: () => {
          toast.success('Fiche mise à jour.');
          onDone();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {product.custom && (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Field label="Nom du produit" required error={errors.label}>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} autoComplete="off" />
          </Field>
          <Field label="Prix" optional error={errors.price} hint={product.priceIsEstimate ? 'Prix indicatif : confirmez-le ou ajustez-le.' : undefined}>
            <Input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="2,49" rightSlot={<span className="pr-2">€</span>} autoComplete="off" />
          </Field>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold text-ink" id={`unit-${product.id}`}>
          Contenance
        </span>
        <SegmentedControl<UnitChoice>
          aria-label="Unité de la contenance"
          fullWidth
          size="sm"
          value={unit}
          onChange={setUnit}
          options={[
            { value: 'g', label: 'Poids' },
            { value: 'ml', label: 'Volume' },
            { value: 'piece', label: 'Pièces' },
            { value: 'none', label: 'Inconnue' },
          ]}
        />
      </div>

      {unit === 'piece' && (
        <Field label="Nombre de pièces" error={errors.count} hint="Œufs, rouleaux, capsules, sachets…">
          <Input value={count} onChange={(e) => setCount(e.target.value)} inputMode="numeric" placeholder="12" autoComplete="off" />
        </Field>
      )}
      {(unit === 'g' || unit === 'ml') && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={unit === 'g' ? 'Poids d’un élément (g)' : 'Volume d’un élément (ml)'} error={errors.qty}>
            <Input value={perItem} onChange={(e) => setPerItem(e.target.value)} inputMode="decimal" placeholder={unit === 'g' ? '500' : '330'} autoComplete="off" data-autofocus="true" />
          </Field>
          <Field label="Nombre d’éléments" error={errors.count} hint="1 si vendu à l’unité">
            <Input value={count} onChange={(e) => setCount(e.target.value)} inputMode="numeric" placeholder="1" autoComplete="off" />
          </Field>
        </div>
      )}
      {preview && (
        <p className="rounded-2xl bg-surface-2 px-4 py-2.5 text-sm text-ink-soft">
          Aperçu : <span className="tabular font-semibold text-ink">{preview}</span>
        </p>
      )}

      <Field label="Rayon">
        <RayonSelect value={rayon} onChange={setRayon} />
      </Field>

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onDone} disabled={update.isPending}>
          Annuler
        </Button>
        <Button type="submit" loading={update.isPending}>
          Enregistrer
        </Button>
      </div>
    </form>
  );
}
