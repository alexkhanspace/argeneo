import { useId, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { normalizeText } from '@/lib/visual';
import { toneSoft, type Tone } from './tones';

export interface TagInputProps {
  value: string[];
  onChange: (tags: string[]) => void;
  placeholder?: string;
  /** Suggestions proposées pendant la saisie (et en puces quand le champ est vide). */
  suggestions?: string[];
  tone?: Exclude<Tone, 'danger'>;
  /** Emoji/icône devant chaque tag (ex. 👍 pour « adore »). */
  tagIcon?: string;
  maxTags?: number;
  /** Libellé accessible du champ de saisie. */
  'aria-label'?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Saisie de mots-clés (aime / n'aime pas, tags de recette) : Entrée ou virgule pour valider,
 * Retour arrière pour retirer le dernier, doublons ignorés (sans tenir compte des accents).
 */
export function TagInput({ value, onChange, placeholder = 'Ajouter…', suggestions = [], tone = 'tomato', tagIcon, maxTags, id, disabled, className, ...rest }: TagInputProps) {
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const keys = useMemo(() => new Set(value.map((t) => normalizeText(t))), [value]);
  const full = maxTags !== undefined && value.length >= maxTags;

  const add = (raw: string) => {
    const parts = raw
      .split(/[,;\n]/)
      .map((t) => t.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    const seen = new Set(keys);
    for (const p of parts) {
      const k = normalizeText(p);
      if (!k || seen.has(k)) continue;
      if (maxTags !== undefined && next.length >= maxTags) break;
      seen.add(k);
      next.push(p);
    }
    if (next.length !== value.length) onChange(next);
    setDraft('');
  };

  const remove = (index: number) => {
    onChange(value.filter((_, i) => i !== index));
    inputRef.current?.focus();
  };

  const q = normalizeText(draft);
  const filtered = suggestions.filter((s) => !keys.has(normalizeText(s)) && (!q || normalizeText(s).includes(q))).slice(0, 8);

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div
        onClick={() => inputRef.current?.focus()}
        className={cn(
          'flex min-h-12 w-full flex-wrap items-center gap-1.5 rounded-2xl border border-line-strong bg-surface px-2 py-1.5 transition-[border-color,box-shadow] duration-150',
          focused && 'border-tomato shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-tomato)_18%,transparent)]',
          disabled && 'pointer-events-none opacity-60',
        )}
      >
        {value.map((tag, i) => (
          <span key={tag + i} className={cn('inline-flex h-8 max-w-full items-center gap-1 rounded-full pr-1 pl-3 text-sm font-semibold animate-pop-in', toneSoft[tone])}>
            {tagIcon && <span aria-hidden="true">{tagIcon}</span>}
            <span className="truncate">{tag}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                remove(i);
              }}
              aria-label={`Retirer « ${tag} »`}
              className="relative inline-flex size-6 items-center justify-center rounded-full opacity-70 transition hover:bg-black/5 hover:opacity-100 after:absolute after:-inset-2 after:content-[''] dark:hover:bg-white/10"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={id}
          value={draft}
          disabled={disabled || full}
          placeholder={full ? `${maxTags} maximum` : value.length ? '' : placeholder}
          aria-label={rest['aria-label'] ?? placeholder}
          aria-describedby={filtered.length && draft ? listId : undefined}
          enterKeyHint="done"
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;]/.test(v)) add(v);
            else setDraft(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add(draft);
            } else if (e.key === 'Backspace' && !draft && value.length) {
              remove(value.length - 1);
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text');
            if (/[,;\n]/.test(text)) {
              e.preventDefault();
              add(draft + text);
            }
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (draft.trim()) add(draft);
          }}
          className="h-9 min-w-[8rem] flex-1 bg-transparent px-2 text-[16px] text-ink outline-none placeholder:text-ink-faint focus-visible:outline-none"
        />
      </div>
      {filtered.length > 0 && !full && (
        <div id={listId} className="flex flex-wrap gap-1.5" aria-label="Suggestions">
          {filtered.map((s) => (
            <button
              key={s}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(s)}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-dashed border-line-strong px-3 text-[13px] font-medium text-ink-soft transition-colors hover:border-solid hover:bg-surface-2 hover:text-ink"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
