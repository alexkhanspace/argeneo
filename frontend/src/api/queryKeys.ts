/**
 * Clés TanStack Query PARTAGÉES par tous les modules : utiliser ces fabriques pour
 * que les invalidations croisées fonctionnent (ex. une action vocale qui ajoute un
 * article invalide qk.shopping()). L'invalidation par préfixe marche :
 *   queryClient.invalidateQueries({ queryKey: qk.recipes() })  // toutes les listes
 */
export const qk = {
  authStatus: () => ['auth-status'] as const,
  me: () => ['me'] as const,
  reference: () => ['reference'] as const,
  household: () => ['household'] as const,
  persons: () => ['persons'] as const,
  budgetAdvice: () => ['budget-advice'] as const,
  aiStatus: () => ['ai-status'] as const,
  health: () => ['health'] as const,

  catalogStats: () => ['catalog', 'stats'] as const,
  catalogImports: () => ['catalog', 'imports'] as const,
  products: (q?: object) => (q ? (['catalog', 'products', q] as const) : (['catalog', 'products'] as const)),
  product: (id: number) => ['catalog', 'product', id] as const,

  recipes: (q?: object) => (q ? (['recipes', q] as const) : (['recipes'] as const)),
  recipe: (id: string, servings?: number) => (servings ? (['recipe', id, servings] as const) : (['recipe', id] as const)),
  ingredientMatch: (name: string) => ['ingredient-match', name] as const,

  weeks: (q?: object) => (q ? (['weeks', q] as const) : (['weeks'] as const)),
  week: (start: string) => ['week', start] as const,
  absences: (q?: object) => (q ? (['absences', q] as const) : (['absences'] as const)),

  shopping: () => ['shopping'] as const,
  shoppingLists: () => ['shopping', 'lists'] as const,
  shoppingCurrent: () => ['shopping', 'current'] as const,
  shoppingList: (id: string) => ['shopping', 'list', id] as const,
  recurring: () => ['shopping', 'recurring'] as const,

  pantry: (q?: object) => (q ? (['pantry', q] as const) : (['pantry'] as const)),
  pantryExpiring: (days = 3) => ['pantry', 'expiring', days] as const,

  memoryFacts: () => ['memory', 'facts'] as const,
  history: (q?: object) => (q ? (['history', q] as const) : (['history'] as const)),
  stats: (weeks = 12) => ['stats', weeks] as const,
  expenses: (q?: object) => (q ? (['expenses', q] as const) : (['expenses'] as const)),
};
