import type { QueryClient } from '@tanstack/react-query';
import type {
  AbsenceDto,
  AddShoppingItemRequest,
  HouseholdDto,
  MealDto,
  MemoryFactDto,
  PantryItemDto,
  RecipeDetail,
  RecipeDraft,
  RecipeInput,
  ReportMissingResponse,
  ShoppingItemDto,
  ShoppingListDetail,
  SkipMealResponse,
  SwapProposal,
  Uuid,
  VoiceAction,
  VoiceShoppingItem,
  WeekDetail,
} from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import { invalidateAfterVoiceAction } from '@/api/queries/voice';
import { formatEuros, formatWeekRange, mondayOf, plural } from '@/lib/format';
import type { CardResult } from './model';
import { momentFr } from './model';

/**
 * Exécution d'une action vocale confirmée via les endpoints REST des modules (API.md),
 * puis invalidation des caches concernés. Lève l'erreur de l'API (message FR affichable).
 */

/** Brouillon -> RecipeInput (les champs propres au brouillon sont retirés). */
export function draftToRecipeInput(draft: RecipeDraft): RecipeInput {
  const { assumptions: _a, transcript: _t, ...input } = draft;
  return input;
}

/** Articles d'une carte « Ajouter à la liste » déjà envoyés (même objet tant que la ligne n'est pas modifiée). */
const addedShoppingItems = new WeakSet<VoiceShoppingItem>();

export async function executeVoiceAction(action: VoiceAction, qc: QueryClient, today: string): Promise<CardResult> {
  const result = await run(action, today);
  invalidateAfterVoiceAction(qc, action.type, action.type === 'generate_week' ? { weekStart: action.weekStart } : {});
  return result;
}

