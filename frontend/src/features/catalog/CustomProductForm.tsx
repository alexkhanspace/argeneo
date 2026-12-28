import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { BaseUnit, CreateProductRequest, RayonCode } from '@shared/api-types';
import { useReference } from '@/api/queries/reference';
import { Button, Field, Input, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP } from '@/lib/format';
import { BASE_UNIT_OPTIONS, centsToInput, parseEurosInput, parseQtyInput, qtyToInput } from './format';

/** Liste des rayons (groupés alimentaire / non alimentaire) pour un <select>. `food` restreint à l'un des groupes. */
export function RayonSelect({ value, onChange, id, food }: { value: RayonCode; onChange: (r: RayonCode) => void; id?: string; food?: boolean }) {
  const { data } = useReference();
  const rayons = [...(data?.rayons ?? [])].sort((a, b) => a.order - b.order);
  const foodRayons = rayons.filter((r) => r.isFood);
  const other = rayons.filter((r) => !r.isFood);
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value as RayonCode)}>
      {!rayons.length && <option value={value}>{value}</option>}
      {foodRayons.length > 0 && food !== false && (
        <optgroup label="Alimentaire">
          {foodRayons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.emoji} {r.label}
            </option>
          ))}
        </optgroup>
      )}
      {other.length > 0 && food !== true && (
        <optgroup label="Non alimentaire">
          {other.map((r) => (
            <option key={r.code} value={r.code}>
              {r.emoji} {r.label}
            </option>
          ))}
        </optgroup>
      )}
    </Select>
  );
}

export interface CustomProductInitial {
  label?: string;
  priceCents?: number | null;
  packQty?: number | null;
  packUnit?: BaseUnit | null;
  rayon?: RayonCode;
}

export interface CustomProductFormProps {
  initial?: CustomProductInitial;
  submitLabel: string;
  onSubmit: (body: CreateProductRequest) => void;
  onCancel?: () => void;
  cancelLabel?: string;
  loading?: boolean;
  /** true : rayons alimentaires seulement ; false : non alimentaires seulement. */
  food?: boolean;
  /** Contenu ajouté en tête du formulaire (explication). */
  intro?: ReactNode;
  className?: string;
}

interface Errors {
  label?: string;
  price?: string;
  qty?: string;
}

/**
 * Formulaire d'un produit personnel : libellé, prix, contenance, rayon.
 * Le rayon fixe le caractère alimentaire du produit (côté serveur).
 */
export function CustomProductForm({ initial, submitLabel, onSubmit, onCancel, cancelLabel = 'Annuler', loading, food, intro, className }: CustomProductFormProps) {
  const baseId = `cpf${useId().replace(/:/g, '')}`;
  const [label, setLabel] = useState(initial?.label ?? '');
  const [price, setPrice] = useState(centsToInput(initial?.priceCents));
  const [qty, setQty] = useState(qtyToInput(initial?.packQty));
  const [unit, setUnit] = useState<BaseUnit>(initial?.packUnit ?? 'g');
  const [rayon, setRayon] = useState<RayonCode>(initial?.rayon ?? (food === false ? 'maison_bazar' : 'fruits_legumes'));
  const [errors, setErrors] = useState<Errors>({});

  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const next: Errors = {};
    const cleanLabel = label.trim().replace(/\s+/g, ' ');
    if (!cleanLabel) next.label = 'Indiquez le nom du produit.';
    else if (cleanLabel.length > 200) next.label = '200 caractères au maximum.';
    const cents = parseEurosInput(price);
    if (cents !== null && (Number.isNaN(cents) || cents > 10_000_000)) next.price = 'Prix invalide (exemple : 2,49).';
    const q = parseQtyInput(qty);
    if (q !== null && (Number.isNaN(q) || q > 1_000_000)) next.qty = 'Contenance invalide (nombre positif, exemple : 500).';
    else if (q !== null && unit === 'piece' && !Number.isInteger(q)) next.qty = 'Nombre de pièces entier attendu.';
    setErrors(next);
    if (Object.keys(next).length) return;
    onSubmit({
      label: cleanLabel,
      rayon,
      priceCents: cents,
      packQty: q,
      packUnit: q !== null ? unit : null,
      packCount: q !== null && unit === 'piece' ? q : null,
    });
  };

  return (
    <form id={baseId} onSubmit={submit} noValidate className={cn('flex flex-col gap-4', className)}>
      {intro}
      <Field label="Nom du produit" required error={errors.label}>
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Tomates grappe en vrac" maxLength={200} autoComplete="off" data-autofocus="true" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Prix" optional error={errors.price} hint={`Au poids : prix au kilo avec une contenance de 1${NBSP}000${NBSP}g.`}>
          <Input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="2,49" rightSlot={<span className="pr-2">€</span>} autoComplete="off" />
        </Field>
        <Field label="Rayon">
          <RayonSelect value={rayon} onChange={setRayon} food={food} />
        </Field>
      </div>
      <Field label="Contenance" htmlFor={`${baseId}-qty`} optional error={errors.qty} hint="Sert au calcul du prix au kilo et des quantités de la liste de courses.">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-2">
          <Input id={`${baseId}-qty`} value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" placeholder="1000" autoComplete="off" />
          <Select id={`${baseId}-unit`} value={unit} onChange={(e) => setUnit(e.target.value as BaseUnit)} aria-label="Unité de la contenance" options={BASE_UNIT_OPTIONS} />
        </div>
      </Field>
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
        )}
        <Button type="submit" loading={loading}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
