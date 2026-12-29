import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Replace, Scale, Trash2, Unlink } from 'lucide-react';
import type { RayonCode, ShoppingItemDto, UpdateShoppingItemRequest } from '@shared/api-types';
import { useReference } from '@/api/queries/reference';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { QualityBadges } from '@/components/catalog/QualityBadges';
import { Button, Dialog, Field, Input, NumberStepper, Price, Select, Switch, Textarea } from '@/components/ui';
import { normalizeLabel } from './model';

export interface ItemEditDialogProps {
  item: ShoppingItemDto | null;
  open: boolean;
  /** Champ à focaliser à l'ouverture. */
  focus?: 'note';
  onClose: () => void;
  onSave: (item: ShoppingItemDto, patch: UpdateShoppingItemRequest) => void;
  onReplace: (item: ShoppingItemDto) => void;
  onRemoveProduct: (item: ShoppingItemDto) => void;
  onDelete: (item: ShoppingItemDto) => void;
}

/** Modification d'un article : libellé, quantité, paquets, note, rayon, alimentaire, produit. */
export function ItemEditDialog({ item, open, focus, onClose, onSave, onReplace, onRemoveProduct, onDelete }: ItemEditDialogProps) {
  return (
    <Dialog open={open && !!item} onClose={onClose} title="Modifier l’article" size="md">
      {item && <EditForm key={item.id} item={item} focus={focus} onClose={onClose} onSave={onSave} onReplace={onReplace} onRemoveProduct={onRemoveProduct} onDelete={onDelete} />}
    </Dialog>
  );
}

function EditForm({ item, focus, onClose, onSave, onReplace, onRemoveProduct, onDelete }: Omit<ItemEditDialogProps, 'open' | 'item'> & { item: ShoppingItemDto }) {
  const ref = useReference();
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [label, setLabel] = useState(item.label);
  const [quantityText, setQuantityText] = useState(item.quantityText ?? '');
  const [packages, setPackages] = useState(item.packages);
  const [note, setNote] = useState(item.note ?? '');
  const [rayon, setRayon] = useState<RayonCode>(item.rayon);
  const [isFood, setIsFood] = useState(item.isFood);
  const labelError = !label.trim() ? 'Le libellé est obligatoire.' : null;

  useEffect(() => {
    if (focus !== 'note') return;
    const t = window.setTimeout(() => noteRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [focus]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (labelError) return;
    const patch: UpdateShoppingItemRequest = {};
    const nextLabel = normalizeLabel(label).slice(0, 120);
    if (nextLabel !== item.label) patch.label = nextLabel;
    const q = quantityText.trim() || null;
    if (q !== (item.quantityText ?? null)) patch.quantityText = q ? q.slice(0, 80) : null;
    if (packages !== item.packages) patch.packages = packages;
    const n = note.trim() || null;
    if (n !== (item.note ?? null)) patch.note = n ? n.slice(0, 300) : null;
    if (rayon !== item.rayon) patch.rayon = rayon;
    if (isFood !== item.isFood) patch.isFood = isFood;
    if (Object.keys(patch).length) onSave(item, patch);
    onClose();
  };

  const rayons = ref.data?.rayons ?? [];
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
        <ProductThumb product={item.product ?? { label: item.label, imageUrl: null, rayon: item.rayon }} size="md" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold tracking-wide text-ink-soft uppercase">{item.product ? 'Produit choisi' : 'Aucun produit du catalogue'}</p>
          <p className="line-clamp-2 text-[15px] font-semibold text-ink">{item.product?.label ?? 'Prix inconnu tant qu’aucun produit n’est associé.'}</p>
          {item.product && <Price cents={item.priceCents} size="sm" empty="Prix ?" />}
          {item.product && <QualityBadges quality={item.product.quality} size="xs" className="mt-1" />}
          {item.product && item.choiceReason && (
            <p className="mt-1 flex items-start gap-1 text-[12px] leading-snug text-ink-soft">
              <Scale className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{item.choiceReason}</span>
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="soft" tone="blueberry" size="sm" leftIcon={<Replace />} onClick={() => onReplace(item)}>
          {item.product ? 'Remplacer le produit' : 'Choisir un produit'}
        </Button>
        {item.product && (
          <Button type="button" variant="ghost" size="sm" leftIcon={<Unlink />} onClick={() => onRemoveProduct(item)}>
            Retirer le produit
          </Button>
        )}
      </div>

      <Field label="Libellé" required error={labelError ?? undefined}>
        <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} autoComplete="off" data-autofocus={focus === 'note' ? undefined : 'true'} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <Field label="Quantité" optional hint={item.source === 'menu' ? 'Remplace le texte calculé depuis le menu.' : 'Ex. « 2 kg », « grand format ».'}>
          <Input value={quantityText} onChange={(e) => setQuantityText(e.target.value)} maxLength={80} placeholder="—" autoComplete="off" />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-ink">
            Paquets
          </span>
          <NumberStepper value={packages} onChange={setPackages} min={1} max={99} aria-label="Nombre de paquets" />
        </div>
      </div>
      <Field label="Note" optional hint="Visible sur la liste, en magasin et dans l’export.">
        <Textarea ref={noteRef} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} placeholder="Ex. prendre le format familial, marque habituelle…" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
        <Field label="Rayon">
          <Select value={rayon} onChange={(e) => setRayon(e.target.value as RayonCode)} options={rayons.map((r) => ({ value: r.code, label: `${r.emoji} ${r.label}` }))} />
        </Field>
        <Switch checked={isFood} onChange={setIsFood} label="Article alimentaire" description="Compté dans le budget alimentaire." />
      </div>

      <div className="mt-2 flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:items-center">
        <Button type="button" variant="ghost" className="text-danger-ink sm:mr-auto" leftIcon={<Trash2 />} onClick={() => onDelete(item)}>
          Supprimer
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Annuler
        </Button>
        <Button type="submit" tone="basil" disabled={!!labelError}>
          Enregistrer
        </Button>
      </div>
    </form>
  );
}
