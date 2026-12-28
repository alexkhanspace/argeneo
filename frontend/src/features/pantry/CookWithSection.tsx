import { useMemo } from 'react';
import { useQueries } from '@tanstack/react-query';
import { ChefHat } from 'lucide-react';
import type { PantryItemDto, RecipeSummary } from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import { RecipeCard } from '@/components/recipes/RecipeCard';
import { Badge, Card, LinkButton, Section, SkeletonCard } from '@/components/ui';
import { cn } from '@/lib/cn';
import { foodEmojiFor } from '@/lib/visual';
import { recipeSearchTerm } from './utils';

/** Nombre maximal d'ingrédients cherchés et de recettes affichées. */
const MAX_TERMS = 5;
const MAX_RECIPES = 6;

interface Suggestion {
  recipe: RecipeSummary;
  uses: PantryItemDto[];
  /** Date limite la plus proche parmi les articles utilisés (tri). */
  soonest: number;
}

/** Recettes du foyer qui contiennent les articles à consommer (GET /recipes?q=… par ingrédient). */
export function useRecipesUsing(items: PantryItemDto[]) {
  const terms = useMemo(() => {
    const map = new Map<string, PantryItemDto[]>();
    for (const it of items) {
      const term = recipeSearchTerm(it);
      if (!term) continue;
      const list = map.get(term) ?? [];
      list.push(it);
      map.set(term, list);
    }
    return [...map.entries()].slice(0, MAX_TERMS);
  }, [items]);

  const results = useQueries({
    queries: terms.map(([term]) => ({
      queryKey: qk.recipes({ q: term }),
      queryFn: ({ signal }: { signal: AbortSignal }) => api.get<RecipeSummary[]>('/recipes', { q: term }, signal),
      staleTime: 60_000,
    })),
  });

  const pending = results.some((r) => r.isPending);
  const failed = results.length > 0 && results.every((r) => r.isError);
  const byId = new Map<string, Suggestion>();
  results.forEach((res, i) => {
    const uses = terms[i]?.[1] ?? [];
    for (const recipe of res.data ?? []) {
      const s = byId.get(recipe.id) ?? { recipe, uses: [], soonest: Number.POSITIVE_INFINITY };
      for (const u of uses) if (!s.uses.some((x) => x.id === u.id)) s.uses.push(u);
      s.soonest = Math.min(s.soonest, ...uses.map((u) => u.daysLeft ?? 99));
      byId.set(recipe.id, s);
    }
  });
  const suggestions = [...byId.values()]
    .sort((a, b) => b.uses.length - a.uses.length || a.soonest - b.soonest || a.recipe.title.localeCompare(b.recipe.title, 'fr'))
    .slice(0, MAX_RECIPES);

  return { terms, suggestions, pending, failed };
}

/** « Que cuisiner avec ? » : idées de recettes du foyer pour les articles bientôt périmés. */
export function CookWithSection({ items }: { items: PantryItemDto[] }) {
  const { terms, suggestions, pending, failed } = useRecipesUsing(items);
  if (!terms.length || failed) return null;

  return (
    <Section
      title="Que cuisiner avec ?"
      icon={<ChefHat />}
      description="Vos recettes qui utilisent ce qui doit partir en premier."
      action={
        <LinkButton to="/recettes" variant="ghost" size="sm">
          Toutes les recettes
        </LinkButton>
      }
    >
      <div className="mb-4 flex flex-wrap gap-2" aria-label="Ingrédients cherchés">
        {terms.map(([term, list]) => (
          <Badge key={term} tone="tomato" size="md" icon={foodEmojiFor(list[0].label, '🥡')}>
            {list.map((l) => l.label).join(', ')}
          </Badge>
        ))}
      </div>
      {pending && !suggestions.length ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <SkeletonCard key={i} className={cn(i > 0 && 'hidden sm:block', i > 1 && 'sm:hidden lg:block')} />
          ))}
        </div>
      ) : suggestions.length ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {suggestions.map((s) => (
            <RecipeCard
              key={s.recipe.id}
              recipe={s.recipe}
              compact
              footer={
                <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-basil-ink">
                  <span aria-hidden="true">♻️</span>
                  <span className="truncate">Utilise {s.uses.map((u) => u.label.toLocaleLowerCase('fr-FR')).join(', ')}</span>
                </span>
              }
            />
          ))}
        </div>
      ) : (
        <Card variant="soft" className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <span className="text-3xl" aria-hidden="true">
            🍳
          </span>
          <p className="min-w-0 flex-1 text-sm text-ink-soft">Aucune de vos recettes ne contient ces produits pour l’instant. Ajoutez une recette qui les utilise, ou demandez une idée à l’assistant.</p>
          <LinkButton to="/recettes" variant="outline" size="sm">
            Voir les recettes
          </LinkButton>
        </Card>
      )}
    </Section>
  );
}
