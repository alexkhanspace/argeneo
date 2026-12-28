import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { CalendarX2, Link2, Trash2, X } from 'lucide-react';
import type { PantryItemDto, PantryItemInput, PantryLocation, ProductSummary, UnitCode, UpdatePantryItemRequest } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useAddPantryItem, useUpdatePantryItem } from '@/api/queries/pantry';
import { ProductPicker } from '@/components/catalog/ProductPicker';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { Button, Chip, Dialog, Field, IconButton, Input, SegmentedControl, Select } from '@/components/ui';
import { formatDateFr, relativeDeadlineFr, todayIso } from '@/lib/format';
import { defaultExpiryKind, guessLocation, LOCATIONS, PANTRY_UNIT_OPTIONS, quickDates } from './utils';

export interface PantryItemDialogProps {
  open: boolean;
  onClose: () => void;
  /** Article à modifier ; absent = ajout. */
  item?: PantryItemDto | null;
  /** Emplacement proposé à l'ajout (onglet courant). */
  defaultLocation?: PantryLocation;
  /** Demande de suppression (mode modification). */
  onDelete?: (item: PantryItemDto) => void;
}

/** Ajout ou modification d'un article : libellé, quantité, emplacement, date limite (DLC/DDM), produit. */
export function PantryItemDialog(props: PantryItemDialogProps) {
  const editing = !!props.item;
  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title={editing ? 'Modifier l’article' : 'Ajouter au placard'}
      description={editing ? undefined : 'Un produit, sa quantité et sa date limite : Kourses vous préviendra avant qu’il ne se perde.'}
      emoji={editing ? undefined : '🧺'}
      size="md"
    >
      {/* Le formulaire est remonté à chaque ouverture (état neuf). */}
      {props.open && <PantryItemForm key={props.item?.id ?? 'new'} {...props} />}
    </Dialog>
  );
}

const MAX_LABEL = 120;

