import { useId, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import { Info, Mic, Plus, Trash2 } from 'lucide-react';
import type { PantryItemDto, PantryItemInput, PantryLocation, PantryParseResponse } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useParsePantry, usePantry, useQuickAddPantry } from '@/api/queries/pantry';
import { DictationDialog } from '@/components/voice/DictationDialog';
import { Button, Checkbox, Dialog, FoodVisual, IconButton, Input, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { daysBetween, formatDateFr, NBSP, pluralize, todayIso } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { CountdownPill } from './PantryItemCard';
import { defaultExpiryKind, LOCATIONS, matchUndatedPantryItems, quantityText } from './utils';

/** Exemples proposés dans la fenêtre de dictée. */
export const DICTATION_EXAMPLES = [
  'Les yaourts périment le 5, le poulet à consommer avant mardi, le jambon jeudi',
  '6 œufs dans une semaine, la crème fraîche demain, un paquet de lardons DLC 08/01',
  'Au congélateur : des épinards fin février ; au placard : les pâtes DDM 12/2027',
];

interface DraftRow extends PantryItemInput {
  key: string;
  /** L'utilisateur préfère créer un nouvel article plutôt que dater celui déjà au placard. */
  createNew?: boolean;
}

let rowSeq = 0;
const toRows = (items: PantryItemInput[]): DraftRow[] => items.map((i) => ({ ...i, key: `r${++rowSeq}` }));

export interface PantryQuickAddProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Saisie rapide des DLC : dictée (ou texte) → POST /pantry/parse → aperçu éditable
 * (libellé, date, emplacement, type, suppression d'une ligne) → « Tout ajouter » (POST /pantry/bulk).
 * Une ligne datée qui correspond à un article déjà au placard SANS date (produits rangés à la fin des
 * courses) date cet article (PATCH /pantry/:id) au lieu d'en créer un second, sauf avis contraire.
 */
export function PantryQuickAdd({ open, onClose }: PantryQuickAddProps) {
  const parse = useParsePantry();
  const quick = useQuickAddPantry();
  const pantry = usePantry({}, { enabled: open });
  const [phase, setPhase] = useState<'dictate' | 'review'>('dictate');
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [meta, setMeta] = useState<Pick<PantryParseResponse, 'transcript' | 'source' | 'notice'> | null>(null);
  const matches = useMemo(() => matchUndatedPantryItems(rows, pantry.data ?? []), [rows, pantry.data]);

  // Chaque ouverture repart de la dictée, sans brouillon.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPhase('dictate');
      setRows([]);
      setMeta(null);
    }
  }

  const onSubmit = async (input: { audio?: Blob; text?: string }) => {
    const res = await parse.mutateAsync(input);
    if (!res.items.length) {
      throw new Error('Aucun produit reconnu. Essayez par exemple\u00A0: «\u00A0les yaourts périment le 5, le jambon jeudi\u00A0».');
    }
    setRows((prev) => [...prev, ...toRows(res.items)]);
    setMeta((prev) => ({
      transcript: prev?.transcript ? `${prev.transcript} ${res.transcript}`.trim() : res.transcript,
      source: res.source === 'rules' || prev?.source === 'rules' ? 'rules' : res.source,
      notice: res.notice ?? prev?.notice ?? null,
    }));
    setPhase('review');
  };

  const addAll = async () => {
    const valid = rows.map((r) => ({ ...r, label: r.label.replace(/\s+/g, ' ').trim() })).filter((r) => r.label);
    const dates: { rowKey: string; id: string; patch: { expiryDate: string; expiryKind: 'dlc' | 'ddm'; location: PantryLocation } }[] = [];
    const items: PantryItemInput[] = [];
    for (const r of valid) {
      const match = r.createNew ? undefined : matches.get(r.key);
      if (match && r.expiryDate) {
        const location = r.location ?? match.location;
        dates.push({ rowKey: r.key, id: match.id, patch: { expiryDate: r.expiryDate, expiryKind: r.expiryKind ?? defaultExpiryKind(location), location } });
        continue;
      }
      const { key: _key, dateText: _dateText, createNew: _createNew, ...item } = r;
      items.push({
        ...item,
        expiryDate: item.expiryDate || null,
        expiryKind: item.expiryDate ? (item.expiryKind ?? defaultExpiryKind(item.location ?? 'frigo')) : null,
      });
    }
    if (!dates.length && !items.length) return;
    const doneRows = new Set<string>();
    try {
      const res = await quick.mutateAsync({
        dates: dates.map(({ id, patch }) => ({ id, patch })),
        items,
        onDated: (id) => {
          const d = dates.find((x) => x.id === id);
          if (d) doneRows.add(d.rowKey);
        },
      });
      const parts = [
        res.dated.length ? pluralize(res.dated.length, 'date ajoutée', 'dates ajoutées') : '',
        res.created.length ? pluralize(res.created.length, 'article ajouté', 'articles ajoutés') : '',
      ].filter(Boolean);
      toast.success(`${parts.join(', ')} au placard.`);
      onClose();
    } catch (err) {
      // Les dates déjà enregistrées ne sont pas renvoyées au prochain essai.
      if (doneRows.size) setRows((list) => list.filter((r) => !doneRows.has(r.key)));
      toast.error(errorMessage(err));
    }
  };

  const closeDictation = () => {
    // Fermer la dictée après un premier passage ramène à l'aperçu (rien n'est perdu).
    if (rows.length) setPhase('review');
    else onClose();
  };

  return (
    <>
      <DictationDialog
        open={open && phase === 'dictate'}
        onClose={closeDictation}
        title={rows.length ? 'Dicter la suite' : 'Dicter mes dates'}
        hint="Dites chaque produit avec sa date limite, comme vous la lisez sur l’emballage. « Le 5 », « mardi », « dans 3 jours » : Kourses calcule la date."
        examples={DICTATION_EXAMPLES}
        onSubmit={onSubmit}
        busy={parse.isPending}
      />
      <ReviewDialog
        open={open && phase === 'review'}
        rows={rows}
        setRows={setRows}
        matches={matches}
        meta={meta}
        busy={quick.isPending}
        onAddMore={() => setPhase('dictate')}
        onCancel={onClose}
        onConfirm={addAll}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Aperçu éditable
// ---------------------------------------------------------------------------

interface ReviewDialogProps {
  open: boolean;
  rows: DraftRow[];
  setRows: (update: (rows: DraftRow[]) => DraftRow[]) => void;
  /** Article sans date déjà au placard auquel chaque ligne se rapporte (par clé de ligne). */
  matches: Map<string, PantryItemDto>;
  meta: Pick<PantryParseResponse, 'transcript' | 'source' | 'notice'> | null;
  busy: boolean;
  onAddMore: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

function ReviewDialog({ open, rows, setRows, matches, meta, busy, onAddMore, onCancel, onConfirm }: ReviewDialogProps) {
  const valid = rows.filter((r) => r.label.trim()).length;
  const patch = (key: string, p: Partial<DraftRow>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const remove = (key: string) => setRows((list) => list.filter((r) => r.key !== key));

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Vérifiez avant d’ajouter"
      description={
        meta?.transcript ? (
          <span className="line-clamp-2 italic" title={meta.transcript}>
            «{NBSP}{meta.transcript}{NBSP}»
          </span>
        ) : undefined
      }
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Annuler
          </Button>
          <Button leftIcon={<Plus />} onClick={onConfirm} loading={busy} disabled={!valid}>
            {valid ? `Tout ajouter (${valid})` : 'Tout ajouter'}
          </Button>
        </>
      }
    >
      {meta?.notice && (
        <p className="mb-4 flex items-start gap-2 rounded-2xl bg-blueberry-soft px-4 py-3 text-sm text-blueberry-ink">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{meta.notice}</span>
        </p>
      )}
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl bg-surface-2 px-4 py-8 text-center">
          <span className="text-4xl" aria-hidden="true">
            🧺
          </span>
          <p className="text-sm text-ink-soft">Toutes les lignes ont été retirées.</p>
          <Button variant="outline" leftIcon={<Mic />} onClick={onAddMore}>
            Dicter à nouveau
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Articles à ajouter">
          <AnimatePresence initial={false}>
            {rows.map((row, i) => (
              <motion.li key={row.key} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0, marginTop: -12 }} transition={{ duration: 0.18 }}>
                <ReviewRow row={row} index={i} match={matches.get(row.key)} onChange={(p) => patch(row.key, p)} onRemove={() => remove(row.key)} />
              </motion.li>
            ))}
          </AnimatePresence>
          <li>
            <button
              type="button"
              onClick={onAddMore}
              disabled={busy}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-line-strong px-4 text-sm font-semibold text-ink-soft transition-colors hover:border-tomato/40 hover:bg-tomato-soft/40 hover:text-tomato-ink disabled:opacity-50"
            >
              <Mic className="size-4" aria-hidden="true" />
              Dicter d’autres produits
            </button>
          </li>
        </ul>
      )}
    </Dialog>
  );
}

