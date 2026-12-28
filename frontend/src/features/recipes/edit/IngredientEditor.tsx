import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Reorder, useDragControls } from 'motion/react';
import { ClipboardPaste, GripVertical, Plus, Trash2 } from 'lucide-react';
import type { UnitCode } from '@shared/api-types';
import { Button, Dialog, Field, IconButton, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { UNIT_OPTIONS } from '../constants';
import { emptyIngredient, rowsFromLines, type IngredientRow } from '../form';
import { guessPantryStaple, parseIngredientLine, splitIngredientText } from '../ingredientText';
import { DENSE_FIELD, SOFT_FIELD, toggleChipClass } from './styles';

export interface IngredientEditorProps {
  rows: IngredientRow[];
  onChange: (rows: IngredientRow[]) => void;
  errors?: Record<string, string>;
  servings: number;
}

/** Quantité (nombre) → texte de saisie. */
function qtyText(q: number | null): string {
  return q === null ? '' : String(q).replace('.', ',');
}

/**
 * Éditeur d'ingrédients : lignes quantité + unité + nom + précision, options « base » et
 * « facultatif », réordonnancement (poignée ou flèches du clavier), collage de plusieurs lignes
 * (« 200 g de penne ») transformées automatiquement.
 */
export function IngredientEditor({ rows, onChange, errors, servings }: IngredientEditorProps) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [focusUid, setFocusUid] = useState<string | null>(null);
  const filled = rows.filter((r) => r.name.trim()).length;
  const pasteLines = splitIngredientText(pasteText);

  const update = (uid: string, patch: Partial<IngredientRow>) => onChange(rows.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  const remove = (uid: string) => {
    const next = rows.filter((r) => r.uid !== uid);
    onChange(next.length ? next : [emptyIngredient()]);
  };
  const move = (uid: string, delta: number) => {
    const i = rows.findIndex((r) => r.uid === uid);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const addAfter = (uid?: string) => {
    const row = emptyIngredient();
    const i = uid ? rows.findIndex((r) => r.uid === uid) : rows.length - 1;
    const next = [...rows];
    next.splice(i + 1, 0, row);
    onChange(next);
    setFocusUid(row.uid);
  };
  /** Remplace la ligne `uid` (si vide) par les lignes lues dans le texte, ou les insère après. */
  const insertLines = (uid: string | null, lines: string[]) => {
    const parsed = rowsFromLines(lines);
    if (!parsed.length) return;
    const i = uid ? rows.findIndex((r) => r.uid === uid) : -1;
    const target = i >= 0 ? rows[i] : null;
    const targetEmpty = !!target && !target.name.trim() && !target.quantity.trim();
    const base = rows.filter((r) => r.name.trim() || r.quantity.trim() || r.uid === uid);
    let next: IngredientRow[];
    if (i < 0) next = [...base, ...parsed];
    else {
      const at = base.findIndex((r) => r.uid === uid);
      next = [...base.slice(0, targetEmpty ? at : at + 1), ...parsed, ...base.slice(at + 1)];
    }
    onChange(next);
  };

  return (
    <div>
      <p className="mb-3 text-[13px] text-ink-soft">
        Quantités pour {servings}
        {NBSP}
        {plural(servings, 'portion')}. Astuce{NBSP}: collez une liste entière («{NBSP}200 g de penne{NBSP}», une par ligne), elle est découpée automatiquement.
      </p>
      <Reorder.Group axis="y" values={rows} onReorder={onChange} as="ol" className="space-y-2">
        {rows.map((row, index) => (
          <IngredientRowEditor
            key={row.uid}
            row={row}
            index={index}
            count={rows.length}
            error={errors?.[row.uid]}
            autoFocus={focusUid === row.uid}
            onFocused={() => setFocusUid(null)}
            onChange={(patch) => update(row.uid, patch)}
            onRemove={() => remove(row.uid)}
            onMove={(d) => move(row.uid, d)}
            onEnter={() => addAfter(row.uid)}
            onPasteLines={(lines) => insertLines(row.uid, lines)}
          />
        ))}
      </Reorder.Group>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="soft" size="sm" leftIcon={<Plus />} onClick={() => addAfter()}>
          Ajouter un ingrédient
        </Button>
        <Button variant="ghost" size="sm" leftIcon={<ClipboardPaste />} onClick={() => setPasteOpen(true)}>
          Coller une liste
        </Button>
        <span className="ml-auto text-[12.5px] font-semibold text-ink-soft">
          {filled}
          {NBSP}
          {plural(filled, 'ingrédient')}
        </span>
      </div>

      <Dialog
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="Coller une liste d’ingrédients"
        description={'Une ligne par ingrédient\u00A0: quantité, unité puis nom. Les intitulés comme «\u00A0Ingrédients\u00A0» sont ignorés.'}
        emoji="📋"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPasteOpen(false)}>
              Annuler
            </Button>
            <Button
              disabled={!pasteLines.length}
              onClick={() => {
                insertLines(null, pasteLines);
                setPasteText('');
                setPasteOpen(false);
              }}
            >
              {pasteLines.length ? `Ajouter ${pasteLines.length}${NBSP}${plural(pasteLines.length, 'ingrédient')}` : 'Ajouter'}
            </Button>
          </>
        }
      >
        <Field label="Ingrédients">
          <Textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={7}
            placeholder={'400 g de penne\n2 gousses d’ail\n1 c. à soupe d’huile d’olive\n1 pincée de sel'}
            data-autofocus
          />
        </Field>
        {pasteText.trim() && (
          <ul className="mt-4 space-y-1.5" aria-label="Aperçu">
            {pasteLines
              .slice(0, 12)
              .map((line, i) => {
                const p = parseIngredientLine(line);
                const unit = UNIT_OPTIONS.find((u) => u.value === (p.unit ?? ''));
                return (
                  <li key={i} className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                    <span className="tabular w-24 shrink-0 font-semibold text-ink">
                      {p.quantity !== null ? qtyText(p.quantity) : '—'} {p.unit ? unit?.label : ''}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ink">{p.name || <em className="text-ink-faint">illisible</em>}</span>
                    {p.optional && <span className="text-xs font-semibold text-blueberry-ink">facultatif</span>}
                  </li>
                );
              })}
          </ul>
        )}
      </Dialog>
    </div>
  );
}

