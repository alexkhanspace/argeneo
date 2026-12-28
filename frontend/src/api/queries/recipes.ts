import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  IngredientMatchResponse,
  ParseRecipeRequest,
  RecipeDetail,
  RecipeDraft,
  RecipeInput,
  RecipeListQuery,
  RecipeSummary,
  SetIngredientLinkRequest,
  StarterPackResponse,
  SuggestRecipesRequest,
  UpdateRecipeRequest,
} from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import { invalidateDeals } from './deals';

/**
 * Hooks du module recettes.
 *
 *   const list = useRecipes({ q: 'gratin', maxMinutes: 30 });
 *   const recipe = useRecipe(id, 6);           // quantités et coûts pour 6 portions
 *   const save = useUpdateRecipe();  save.mutate({ id, input });
 *
 * Toute mutation invalide les listes (qk.recipes), la fiche (qk.recipe) et les semaines
 * (qk.week / qk.weeks : les repas affichent le coût et la photo des recettes).
 */

/** Retire les filtres vides pour que deux listes équivalentes partagent le même cache. */
export function normalizeRecipeQuery(q: RecipeListQuery = {}): RecipeListQuery {
  const out: RecipeListQuery = {};
  const text = q.q?.trim();
  if (text) out.q = text;
  const tag = q.tag?.trim();
  if (tag) out.tag = tag;
  if (q.course) out.course = q.course;
  if (q.maxMinutes !== undefined && q.maxMinutes !== null && Number.isFinite(q.maxMinutes) && q.maxMinutes > 0) out.maxMinutes = Math.round(q.maxMinutes);
  if (q.favorite !== undefined) out.favorite = q.favorite;
  if (q.origin) out.origin = q.origin;
  if (q.forPersonIds?.length) out.forPersonIds = [...q.forPersonIds].sort();
  if (q.sort) out.sort = q.sort;
  return out;
}

/** Recettes du foyer (non archivées), filtrées et triées côté serveur. */
export function useRecipes(query: RecipeListQuery = {}, options: { enabled?: boolean } = {}) {
  const q = normalizeRecipeQuery(query);
  return useQuery({
    queryKey: qk.recipes(q),
    queryFn: ({ signal }) =>
      api.get<RecipeSummary[]>(
        '/recipes',
        {
          q: q.q,
          tag: q.tag,
          course: q.course,
          maxMinutes: q.maxMinutes,
          favorite: q.favorite,
          origin: q.origin,
          forPersonIds: q.forPersonIds,
          sort: q.sort,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    enabled: options.enabled ?? true,
  });
}

/** Portions valides pour ?servings= (0,25–200). */
export function clampServings(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.min(200, Math.max(0.25, Math.round(n * 100) / 100));
}

/**
 * Fiche complète d'une recette. `servings` met à l'échelle quantités, libellés et coûts
 * (défaut : portions de la recette). Les données précédentes restent affichées pendant
 * le recalcul (changement de portions sans clignotement).
 */
export function useRecipe(id: string | null | undefined, servings?: number | null, options: { enabled?: boolean } = {}) {
  const s = servings !== undefined && servings !== null && Number.isFinite(servings) && servings > 0 ? clampServings(servings) : undefined;
  return useQuery({
    queryKey: qk.recipe(id ?? '', s),
    queryFn: ({ signal }) => api.get<RecipeDetail>(`/recipes/${id}`, { servings: s }, signal),
    enabled: !!id && (options.enabled ?? true),
    placeholderData: (prev) => (prev && prev.id === id ? prev : undefined),
    staleTime: 30_000,
  });
}

/** Invalide tout ce qui affiche des recettes (listes, fiches, semaines, statistiques, bons plans). */
export function invalidateRecipeViews(qc: QueryClient, id?: string) {
  void qc.invalidateQueries({ queryKey: qk.recipes() });
  if (id) void qc.invalidateQueries({ queryKey: qk.recipe(id) });
  else void qc.invalidateQueries({ queryKey: ['recipe'] });
  void qc.invalidateQueries({ queryKey: ['week'] });
  void qc.invalidateQueries({ queryKey: qk.weeks() });
  // Les économies grâce aux promotions dépendent des ingrédients et des liens produits.
  invalidateDeals(qc);
}

/** Met à jour en place une recette dans toutes les listes en cache (favori, photo…). */
function patchCachedSummaries(qc: QueryClient, summary: Partial<RecipeSummary> & { id: string }) {
  qc.setQueriesData<RecipeSummary[]>({ queryKey: qk.recipes() }, (old) => (Array.isArray(old) ? old.map((r) => (r.id === summary.id ? { ...r, ...summary } : r)) : old));
  qc.setQueriesData<RecipeDetail>({ queryKey: qk.recipe(summary.id) }, (old) => (old && old.id === summary.id ? { ...old, ...summary } : old));
}

/** Retire des champs du résumé qui dépendent des portions affichées sur une fiche (le coût reste celui de la fiche). */
function summaryPatch(s: RecipeSummary): Partial<RecipeSummary> & { id: string } {
  return {
    id: s.id,
    isFavorite: s.isFavorite,
    frequency: s.frequency,
    imageUrl: s.imageUrl,
    imageSource: s.imageSource,
    archived: s.archived,
    updatedAt: s.updatedAt,
  };
}

/** POST /recipes → fiche créée (201). */
export function useCreateRecipe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RecipeInput) => api.post<RecipeDetail>('/recipes', input),
    onSuccess: (recipe) => {
      qc.setQueryData(qk.recipe(recipe.id), recipe);
      invalidateRecipeViews(qc);
      void qc.invalidateQueries({ queryKey: qk.history() });
    },
  });
}

