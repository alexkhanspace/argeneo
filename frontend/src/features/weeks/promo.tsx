import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { DealIngredient, DealRecipe, DealsResponse, IsoDate, MealDto, Uuid } from '@shared/api-types';
import { addDays, formatEuros, mondayOf, NBSP } from '@/lib/format';
import { dealRecipeIndex, discountText } from '@/features/deals/format';

/** Promotion dont profite la recette d'un repas (d'après GET /api/deals). */
export interface MealPromoInfo {
  /** Économie estimée sur ce repas (portions du repas), centimes. */
  savingsCents: number;
  /** Ingrédients en promotion encore valables au moment des courses de la semaine. */
  items: DealIngredient[];
}

type Lookup = (meal: MealDto) => MealPromoInfo | null;

const MealPromoContext = createContext<Lookup | null>(null);

/**
 * Promotions prises en compte pour une semaine : toutes celles en cours pour la semaine actuelle ;
 * pour une semaine à venir, celles qui courent encore 2 jours avant son lundi (même règle que le
 * planificateur du serveur).
 */
export function promoCutoff(weekStart: IsoDate, today: IsoDate): IsoDate {
  return weekStart > mondayOf(today) ? addDays(weekStart, -2) : today;
}

/** Promotion d'un repas à venir dont la recette profite des promos de la semaine, sinon null. */
export function mealPromoFor(meal: MealDto, index: Map<Uuid, DealRecipe>, cutoff: IsoDate, today: IsoDate): MealPromoInfo | null {
  if (meal.kind !== 'recipe' || !meal.recipe || meal.status !== 'planned' || meal.date < today) return null;
  const deal = index.get(meal.recipe.id);
  if (!deal || deal.servings <= 0) return null;
  const items = deal.promoIngredients.filter((i) => !i.endsOn || i.endsOn >= cutoff);
  if (!items.length) return null;
  const perServing = items.reduce((s, i) => s + i.savingsCents, 0) / deal.servings;
  const savingsCents = Math.round(perServing * Math.max(1, meal.servings || deal.servings));
  return savingsCents >= 1 ? { savingsCents, items } : null;
}

/** « En promo cette semaine : beurre (−13 %), crème (−30 %) · environ −0,35 € sur ce repas ». */
export function mealPromoText(info: MealPromoInfo): string {
  const items = info.items
    .slice(0, 3)
    .map((i) => `${i.name.toLocaleLowerCase('fr-FR')} (${discountText(i.discountPct)})`)
    .join(', ');
  return `En promo cette semaine${NBSP}: ${items} · environ \u2212${formatEuros(info.savingsCents)} sur ce repas`;
}

/**
 * Note du repas sans la phrase « En promotion cette semaine : lardons (−0,80 €). » ajoutée par le
 * planificateur (affichée à part quand la pastille promo est visible) ; null si plus rien.
 */
export function noteWithoutPromo(note: string | null): string | null {
  if (!note) return null;
  const rest = note.replace(/\s*En promotion cette semaine\s*:[^.]*?\([−-][^)]*\)\.?/gi, ' ').replace(/\s{2,}/g, ' ').trim();
  return rest || null;
}

/** Fournit aux cartes repas de la semaine les promotions dont profitent leurs recettes. */
export function MealPromoProvider({ deals, weekStart, today, children }: { deals: DealsResponse | undefined; weekStart: IsoDate; today: IsoDate; children: ReactNode }) {
  const lookup = useMemo<Lookup | null>(() => {
    const index = dealRecipeIndex(deals);
    if (!index.size) return null;
    const cutoff = promoCutoff(weekStart, today);
    const cache = new Map<string, MealPromoInfo | null>();
    return (meal) => {
      const key = `${meal.id}:${meal.recipe?.id ?? ''}:${meal.servings}:${meal.status}`;
      if (!cache.has(key)) cache.set(key, mealPromoFor(meal, index, cutoff, today));
      return cache.get(key) ?? null;
    };
  }, [deals, weekStart, today]);
  return <MealPromoContext.Provider value={lookup}>{children}</MealPromoContext.Provider>;
}

/** Promotion dont profite la recette du repas (null hors de la page Semaine ou sans promotion). */
export function useMealPromo(meal: MealDto): MealPromoInfo | null {
  const lookup = useContext(MealPromoContext);
  return lookup ? lookup(meal) : null;
}