interface RowEditorProps {
  row: IngredientRow;
  index: number;
  count: number;
  error?: string;
  autoFocus: boolean;
  onFocused: () => void;
  onChange: (patch: Partial<IngredientRow>) => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
  onEnter: () => void;
  onPasteLines: (lines: string[]) => void;
}

function IngredientRowEditor({ row, index, count, error, autoFocus, onFocused, onChange, onRemove, onMove, onEnter, onPasteLines }: RowEditorProps) {
  const controls = useDragControls();
  const nameRef = useRef<HTMLInputElement>(null);
  const staple = row.pantryStaple ?? guessPantryStaple(row.name);
  const n = index + 1;
  const noteRef = useRef<HTMLInputElement>(null);
  const [noteOpen, setNoteOpenState] = useState(() => !!row.note.trim());
  const setNoteOpen = (open: boolean) => {
    setNoteOpenState(open);
    if (open) window.setTimeout(() => noteRef.current?.focus(), 20);
  };
  const showNote = noteOpen || !!row.note.trim();

  useEffect(() => {
    if (autoFocus) {
      nameRef.current?.focus();
      onFocused();
    }
  }, [autoFocus, onFocused]);

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    const lines = splitIngredientText(text);
    if (lines.length >= 2) {
      e.preventDefault();
      onPasteLines(lines);
    }
  };

  /** « 200 g de penne » tapé dans le nom : quantité et unité extraites à la sortie du champ. */
  const splitNameIfNeeded = () => {
    if (row.quantity.trim() || !/^\s*(\d|[½¼¾]|une?\s|deux\s|trois\s|quatre\s|cinq\s|six\s|dix\s|douze\s)/i.test(row.name)) return;
    const p = parseIngredientLine(row.name);
    if (!p.name || p.quantity === null) return;
    onChange({ name: p.name, quantity: qtyText(p.quantity), unit: p.unit ?? row.unit, note: row.note || p.note || '', optional: row.optional || p.optional, touched: true });
  };

  const onKeyDownName = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      splitNameIfNeeded();
      onEnter();
    }
  };

  return (
    <Reorder.Item
      value={row}
      as="li"
      dragListener={false}
      dragControls={controls}
      className={cn('relative rounded-2xl border bg-surface p-2 shadow-soft', error ? 'border-danger/50' : 'border-line/70')}
      whileDrag={{ scale: 1.02, boxShadow: 'var(--shadow-lift)', zIndex: 5 }}
    >
      <div className="flex items-start gap-1.5">
        <button
          type="button"
          aria-label={`Déplacer l’ingrédient ${n} (flèches haut et bas)`}
          title="Glisser pour déplacer"
          onPointerDown={(e) => {
            e.preventDefault();
            controls.start(e);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' && index > 0) {
              e.preventDefault();
              onMove(-1);
            } else if (e.key === 'ArrowDown' && index < count - 1) {
              e.preventDefault();
              onMove(1);
            }
          }}
          className="mt-1 inline-flex h-10 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-ink-faint transition-colors hover:bg-surface-2 hover:text-ink active:cursor-grabbing"
        >
          <GripVertical className="size-[18px]" aria-hidden="true" />
        </button>
        <div className="grid min-w-0 flex-1 grid-cols-[4.75rem_minmax(0,1fr)_auto] gap-1.5 sm:grid-cols-[4.75rem_8.25rem_minmax(0,1fr)_auto]">
          <input
            value={row.quantity}
            onChange={(e) => onChange({ quantity: e.target.value, touched: true })}
            inputMode="decimal"
            placeholder="Qté"
            aria-label={`Quantité de l’ingrédient ${n}`}
            aria-invalid={error ? true : undefined}
            className={cn(DENSE_FIELD, 'tabular h-11 w-full px-3 text-center')}
          />
          <select
            value={row.unit}
            onChange={(e) => onChange({ unit: e.target.value as UnitCode | '', touched: true })}
            aria-label={`Unité de l’ingrédient ${n}`}
            className={cn(DENSE_FIELD, 'h-11 w-full appearance-none bg-[length:16px] bg-[right_0.6rem_center] bg-no-repeat pr-7 pl-3')}
            style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%239a8b7f' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}
          >
            {UNIT_OPTIONS.map((u) => (
              <option key={u.value} value={u.value}>
                {u.value === '' && !row.quantity.trim() ? '—' : u.label}
              </option>
            ))}
          </select>
          <IconButton aria-label={`Supprimer l’ingrédient ${n}`} icon={<Trash2 />} variant="danger" size="sm" onClick={onRemove} className="mt-1 justify-self-end sm:order-4" />
          <input
            ref={nameRef}
            value={row.name}
            onChange={(e) => onChange({ name: e.target.value, touched: true })}
            onBlur={splitNameIfNeeded}
            onPaste={onPaste}
            onKeyDown={onKeyDownName}
            placeholder={index === 0 ? 'Ingrédient (ex. penne)' : 'Ingrédient'}
            aria-label={`Nom de l’ingrédient ${n}`}
            aria-invalid={error ? true : undefined}
            enterKeyHint="next"
            autoCapitalize="none"
            className={cn(DENSE_FIELD, 'col-span-3 h-11 w-full px-3 font-medium sm:order-3 sm:col-span-1')}
          />
          <div className="col-span-3 flex min-w-0 flex-wrap items-center gap-1.5 sm:order-5 sm:col-span-4">
            {showNote ? (
              <input
                ref={noteRef}
                value={row.note}
                onChange={(e) => onChange({ note: e.target.value.slice(0, 200) })}
                onBlur={() => {
                  if (!row.note.trim()) setNoteOpen(false);
                }}
                placeholder="Précision (émincé, en dés…)"
                aria-label={`Précision sur l’ingrédient ${n}`}
                className={cn(SOFT_FIELD, 'h-8 min-w-[10rem] flex-1 px-2.5')}
              />
            ) : (
              <button type="button" onClick={() => setNoteOpen(true)} className={toggleChipClass(false)}>
                <Plus className="size-3.5" aria-hidden="true" />
                Précision
              </button>
            )}
            <button type="button" aria-pressed={staple} onClick={() => onChange({ pantryStaple: !staple })} className={toggleChipClass(staple)} title={'Produit de base qu’on a toujours (sel, huile, épices…)\u00A0: pas ajouté aux courses par défaut'}>
              <span aria-hidden="true">🧂</span>Base
            </button>
            <button type="button" aria-pressed={row.optional} onClick={() => onChange({ optional: !row.optional })} className={toggleChipClass(row.optional, 'blueberry')}>
              <span aria-hidden="true">✨</span>Facultatif
            </button>
          </div>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-1.5 pl-9 text-[13px] font-medium text-danger-ink">
          {error}
        </p>
      )}
    </Reorder.Item>
  );
}