function PantryItemForm({ item, onClose, defaultLocation, onDelete }: PantryItemDialogProps) {
  const add = useAddPantryItem();
  const update = useUpdatePantryItem();
  const busy = add.isPending || update.isPending;

  const [label, setLabel] = useState(item?.label ?? '');
  const [quantity, setQuantity] = useState(item?.quantity != null ? String(item.quantity).replace('.', ',') : '');
  const [unit, setUnit] = useState<UnitCode>(item?.unit ?? 'piece');
  const [location, setLocation] = useState<PantryLocation>(item?.location ?? defaultLocation ?? 'frigo');
  const [locationTouched, setLocationTouched] = useState(!!item || !!defaultLocation);
  const [expiryDate, setExpiryDate] = useState(item?.expiryDate ?? '');
  const [expiryKind, setExpiryKind] = useState<'dlc' | 'ddm'>(item?.expiryKind ?? defaultExpiryKind(item?.location ?? defaultLocation ?? 'frigo'));
  const [kindTouched, setKindTouched] = useState(!!item?.expiryKind);
  /** undefined = rapprochement automatique (ajout) / inchangé (modification). */
  const [product, setProduct] = useState<ProductSummary | null | undefined>(undefined);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [errors, setErrors] = useState<{ label?: string; quantity?: string }>({});

  const shownProduct = product === undefined ? (item?.product ?? null) : product;
  const today = todayIso();

  const onLabelChange = (value: string) => {
    setLabel(value);
    if (errors.label) setErrors((e) => ({ ...e, label: undefined }));
    if (!locationTouched && value.trim().length >= 3) {
      const guess = guessLocation(value);
      setLocation(guess);
      if (!kindTouched) setExpiryKind(defaultExpiryKind(guess));
    }
  };

  const onLocationChange = (value: PantryLocation) => {
    setLocation(value);
    setLocationTouched(true);
    if (!kindTouched) setExpiryKind(defaultExpiryKind(value));
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = label.replace(/\s+/g, ' ').trim();
    const next: typeof errors = {};
    if (!trimmed) next.label = 'Indiquez le produit.';
    else if (trimmed.length > MAX_LABEL) next.label = `${MAX_LABEL} caractères maximum.`;
    let qty: number | null = null;
    if (quantity.trim()) {
      qty = Number(quantity.trim().replace(',', '.'));
      if (!Number.isFinite(qty) || qty <= 0) next.quantity = 'Quantité positive attendue.';
      else if (qty > 100_000) next.quantity = 'Quantité trop grande.';
    }
    setErrors(next);
    if (next.label || next.quantity) return;

    const fields: PantryItemInput = {
      label: trimmed,
      quantity: qty,
      unit: qty != null ? unit : null,
      location,
      expiryDate: expiryDate || null,
      expiryKind: expiryDate ? expiryKind : null,
    };
    try {
      if (item) {
        const patch: UpdatePantryItemRequest = { ...fields };
        if (product !== undefined) patch.productId = product?.id ?? null;
        await update.mutateAsync({ id: item.id, patch });
        toast.success('Article mis à jour.');
      } else {
        const created = await add.mutateAsync({ ...fields, addedVia: 'manual', ...(product !== undefined ? { productId: product?.id ?? null } : {}) });
        toast.success(`${created.label} ajouté${created.expiryDate ? ` (${relativeDeadlineFr(created.expiryDate)})` : ''}.`);
      }
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <Field label="Produit" required error={errors.label}>
        <Input
          value={label}
          onChange={(e) => onLabelChange(e.target.value)}
          placeholder="Yaourts nature, blancs de poulet…"
          maxLength={MAX_LABEL + 20}
          autoComplete="off"
          enterKeyHint="next"
          data-autofocus={item ? undefined : true}
        />
      </Field>

      <div className="grid grid-cols-[1fr_1.2fr] gap-3">
        <Field label="Quantité" optional error={errors.quantity}>
          <Input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="6" autoComplete="off" />
        </Field>
        <Field label="Unité">
          <Select value={unit} onChange={(e) => setUnit(e.target.value as UnitCode)} options={PANTRY_UNIT_OPTIONS} disabled={!quantity.trim()} />
        </Field>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold text-ink">Emplacement</span>
        <SegmentedControl<PantryLocation>
          aria-label="Emplacement"
          fullWidth
          value={location}
          onChange={onLocationChange}
          options={LOCATIONS.map((l) => ({
            value: l.value,
            icon: <span aria-hidden="true">{l.emoji}</span>,
            label: (
              <>
                <span className="sm:hidden">{l.short}</span>
                <span className="hidden sm:inline">{l.label}</span>
              </>
            ),
          }))}
        />
      </div>

      <Field
        label="Date limite"
        optional
        hint={expiryDate ? `${formatDateFr(expiryDate, 'long')} · ${relativeDeadlineFr(expiryDate, today)}` : 'Laissez vide pour un produit sans date (fruits, vrac…).'}
      >
        <Input
          type="date"
          value={expiryDate}
          onChange={(e) => setExpiryDate(e.target.value)}
          rightSlot={
            expiryDate ? <IconButton aria-label="Retirer la date" icon={<X />} size="sm" onClick={() => setExpiryDate('')} /> : undefined
          }
        />
      </Field>
      <div className="-mt-2 flex flex-wrap gap-2" role="group" aria-label="Raccourcis de date">
        {quickDates(today).map((q) => (
          <Chip key={q.label} size="sm" tone="blueberry" selected={expiryDate === q.date} onClick={() => setExpiryDate(q.date)}>
            {q.label}
          </Chip>
        ))}
        <Chip size="sm" tone="blueberry" icon={<CalendarX2 />} selected={!expiryDate} onClick={() => setExpiryDate('')}>
          Sans date
        </Chip>
      </div>

      {expiryDate && (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink">Type de date</span>
          <SegmentedControl<'dlc' | 'ddm'>
            aria-label="Type de date"
            fullWidth
            value={expiryKind}
            onChange={(v) => {
              setExpiryKind(v);
              setKindTouched(true);
            }}
            options={[
              { value: 'dlc', label: 'DLC' },
              { value: 'ddm', label: 'DDM' },
            ]}
          />
          <p className="text-[13px] text-ink-soft">
            {expiryKind === 'dlc' ? 'DLC : « à consommer jusqu’au », à respecter (produits frais).' : 'DDM : « à consommer de préférence avant », encore bon un peu après.'}
          </p>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold text-ink">Produit du catalogue</span>
        {shownProduct ? (
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2 p-2.5">
            <ProductThumb product={shownProduct} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{shownProduct.label}</span>
            <Button size="sm" variant="ghost" onClick={() => setPickerOpen(true)}>
              Changer
            </Button>
            <IconButton aria-label="Retirer le produit associé" icon={<X />} size="sm" onClick={() => setProduct(null)} />
          </div>
        ) : (
          <Button variant="outline" leftIcon={<Link2 />} onClick={() => setPickerOpen(true)} className="self-start">
            Associer un produit (photo)
          </Button>
        )}
        {!item && product === undefined && <p className="text-[13px] text-ink-soft">Sinon, Kourses cherche lui-même le produit le plus proche dans le catalogue.</p>}
      </div>

      <div className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
        {item && onDelete && (
          <Button variant="ghost" leftIcon={<Trash2 />} className="text-danger-ink! sm:mr-auto" onClick={() => onDelete(item)} disabled={busy}>
            Supprimer
          </Button>
        )}
        <Button variant="ghost" onClick={onClose} disabled={busy} className={item && onDelete ? undefined : 'sm:ml-auto'}>
          Annuler
        </Button>
        <Button type="submit" loading={busy}>
          {item ? 'Enregistrer' : 'Ajouter'}
        </Button>
      </div>

      <ProductPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        food
        title="Associer un produit"
        initialQuery={label.trim()}
        onPick={(p) => {
          setProduct(p);
          if (!label.trim()) setLabel(p.label);
        }}
      />
    </form>
  );
}