function ReviewRow({ row, index, match, onChange, onRemove }: { row: DraftRow; index: number; match?: PantryItemDto; onChange: (p: Partial<DraftRow>) => void; onRemove: () => void }) {
  const uid = useId().replace(/:/g, '');
  const today = todayIso();
  const daysLeft = row.expiryDate ? daysBetween(today, row.expiryDate) : null;
  const qty = quantityText({ quantity: row.quantity ?? null, unit: row.unit ?? null });
  const location = row.location ?? 'frigo';
  const kind = row.expiryKind ?? defaultExpiryKind(location);
  const name = row.label.trim() || `article ${index + 1}`;

  return (
    <div className={cn('rounded-3xl border bg-surface p-3 sm:p-4', row.label.trim() ? 'border-line' : 'border-danger/50')}>
      <div className="flex items-center gap-3">
        <div className="size-12 shrink-0 overflow-hidden rounded-2xl">
          <FoodVisual seed={row.label || 'article'} emoji={foodEmojiFor(row.label, '🥡')} size="fill" decorations={false} />
        </div>
        <div className="min-w-0 flex-1">
          <label htmlFor={`${uid}-label`} className="sr-only">
            Produit
          </label>
          <Input id={`${uid}-label`} value={row.label} onChange={(e) => onChange({ label: e.target.value })} aria-invalid={!row.label.trim() || undefined} maxLength={120} placeholder="Nom du produit" />
        </div>
        <IconButton aria-label={`Retirer ${name}`} icon={<Trash2 />} variant="danger" onClick={onRemove} />
      </div>
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)]">
        <div>
          <label htmlFor={`${uid}-date`} className="sr-only">
            Date limite de {name}
          </label>
          <Input id={`${uid}-date`} type="date" value={row.expiryDate ?? ''} onChange={(e) => onChange({ expiryDate: e.target.value || null })} />
        </div>
        <div>
          <label htmlFor={`${uid}-loc`} className="sr-only">
            Emplacement de {name}
          </label>
          <Select
            id={`${uid}-loc`}
            value={location}
            onChange={(e) => {
              const next = e.target.value as PantryLocation;
              onChange({ location: next, expiryKind: row.expiryKind && row.expiryKind !== defaultExpiryKind(location) ? row.expiryKind : defaultExpiryKind(next) });
            }}
            options={LOCATIONS.map((l) => ({ value: l.value, label: `${l.emoji} ${l.short}` }))}
          />
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-soft">
          {row.expiryDate ? (
            <>
              <CountdownPill daysLeft={daysLeft} />
              <span>{`${formatDateFr(row.expiryDate, 'weekday')} ${formatDateFr(row.expiryDate, 'short')}`}</span>
            </>
          ) : (
            <span className="font-medium text-saffron-ink">Pas de date comprise{NBSP}: ajoutez-la si besoin.</span>
          )}
          {row.dateText && <span className="text-ink-faint">compris «{NBSP}{row.dateText}{NBSP}»</span>}
          {qty && <span>· {qty}</span>}
        </p>
        <div role="radiogroup" aria-label={`Type de date de ${name}`} className="inline-flex h-11 shrink-0 items-center rounded-full bg-surface-3/80 p-1">
          {(['dlc', 'ddm'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              disabled={!row.expiryDate}
              onClick={() => onChange({ expiryKind: k })}
              className={cn(
                'h-9 min-w-12 rounded-full px-2.5 text-xs font-bold transition-colors disabled:opacity-40',
                kind === k && row.expiryDate ? 'bg-surface text-ink shadow-soft dark:bg-surface-3' : 'text-ink-soft hover:text-ink',
              )}
            >
              {k.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      {match && row.expiryDate && (
        <Checkbox
          className="mt-2"
          checked={!row.createNew}
          onChange={(v) => onChange({ createNew: !v })}
          label={`Dater «${NBSP}${match.label}${quantityText(match) ? ` (${quantityText(match)})` : ''}${NBSP}», déjà au placard`}
          description={row.createNew ? 'Un nouvel article sera ajouté à côté.' : 'Pas de doublon : la date est ajoutée à l’article rangé sans date.'}
        />
      )}
    </div>
  );
}
