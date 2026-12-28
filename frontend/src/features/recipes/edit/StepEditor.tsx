import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { Reorder, useDragControls } from 'motion/react';
import { GripVertical, Plus, Timer, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import { emptyStep, type StepRow } from '../form';
import { splitSteps } from '../stepText';
import { DENSE_FIELD } from './styles';

export interface StepEditorProps {
  rows: StepRow[];
  onChange: (rows: StepRow[]) => void;
  errors?: Record<string, string>;
}

/** Éditeur d'étapes : ajout, suppression, réordonnancement, durée facultative, collage de plusieurs étapes. */
export function StepEditor({ rows, onChange, errors }: StepEditorProps) {
  const [focusUid, setFocusUid] = useState<string | null>(null);
  const add = () => {
    const row = emptyStep();
    onChange([...rows, row]);
    setFocusUid(row.uid);
  };
  const update = (uid: string, patch: Partial<StepRow>) => onChange(rows.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  const remove = (uid: string) => {
    const next = rows.filter((r) => r.uid !== uid);
    onChange(next.length ? next : [emptyStep()]);
  };
  const move = (uid: string, delta: number) => {
    const i = rows.findIndex((r) => r.uid === uid);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const pasteMany = (uid: string, parts: string[]) => {
    const i = rows.findIndex((r) => r.uid === uid);
    const target = rows[i];
    const created = parts.map((t) => emptyStep(t));
    const next = [...rows];
    if (target && !target.text.trim()) next.splice(i, 1, ...created);
    else next.splice(i + 1, 0, ...created);
    onChange(next);
  };
  const filled = rows.filter((r) => r.text.trim()).length;

  return (
    <div>
      <Reorder.Group axis="y" values={rows} onReorder={onChange} as="ol" className="space-y-2.5">
        {rows.map((row, index) => (
          <StepRowEditor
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
            onPasteMany={(parts) => pasteMany(row.uid, parts)}
          />
        ))}
      </Reorder.Group>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="soft" size="sm" leftIcon={<Plus />} onClick={add}>
          Ajouter une étape
        </Button>
        <span className="ml-auto text-[12.5px] font-semibold text-ink-soft">
          {filled}
          {NBSP}
          {plural(filled, 'étape')}
        </span>
      </div>
    </div>
  );
}

interface StepRowEditorProps {
  row: StepRow;
  index: number;
  count: number;
  error?: string;
  autoFocus: boolean;
  onFocused: () => void;
  onChange: (patch: Partial<StepRow>) => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
  onPasteMany: (parts: string[]) => void;
}

function StepRowEditor({ row, index, count, error, autoFocus, onFocused, onChange, onRemove, onMove, onPasteMany }: StepRowEditorProps) {
  const controls = useDragControls();
  const ref = useRef<HTMLTextAreaElement>(null);
  const n = index + 1;

  useEffect(() => {
    if (autoFocus) {
      ref.current?.focus();
      onFocused();
    }
  }, [autoFocus, onFocused]);

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (row.text.trim()) return;
    const parts = splitSteps(e.clipboardData.getData('text'));
    if (parts.length >= 2) {
      e.preventDefault();
      onPasteMany(parts);
    }
  };

  return (
    <Reorder.Item
      value={row}
      as="li"
      dragListener={false}
      dragControls={controls}
      className={cn('relative rounded-2xl border bg-surface p-2.5 shadow-soft', error ? 'border-danger/50' : 'border-line/70')}
      whileDrag={{ scale: 1.02, boxShadow: 'var(--shadow-lift)', zIndex: 5 }}
    >
      <div className="flex items-start gap-2">
        <div className="flex flex-col items-center gap-1">
          <span className="inline-flex size-9 items-center justify-center rounded-full bg-tomato-soft font-display text-[16px] font-semibold text-tomato-ink" aria-hidden="true">
            {n}
          </span>
          <button
            type="button"
            aria-label={`Déplacer l’étape ${n} (flèches haut et bas)`}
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
            className="inline-flex h-9 w-8 cursor-grab touch-none items-center justify-center rounded-lg text-ink-faint transition-colors hover:bg-surface-2 hover:text-ink active:cursor-grabbing"
          >
            <GripVertical className="size-[18px]" aria-hidden="true" />
          </button>
        </div>
        <div className="min-w-0 flex-1">
          <textarea
            ref={ref}
            value={row.text}
            onChange={(e) => onChange({ text: e.target.value })}
            onPaste={onPaste}
            rows={2}
            placeholder={index === 0 ? 'Ex. Faire revenir les oignons 5 minutes dans l’huile d’olive.' : `Étape ${n}`}
            aria-label={`Étape ${n}`}
            aria-invalid={error ? true : undefined}
            className={cn(DENSE_FIELD, 'block min-h-[4.5rem] w-full resize-y px-3 py-2.5 leading-relaxed [field-sizing:content]')}
          />
          <div className="mt-1.5 flex items-center gap-2">
            <label className="relative inline-flex items-center">
              <Timer className="pointer-events-none absolute left-2.5 size-4 text-ink-faint" aria-hidden="true" />
              <input
                value={row.minutes}
                onChange={(e) => onChange({ minutes: e.target.value.replace(/[^\d]/g, '').slice(0, 4) })}
                inputMode="numeric"
                placeholder="Durée"
                aria-label={`Durée de l’étape ${n} en minutes (facultatif)`}
                className={cn(DENSE_FIELD, 'tabular h-9 w-28 pr-11 pl-8')}
              />
              <span className="pointer-events-none absolute right-2.5 text-[13px] font-semibold text-ink-soft">min</span>
            </label>
            <span className="text-[12px] text-ink-faint">pour le minuteur</span>
          </div>
          {error && (
            <p role="alert" className="mt-1.5 text-[13px] font-medium text-danger-ink">
              {error}
            </p>
          )}
        </div>
        <IconButton aria-label={`Supprimer l’étape ${n}`} icon={<Trash2 />} variant="danger" size="sm" onClick={onRemove} />
      </div>
    </Reorder.Item>
  );
}
