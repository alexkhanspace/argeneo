import { useState, type FormEvent } from 'react';
import { PackageSearch, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { ProductSummary, RecurringItemDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useCreateRecurring, useDeleteRecurring, useRecurring, useUpdateRecurring } from '@/api/queries/shopping';
import { ProductPicker } from '@/components/catalog/ProductPicker';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { Button, Dialog, EmptyState, Field, IconButton, Input, NumberStepper, Skeleton, Switch, useConfirm } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatWeekRange, mondayOf, NBSP, plural, todayIso } from '@/lib/format';

export interface RecurringDialogProps {
  open: boolean;
  onClose: () => void;
}

function frequencyText(n: number): string {
  if (n === 1) return 'Chaque semaine';
  if (n === 2) return 'Toutes les deux semaines';
  if (n === 4) return 'Tous les mois environ';
  return `Toutes les ${n}${NBSP}semaines`;
}

function nextDueText(r: RecurringItemDto): string {
  if (!r.active || !r.nextDueWeek) return 'En pause';
  const thisWeek = mondayOf(todayIso());
  if (r.nextDueWeek <= thisWeek) return 'Ajouté à la prochaine génération';
  return `Prochain ajout : semaine du ${formatWeekRange(r.nextDueWeek)}`;
}

/** Articles récurrents (papier toilette toutes les 2 semaines, lessive tous les mois…). */
export function RecurringDialog({ open, onClose }: RecurringDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Articles récurrents"
      description="Ajoutés automatiquement à la liste quand vous la générez depuis la semaine."
      emoji="🔁"
      size="lg"
    >
      {open && <RecurringBody />}
    </Dialog>
  );
}

function RecurringBody() {
  const recurring = useRecurring();
  const create = useCreateRecurring();
  const update = useUpdateRecurring();
  const remove = useDeleteRecurring();
  const confirm = useConfirm();
  const [label, setLabel] = useState('');
  const [product, setProduct] = useState<ProductSummary | null>(null);
  const [every, setEvery] = useState(2);
  const [packages, setPackages] = useState(1);
  const [pickerOpen, setPickerOpen] = useState(false);
  const trimmed = label.replace(/\s+/g, ' ').trim();
  const canAdd = !!product || !!trimmed;

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!canAdd) return;
    create.mutate(
      { label: trimmed || product?.label || '', productId: product?.id ?? null, everyNWeeks: every, packages, active: true },
      {
        onSuccess: (r) => {
          toast.success(`« ${r.label} » : ${frequencyText(r.everyNWeeks).toLowerCase()}.`);
          setLabel('');
          setProduct(null);
          setPackages(1);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const patch = (r: RecurringItemDto, p: Parameters<typeof update.mutate>[0]['patch']) =>
    update.mutate({ id: r.id, patch: p }, { onError: (err) => toast.error(errorMessage(err)) });

  const del = async (r: RecurringItemDto) => {
    const ok = await confirm({ title: `Supprimer « ${r.label} » ?`, description: 'Il ne sera plus ajouté automatiquement. Les lignes déjà sur une liste restent.', confirmLabel: 'Supprimer' });
    if (ok) remove.mutate(r.id, { onError: (err) => toast.error(errorMessage(err)) });
  };

  const items = recurring.data ?? [];

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={add} className="rounded-3xl border border-aubergine/20 bg-aubergine-soft/50 p-4">
        <p className="mb-3 font-display text-lg font-semibold text-ink">Nouvel article récurrent</p>
        {product ? (
          <div className="mb-3 flex items-center gap-3 rounded-2xl bg-surface p-2.5">
            <ProductThumb product={product} size="sm" />
            <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">{product.label}</p>
            <IconButton aria-label="Retirer le produit choisi" icon={<X />} size="sm" onClick={() => setProduct(null)} />
          </div>
        ) : (
          <Field label="Article" className="mb-3">
            <div className="flex gap-2">
              <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Papier toilette, lessive, café…" maxLength={120} autoComplete="off" className="flex-1" />
              <IconButton aria-label="Choisir dans le catalogue" icon={<PackageSearch />} variant="soft" tone="blueberry" onClick={() => setPickerOpen(true)} />
            </div>
          </Field>
        )}
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-ink">Fréquence</span>
            <NumberStepper value={every} onChange={setEvery} min={1} max={52} aria-label="Fréquence en semaines" suffix={(n) => plural(n, 'semaine', 'semaines')} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-ink">Quantité</span>
            <NumberStepper value={packages} onChange={setPackages} min={1} max={99} aria-label="Nombre de paquets" suffix={(n) => plural(n, 'paquet', 'paquets')} />
          </div>
          <Button type="submit" tone="aubergine" leftIcon={<Plus />} disabled={!canAdd} loading={create.isPending} className="ml-auto">
            Ajouter
          </Button>
        </div>
        <p className="mt-2 text-[13px] text-ink-soft">{frequencyText(every)}.</p>
      </form>

      {recurring.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Chargement des articles récurrents">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full rounded-3xl" />
          ))}
        </div>
      ) : recurring.isError ? (
        <EmptyState
          size="sm"
          emoji="📡"
          title="Articles récurrents injoignables"
          description={errorMessage(recurring.error)}
          action={
            <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void recurring.refetch()}>
              Réessayer
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState size="sm" emoji="🧻" stickers={['🧴', '☕']} tone="aubergine" title="Aucun article récurrent" description="Papier toilette toutes les deux semaines, lessive tous les mois… Kourses s’en souvient pour vous." />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((r) => (
            <li key={r.id} className={cn('rounded-3xl border border-line bg-surface p-3 transition-opacity sm:p-4', !r.active && 'opacity-70')}>
              <div className="flex items-center gap-3">
                <ProductThumb product={r.product ?? { label: r.label, imageUrl: null, rayon: r.rayon }} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-ink">{r.label}</p>
                  <p className="truncate text-[13px] text-ink-soft">{frequencyText(r.everyNWeeks)}</p>
                  <p className={cn('truncate text-[13px]', r.active ? 'text-aubergine-ink' : 'text-ink-faint')}>{nextDueText(r)}</p>
                </div>
                <Switch checked={r.active} onChange={(v) => patch(r, { active: v })} aria-label={r.active ? `Mettre « ${r.label} » en pause` : `Réactiver « ${r.label} »`} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 sm:pl-[52px]">
                <NumberStepper size="sm" value={r.everyNWeeks} min={1} max={52} onChange={(n) => patch(r, { everyNWeeks: n })} aria-label={`Fréquence de « ${r.label} » en semaines`} suffix="sem." />
                <NumberStepper size="sm" value={r.packages} min={1} max={99} onChange={(n) => patch(r, { packages: n })} aria-label={`Paquets de « ${r.label} »`} suffix={(n) => plural(n, 'paquet', 'paquets')} />
                <IconButton aria-label={`Supprimer « ${r.label} »`} icon={<Trash2 />} variant="danger" size="sm" className="ml-auto" onClick={() => void del(r)} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <ProductPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        initialQuery={trimmed}
        title="Article récurrent"
        onPick={(p) => {
          setProduct(p);
          setLabel('');
        }}
      />
    </div>
  );
}
