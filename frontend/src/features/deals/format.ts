import type { DealPromo, DealRecipe, DealsResponse, IsoDate, Uuid } from '@shared/api-types';
import { addDays, formatDateFr, formatEuros, NBSP, todayIso } from '@/lib/format';

export const MINUS = '\u2212';

/** Sigles Leclerc gardés en majuscules dans un libellé adouci. */
const ACRONYMS = new Set(['IGP', 'AOP', 'AOC', 'UHT', 'MSC', 'ASC', 'VBF', 'VPF', 'VVF', 'BBC', 'LR', 'MDD', 'XL', 'XXL']);

/**
 * Libellé Leclerc lisible : « BEURRE ALLGAU 250 GR » → « Beurre allgau 250 gr », sigles conservés
 * (« Saucisse morteau IGP-VPF »). Le libellé brut reste disponible en info-bulle.
 */
export function prettyProductLabel(label: string): string {
  const words = label
    .trim()
    .split(/\s+/)
    .map((w) =>
      w
        .split(/([-/.])/)
        .map((part) => (ACRONYMS.has(part.toUpperCase()) && part === part.toUpperCase() && part.length > 1 ? part : part.toLocaleLowerCase('fr-FR')))
        .join(''),
    );
  const text = words.join(' ');
  return text ? text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1) : label;
}

/** Fin d'une promotion : « Dernier jour », « Jusqu'à demain », « Jusqu'au 10 janv. », null si ouverte. */
export function promoEndText(endsOn: IsoDate | null | undefined, today: IsoDate = todayIso()): string | null {
  if (!endsOn) return null;
  if (endsOn < today) return 'Terminée';
  if (endsOn === today) return 'Dernier jour';
  if (endsOn === addDays(today, 1)) return 'Jusqu’à demain';
  return `Jusqu’au ${formatDateFr(endsOn, 'short')}`;
}

/** La promotion se termine aujourd'hui ou demain. */
export function endsSoon(endsOn: IsoDate | null | undefined, today: IsoDate = todayIso()): boolean {
  return !!endsOn && endsOn <= addDays(today, 1);
}

/** « −0,85 € ». */
export function savingsText(cents: number): string {
  return `${MINUS}${formatEuros(cents)}`;
}

/** « −30 % ». */
export function discountText(pct: number): string {
  return `${MINUS}${Math.round(pct)}${NBSP}%`;
}

/** Recettes qui font réellement économiser cette semaine (économie > 0), meilleure d'abord. */
export function savingRecipes(deals: DealsResponse | undefined): DealRecipe[] {
  return (deals?.recipes ?? []).filter((r) => r.savingsCents > 0 && r.promoIngredients.length > 0);
}

/** Index recette → bon plan (recettes qui profitent des promos uniquement). */
export function dealRecipeIndex(deals: DealsResponse | undefined): Map<Uuid, DealRecipe> {
  return new Map(savingRecipes(deals).map((r) => [r.recipe.id, r]));
}

/** Usage de la promotion en cuisine : « Pour Crêpes et Quiche », « Ingrédient de base »… */
export function promoUseText(p: DealPromo): string | null {
  if (p.recipes.length > 0) {
    const titles = p.recipes.slice(0, 2).map((r) => r.title);
    const more = p.recipes.length - titles.length;
    return `Pour ${titles.join(more > 0 ? ', ' : ' et ')}${more > 0 ? ` +${more}` : ''}`;
  }
  if (p.ingredientKeys.length > 0) return 'Dans vos recettes';
  if (p.staple) return 'Ingrédient de base';
  return null;
}

/** Ingrédients en promotion d'une recette : « beurre (−13 %), crème (−30 %) ». */
export function promoIngredientsText(r: DealRecipe, max = 3): string {
  const items = r.promoIngredients.slice(0, max).map((i) => `${i.name.toLocaleLowerCase('fr-FR')} (${discountText(i.discountPct)})`);
  const more = r.promoIngredients.length - items.length;
  return items.join(', ') + (more > 0 ? ` +${more}` : '');
}
