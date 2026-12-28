import { forwardRef, useState, type FormEvent } from 'react';
import { CornerDownLeft, PackageSearch, Plus, TriangleAlert } from 'lucide-react';
import { Button, IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface QuickAddBarProps {
  /** Ajout d'un libellé libre (Entrée). */
  onAddLabel: (label: string) => void;
  /** Ouvre le catalogue (avec le texte saisi comme recherche). */
  onOpenCatalog: (query: string) => void;
  /** Ouvre « Il manque… ». */
  onMissing: () => void;
  storeMode?: boolean;
  className?: string;
}

const MAX_LABEL = 120;

/** Ajout rapide en haut de la liste : libellé libre, catalogue (y compris hors alimentaire), « Il manque… ». */
export const QuickAddBar = forwardRef<HTMLInputElement, QuickAddBarProps>(function QuickAddBar({ onAddLabel, onOpenCatalog, onMissing, storeMode, className }, ref) {
  const [text, setText] = useState('');
  const trimmed = text.replace(/\s+/g, ' ').trim();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!trimmed) return;
    onAddLabel(trimmed.slice(0, MAX_LABEL));
    setText('');
  };

  return (
    <div className={cn('rounded-3xl border border-line/70 bg-surface p-2 shadow-card', className)}>
      <form onSubmit={submit} className="flex items-center gap-2" aria-label="Ajouter un article à la liste">
        <div className="relative min-w-0 flex-1">
          <Plus className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-basil-ink" aria-hidden="true" />
          <input
            ref={ref}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_LABEL}
            enterKeyHint="done"
            autoComplete="off"
            placeholder="Ajouter un article…"
            aria-label="Ajouter un article (Entrée pour valider)"
            className={cn(
              'w-full min-w-0 rounded-2xl border border-transparent bg-surface-2 pr-12 pl-11 text-[16px] text-ink transition-[border-color,box-shadow,background-color] duration-150 placeholder:text-ink-faint',
              'hover:bg-surface-3/60 focus:border-basil focus:bg-surface focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-basil)_18%,transparent)] focus-visible:outline-none',
              storeMode ? 'h-14 text-[18px]' : 'h-12',
            )}
          />
          {trimmed && (
            <IconButton type="submit" aria-label={`Ajouter « ${trimmed} »`} icon={<CornerDownLeft />} size="sm" variant="primary" tone="basil" className="absolute top-1/2 right-1.5 -translate-y-1/2" />
          )}
        </div>
        <Button
          type="button"
          variant="soft"
          tone="blueberry"
          leftIcon={<PackageSearch />}
          onClick={() => onOpenCatalog(trimmed)}
          className={cn('shrink-0 px-3.5 sm:px-5', storeMode && 'h-14')}
          aria-label={trimmed ? `Chercher « ${trimmed} » dans le catalogue` : 'Chercher dans le catalogue'}
        >
          <span className="hidden sm:inline">Catalogue</span>
        </Button>
      </form>
      <div className="mt-2 flex flex-wrap items-center gap-2 px-1 pb-0.5">
        <Button type="button" variant="soft" tone="tomato" size="sm" leftIcon={<TriangleAlert />} onClick={onMissing}>
          Il manque…
        </Button>
        <span className="text-xs text-ink-soft">Ex. « ampoules », « lessive », ou un produit du catalogue.</span>
      </div>
    </div>
  );
});