/** PUT /recipes/:id (remplacement complet) → fiche à jour. */
export function useUpdateRecipe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: RecipeInput }) => api.put<RecipeDetail>(`/recipes/${id}`, input),
    onSuccess: (recipe) => {
      qc.setQueryData(qk.recipe(recipe.id), recipe);
      invalidateRecipeViews(qc, recipe.id);
      void qc.invalidateQueries({ queryKey: qk.history() });
    },
  });
}

/**
 * PATCH /recipes/:id : favori, fréquence, restauration (`archived: false`).
 * Le favori est appliqué tout de suite dans les caches (annulé en cas d'erreur).
 */
export function usePatchRecipe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateRecipeRequest }) => api.patch<RecipeSummary>(`/recipes/${id}`, patch),
    onMutate: async ({ id, patch }) => {
      if (patch.isFavorite === undefined && patch.frequency === undefined) return { snapshot: null };
      await qc.cancelQueries({ queryKey: qk.recipes() });
      await qc.cancelQueries({ queryKey: qk.recipe(id) });
      const snapshot = [...qc.getQueriesData({ queryKey: qk.recipes() }), ...qc.getQueriesData({ queryKey: qk.recipe(id) })];
      const optimistic: Partial<RecipeSummary> & { id: string } = { id };
      if (patch.isFavorite !== undefined) optimistic.isFavorite = patch.isFavorite;
      if (patch.frequency !== undefined) optimistic.frequency = patch.frequency;
      patchCachedSummaries(qc, optimistic);
      return { snapshot };
    },
    onError: (_err, _vars, ctx) => {
      for (const [key, data] of ctx?.snapshot ?? []) qc.setQueryData(key, data);
    },
    onSuccess: (summary) => {
      patchCachedSummaries(qc, summaryPatch(summary));
    },
    onSettled: (_data, _err, { id, patch }) => {
      void qc.invalidateQueries({ queryKey: qk.recipes() });
      if (patch.archived !== undefined) invalidateRecipeViews(qc, id);
    },
  });
}