async function run(a: VoiceAction, today: string): Promise<CardResult> {
  switch (a.type) {
    case 'add_shopping_items': {
      const list = await api.get<ShoppingListDetail>('/shopping/lists/current');
      for (const item of a.items) {
        // Déjà ajouté lors d'un essai précédent (échec plus loin dans la liste) : le serveur
        // additionnerait les paquets, « Réessayer » ne renvoie que les articles restants.
        if (addedShoppingItems.has(item)) continue;
        const body: AddShoppingItemRequest = {
          productId: item.productId ?? null,
          label: item.label.trim() || undefined,
          quantityText: item.quantityText?.trim() || null,
          packages: Math.max(1, item.packages ?? 1),
          source: 'voice',
        };
        await api.post<ShoppingItemDto>(`/shopping/lists/${list.id}/items`, body);
        addedShoppingItems.add(item);
      }
      const n = a.items.length;
      return { message: `${n} ${plural(n, 'article ajouté', 'articles ajoutés')} à la liste de courses.`, link: { to: '/courses', label: 'Voir la liste' } };
    }
    case 'report_missing': {
      const suggestions: ReportMissingResponse['suggestions'] = [];
      for (const item of a.items) {
        const res = await api.post<ReportMissingResponse>('/shopping/missing', { label: item.label.trim() || undefined, productId: item.productId ?? null, mealId: a.mealId ?? null });
        suggestions.push(...res.suggestions);
      }
      const n = a.items.length;
      return {
        message: `${n > 1 ? 'Manques notés' : 'Manque noté'} et ${plural(n, 'ajouté', 'ajoutés')} à la liste de courses.`,
        link: { to: '/courses', label: 'Voir la liste' },
        suggestions: suggestions.length ? suggestions : undefined,
      };
    }
    case 'set_absence': {
      await api.post<AbsenceDto[]>('/absences', { personIds: a.personIds, startDate: a.startDate, endDate: a.endDate, slots: a.slots, note: a.note?.trim() || null });
      return { message: 'Absence enregistrée : les portions de la semaine sont ajustées.', link: { to: `/semaine`, label: 'Voir la semaine' } };
    }
    case 'add_recipe': {
      const recipe = await api.post<RecipeDetail>('/recipes', draftToRecipeInput(a.draft));
      return { message: `Recette « ${recipe.title} » enregistrée.`, link: { to: `/recettes/${recipe.id}`, label: 'Voir la recette' } };
    }
    case 'add_memory_fact': {
      await api.post<MemoryFactDto>('/memory/facts', { text: a.text.trim(), personId: a.personId ?? null, category: a.category });
      return { message: 'C’est noté : Kourses s’en souviendra pour les prochains menus.', link: { to: '/memoire', label: 'Voir la mémoire' } };
    }
    case 'add_pantry_items': {
      const items = await api.post<PantryItemDto[]>('/pantry/bulk', { items: a.items.map((i) => ({ ...i, label: i.label.trim(), addedVia: 'voice' as const })) });
      const n = items.length;
      return { message: `${n} ${plural(n, 'produit ajouté', 'produits ajoutés')} au placard.`, link: { to: '/placard', label: 'Voir le placard' } };
    }
    case 'skip_meal': {
      const res = await api.post<SkipMealResponse>(`/meals/${requireMeal(a.mealId)}/skip`, {
        action: a.action,
        reason: a.reason?.trim() || undefined,
        ...(a.action === 'postpone' && a.targetDate ? { targetDate: a.targetDate, targetSlot: a.targetSlot ?? a.slot } : {}),
      });
      const moved = res.movedTo;
      const pantry = res.pantryItemsCreated.length;
      return {
        message:
          a.action === 'postpone'
            ? `Repas reporté${moved ? ` à ${momentFr(moved.date, moved.slot, today)}` : ''}.`
            : `Repas annulé${pantry ? ` : ${pantry} ${plural(pantry, 'produit frais mis', 'produits frais mis')} au placard` : ''}.`,
        link: { to: weekPath(moved?.date ?? a.date), label: 'Voir la semaine' },
      };
    }
    case 'mark_cooked': {
      await api.post<MealDto>(`/meals/${requireMeal(a.mealId)}/cooked`, { cooked: true });
      return { message: 'Repas marqué comme cuisiné. Bon appétit !', link: { to: weekPath(a.date), label: 'Voir la semaine' } };
    }
    case 'swap_meal': {
      const mealId = requireMeal(a.mealId);
      const proposals = await api.post<SwapProposal[]>(`/meals/${mealId}/swap`, { mode: a.mode, instructions: a.instructions?.trim() || undefined });
      return {
        message: proposals.length ? 'Choisissez le plat qui remplacera celui prévu :' : 'Aucune autre idée trouvée pour ce repas.',
        swap: { mealId, proposals },
        link: { to: weekPath(a.date), label: 'Voir la semaine' },
      };
    }
    case 'set_budget': {
      // Budget habituel du foyer ET budget de la semaine en cours (déjà créée, elle garde sinon
      // l'ancien montant copié à sa création) — comme « Budget de la semaine » + « par défaut ».
      const household = await api.patch<HouseholdDto>('/household', { weeklyBudgetCents: a.weeklyBudgetCents });
      const week = await api.patch<WeekDetail>(`/weeks/${mondayOf(today)}`, { budgetCents: a.weeklyBudgetCents });
      return {
        message: `Budget fixé à ${formatEuros(week.budgetCents ?? household.weeklyBudgetCents ?? a.weeklyBudgetCents)} par semaine, dès cette semaine.`,
        link: { to: `/semaine/${week.startDate}`, label: 'Voir la semaine' },
      };
    }
    case 'generate_week': {
      const week = await api.post<WeekDetail>(`/weeks/${a.weekStart}/generate`, a.instructions?.trim() ? { instructions: a.instructions.trim() } : {});
      return { message: `Menus générés pour la semaine du ${formatWeekRange(week.startDate)}.`, link: { to: `/semaine/${week.startDate}`, label: 'Voir les menus' } };
    }
    case 'feedback': {
      await api.post<MealDto>(`/meals/${requireMeal(a.mealId)}/feedback`, { rating: a.rating, comment: a.comment?.trim() || null });
      return { message: 'Merci pour votre avis : il guidera les prochains menus.' };
    }
    case 'answer':
      return { message: a.text };
  }
}

function requireMeal(id: Uuid | null | undefined): Uuid {
  if (!id) throw new Error('Aucun repas prévu à ce moment : choisissez un autre jour ou créneau.');
  return id;
}

function weekPath(date: string): string {
  return `/semaine/${date}`;
}

/** Applique la proposition choisie (recette existante, ou brouillon enregistré d'abord). */
export async function applySwapProposal(mealId: Uuid, proposal: SwapProposal, qc: QueryClient): Promise<string> {
  let recipeId = proposal.recipe?.id ?? null;
  let title = proposal.recipe?.title ?? proposal.draft?.title ?? 'Nouveau plat';
  if (!recipeId && proposal.draft) {
    const created = await api.post<RecipeDetail>('/recipes', draftToRecipeInput({ ...proposal.draft, origin: proposal.draft.origin ?? 'gemini' }));
    recipeId = created.id;
    title = created.title;
    void qc.invalidateQueries({ queryKey: qk.recipes() });
  }
  if (!recipeId) throw new Error('Cette proposition ne contient pas de recette.');
  await api.patch<MealDto>(`/meals/${mealId}`, { kind: 'recipe', recipeId, titleOverride: null });
  invalidateAfterVoiceAction(qc, 'swap_meal');
  return title;
}
