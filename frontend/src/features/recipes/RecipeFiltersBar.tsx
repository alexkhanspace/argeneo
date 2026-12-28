import { ArrowDownUp, Check, X } from 'lucide-react';
import type { RecipeCourse, RecipeSummary } from '@shared/api-types';
import { Button, Chip, DropdownMenu, SearchInput } from '@/components/ui';
import { cn } from '@/lib/cn';
import { COURSE_OPTIONS, FAST_MINUTES, SORT_OPTIONS } from './constants';
import type { RecipeFilters } from './useRecipeFilters';

export interface RecipeFiltersBarProps {
  filters: RecipeFilters;
  search: string;
  onSearch: (value: string) => void;
  onChange: (patch: Partial<RecipeFilters>) => void;
  onReset: () => void;
  activeCount: number;
  /** Toutes les recettes (compteurs par type de plat). */
  all: RecipeSummary[] | undefined;
  /** Recettes qui profitent des promotions de la semaine (puce « En promo cette semaine » si > 0). */
  promoCount?: number;
  className?: string;
}

/** Recherche, tri et puces de filtres de la page Recettes. */
export function RecipeFiltersBar({ filters, search, onSearch, onChange, onReset, activeCount, all, promoCount = 0, className }: RecipeFiltersBarProps) {
  const counts = new Map<RecipeCourse, number>();
  for (const r of all ?? []) counts.set(r.course, (counts.get(r.course) ?? 0) + 1);
  const courses = COURSE_OPTIONS.filter((c) => counts.has(c.code) || filters.course === c.code);
  const effectiveSort = filters.sort ?? (filters.q ? null : 'title');
  const sortLabel = filters.sort ? SORT_OPTIONS.find((s) => s.value === filters.sort)?.label : filters.q ? 'Pertinence' : 'Ordre alphabétique';
  const hasFamily = (all ?? []).some((r) => r.origin === 'family');
  const hasAi = (all ?? []).some((r) => r.origin === 'gemini');
  const hasImport = (all ?? []).some((r) => r.origin === 'import');

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex items-center gap-2">
        <SearchInput value={search} onChange={onSearch} placeholder="Un plat, un ingrédient, un mot-clé…" label="Rechercher une recette" className="min-w-0 flex-1 sm:max-w-md" />
        <DropdownMenu
          label="Trier les recettes"
          align="end"
          items={[
            { heading: 'Trier par' },
            ...(filters.q ? [{ label: 'Pertinence', icon: !filters.sort ? <Check /> : <span className="size-[18px]" />, onSelect: () => onChange({ sort: null }) }] : []),
            ...SORT_OPTIONS.map((s) => ({
              label: s.label,
              icon: effectiveSort === s.value ? <Check /> : <span className="size-[18px]" />,
              onSelect: () => onChange({ sort: s.value === 'title' && !filters.q ? null : s.value }),
            })),
          ]}
          trigger={
            <Button variant="outline" className="shrink-0 max-sm:w-12 max-sm:px-0" leftIcon={<ArrowDownUp />} aria-label={`Trier\u00A0: ${sortLabel ?? ''}`}>
              <span className="hidden sm:inline">{sortLabel}</span>
            </Button>
          }
        />
      </div>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Filtres">
        {(promoCount > 0 || filters.promo) && (
          <Chip
            size="sm"
            icon="🏷️"
            tone="tomato"
            count={promoCount || undefined}
            selected={filters.promo}
            onClick={() => onChange({ promo: !filters.promo })}
            title="Recettes qui coûtent moins cher cette semaine grâce aux promotions Leclerc"
          >
            En promo cette semaine
          </Chip>
        )}
        <Chip size="sm" icon="⚡" tone="basil" selected={filters.fast} onClick={() => onChange({ fast: !filters.fast })} title={`Préparation et cuisson en ${FAST_MINUTES}\u00A0minutes au plus`}>
          Rapide
        </Chip>
        <Chip size="sm" icon="❤️" selected={filters.favorite} onClick={() => onChange({ favorite: !filters.favorite })}>
          Favoris
        </Chip>
        {(hasFamily || filters.origin === 'family') && (
          <Chip size="sm" icon="🏡" selected={filters.origin === 'family'} onClick={() => onChange({ origin: filters.origin === 'family' ? null : 'family' })}>
            Nos classiques
          </Chip>
        )}
        {(hasAi || filters.origin === 'gemini') && (
          <Chip size="sm" icon="✨" tone="aubergine" selected={filters.origin === 'gemini'} onClick={() => onChange({ origin: filters.origin === 'gemini' ? null : 'gemini' })}>
            Idées IA
          </Chip>
        )}
        {(hasImport || filters.origin === 'import') && (
          <Chip size="sm" icon="📚" tone="blueberry" selected={filters.origin === 'import'} onClick={() => onChange({ origin: filters.origin === 'import' ? null : 'import' })}>
            Grands classiques
          </Chip>
        )}
        {courses.length > 1 && <span className="mx-0.5 w-px shrink-0 self-stretch bg-line" aria-hidden="true" />}
        {courses.length > 1 &&
          courses.map((c) => (
            <Chip
              key={c.code}
              size="sm"
              icon={c.emoji}
              tone="saffron"
              count={counts.get(c.code)}
              selected={filters.course === c.code}
              onClick={() => onChange({ course: filters.course === c.code ? null : c.code })}
            >
              {c.plural}
            </Chip>
          ))}
        {activeCount > 0 && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[13px] font-semibold text-tomato-ink transition-colors hover:bg-tomato-soft"
          >
            <X className="size-3.5" aria-hidden="true" />
            Tout effacer
          </button>
        )}
      </div>
    </div>
  );
}