/** DELETE /recipes/:id (archivage ; restaurable par usePatchRecipe({ archived: false })). */
export function useDeleteRecipe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/recipes/${id}`),
    onSuccess: (_data, id) => {
      qc.setQueriesData<RecipeSummary[]>({ queryKey: qk.recipes() }, (old) => (Array.isArray(old) ? old.filter((r) => r.id !== id) : old));
      invalidateRecipeViews(qc, id);
      void qc.invalidateQueries({ queryKey: qk.history() });
    },
  });
}

/** Entrée d'une analyse de recette : texte libre, ou dictée (audio WAV conseillé) avec texte facultatif. */
export type ParseRecipeInput = ParseRecipeRequest | { audio: Blob; text?: string };

/** POST /recipes/parse → brouillon à relire (non enregistré). */
export function useParseRecipe() {
  return useMutation({
    mutationFn: (input: ParseRecipeInput) => {
      if ('audio' in input && input.audio) {
        const form = new FormData();
        const type = input.audio.type || 'audio/wav';
        const ext = type.includes('wav') ? 'wav' : type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : type.includes('mp4') || type.includes('aac') ? 'm4a' : 'bin';
        form.append('audio', input.audio, `dictee.${ext}`);
        if (input.text?.trim()) form.append('text', input.text.trim());
        return api.upload<RecipeDraft>('/recipes/parse', form);
      }
      return api.post<RecipeDraft>('/recipes/parse', { text: (input as ParseRecipeRequest).text ?? '' });
    },
  });
}

/** POST /recipes/suggest → idées de Gemini (brouillons, 503 sans IA ; `usePromos` : avec les promotions de la semaine). */
export function useSuggestRecipes() {
  return useMutation({
    mutationFn: (body: SuggestRecipesRequest = {}) => api.post<RecipeDraft[]>('/recipes/suggest', body),
  });
}

function onImageChange(qc: QueryClient, summary: RecipeSummary) {
  patchCachedSummaries(qc, summaryPatch(summary));
  void qc.invalidateQueries({ queryKey: qk.recipes() });
  void qc.invalidateQueries({ queryKey: ['week'] });
}

/** POST /recipes/:id/image/generate → photo générée par Gemini. */
export function useGenerateRecipeImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<RecipeSummary>(`/recipes/${id}/image/generate`),
    onSuccess: (summary) => onImageChange(qc, summary),
  });
}

/** POST /recipes/:id/image (multipart `image` : JPEG, PNG ou WebP, 8 Mo max). */
export function useUploadRecipeImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: Blob }) => {
      const form = new FormData();
      form.append('image', file, file instanceof File ? file.name : 'photo.jpg');
      return api.upload<RecipeSummary>(`/recipes/${id}/image`, form);
    },
    onSuccess: (summary) => onImageChange(qc, summary),
  });
}

/** DELETE /recipes/:id/image. */
export function useDeleteRecipeImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<RecipeSummary>(`/recipes/${id}/image`),
    onSuccess: (summary) => onImageChange(qc, summary),
  });
}

/** POST /recipes/starter-pack : 16 grands classiques (idempotent). */
export function useStarterPack() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<StarterPackResponse>('/recipes/starter-pack'),
    onSuccess: () => {
      invalidateRecipeViews(qc);
      void qc.invalidateQueries({ queryKey: qk.history() });
    },
  });
}

/** GET /ingredients/match?name= : produit associé et candidats du catalogue. */
export function useIngredientMatch(name: string | null | undefined, options: { enabled?: boolean } = {}) {
  const n = name?.trim() ?? '';
  return useQuery({
    queryKey: qk.ingredientMatch(n),
    queryFn: ({ signal }) => api.get<IngredientMatchResponse>('/ingredients/match', { name: n }, signal),
    enabled: !!n && (options.enabled ?? true),
    staleTime: 60_000,
  });
}

/**
 * PUT /ingredients/links/:ingredientKey : associe un produit (lien confirmé) ou oublie le lien (`null`).
 * Les coûts de toutes les recettes, des semaines et des listes de courses changent.
 */
export function useLinkIngredient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ingredientKey, productId }: { ingredientKey: string } & SetIngredientLinkRequest) =>
      api.put<IngredientMatchResponse>(`/ingredients/links/${encodeURIComponent(ingredientKey)}`, { productId }),
    onSuccess: (res) => {
      qc.setQueryData(qk.ingredientMatch(res.ingredientKey), res);
      void qc.invalidateQueries({ queryKey: ['ingredient-match'] });
      invalidateRecipeViews(qc);
      void qc.invalidateQueries({ queryKey: qk.shopping() });
    },
  });
}
