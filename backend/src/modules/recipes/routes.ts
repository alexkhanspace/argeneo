import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { IngredientMatchResponse, RecipeDetail, RecipeDraft, RecipeSummary, StarterPackResponse, Uuid } from '@shared/api-types';
import { badRequest } from '../../lib/errors';
import { audioFile, isMultipart, readMultipart } from '../../lib/multipart';
import { parse, zIdParam } from '../../lib/validate';
import { getGemini } from '../../services/gemini';
import { parseRecipeInput, suggestRecipes } from './draft';
import { deleteRecipeImage, generateRecipeImage, MAX_IMAGE_BYTES, uploadRecipeImage } from './images';
import { getIngredientMatch, matchIngredientsWithGemini, setIngredientLink } from './matching';
import {
  IngredientKeyParamSchema,
  IngredientMatchQuerySchema,
  ParseRecipeSchema,
  RecipeInputSchema,
  RecipeListQuerySchema,
  RecipePatchSchema,
  ServingsQuerySchema,
  SetLinkSchema,
  SuggestRecipesSchema,
} from './schemas';
import { archiveRecipe, createRecipe, getRecipeDetail, getRecipeSummary, listRecipes, patchRecipe, updateRecipe } from './service';
import { createStarterPack } from './starter';

/** Limite de débit des créations / modifications de recettes (par adresse IP). */
const WRITE_LIMIT = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

/** Taille maximale d'un enregistrement audio de recette dictée. */
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

// =============================================================================
// Tâches de fond (rapprochements Gemini, photo automatique)
// =============================================================================

const pending = new Set<Promise<void>>();

/** Lance une tâche après la réponse HTTP ; les erreurs sont journalisées, jamais propagées. */
function runInBackground(log: FastifyBaseLogger, label: string, task: () => Promise<unknown>): void {
  const p: Promise<void> = task()
    .then(() => undefined)
    .catch((err: unknown) => {
      log.warn({ err: (err as Error)?.message ?? String(err), task: label }, 'recettes : tâche de fond en échec');
    })
    .finally(() => {
      pending.delete(p);
    });
  pending.add(p);
}

/** Attend la fin des tâches de fond (arrêt du serveur, tests). */
export async function flushRecipeBackgroundTasks(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending]);
}

/** Après une création ou une modification : rapprochements Gemini et photo automatique éventuelle. */
async function afterRecipeWrite(app: FastifyInstance, householdId: Uuid, recipeIds: Uuid[], opts: { autoImage: boolean }): Promise<void> {
  const gemini = getGemini();
  if (!gemini.configured || !recipeIds.length) return;
  const keys = await app.db.many<{ ingredient_key: string }>('SELECT DISTINCT ingredient_key FROM recipe_ingredients WHERE recipe_id = ANY($1::uuid[])', [
    recipeIds,
  ]);
  if (keys.length) {
    runInBackground(app.log, 'ingredients.match', () =>
      matchIngredientsWithGemini(
        app.db,
        householdId,
        keys.map((k) => k.ingredient_key),
      ),
    );
  }
  if (opts.autoImage && recipeIds.length === 1) {
    const h = await app.db.maybeOne<{ auto: boolean | null }>("SELECT (settings->>'autoRecipeImages')::boolean AS auto FROM households WHERE id = $1", [
      householdId,
    ]);
    if (h?.auto) runInBackground(app.log, 'recipe.image', () => generateRecipeImage(app.db, app.config.mediaDir, householdId, recipeIds[0]));
  }
}

// =============================================================================
// Routes
// =============================================================================

/**
 * Module « recipes » — routes authentifiées montées sous /api (voir API.md).
 * Toutes les données sont filtrées sur le foyer de la session (recette d'un autre foyer = 404).
 */
export async function recipesRoutes(app: FastifyInstance) {
  app.addHook('onClose', async () => {
    await flushRecipeBackgroundTasks();
  });

  app.get('/recipes', async (req): Promise<RecipeSummary[]> => {
    const query = parse(RecipeListQuerySchema, req.query ?? {});
    return listRecipes(app.db, req.auth.householdId, query);
  });

  app.post('/recipes/starter-pack', async (req): Promise<StarterPackResponse> => {
    const res = await createStarterPack(app.db, req.auth.householdId, req.auth.userId);
    await afterRecipeWrite(
      app,
      req.auth.householdId,
      res.recipes.map((r) => r.id),
      { autoImage: false },
    );
    return res;
  });

  app.post('/recipes/parse', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req): Promise<RecipeDraft> => {
    if (isMultipart(req)) {
      const payload = await readMultipart(req, { maxFileBytes: MAX_AUDIO_BYTES });
      const audio = audioFile(payload);
      const text = payload.fields.text?.trim() || null;
      if (audio && !audio.data.length) throw badRequest("L'enregistrement audio est vide.");
      if (!audio && !text) throw badRequest('Envoyez un enregistrement audio (champ «\u00a0audio\u00a0») ou le texte de la recette.');
      if (text && text.length > 20_000) throw badRequest('Texte trop long (20 000 caractères au maximum).');
      return parseRecipeInput({ text, audio: audio ? { data: audio.data, mimeType: audio.mimetype } : null });
    }
    const body = parse(ParseRecipeSchema, req.body ?? {});
    return parseRecipeInput({ text: body.text });
  });

  app.post('/recipes/suggest', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req): Promise<RecipeDraft[]> => {
    const body = parse(SuggestRecipesSchema, req.body ?? {});
    return suggestRecipes(app.db, req.auth.householdId, body);
  });

  app.get('/recipes/:id', async (req): Promise<RecipeDetail> => {
    const { id } = parse(zIdParam, req.params);
    const { servings } = parse(ServingsQuerySchema, req.query ?? {});
    return getRecipeDetail(app.db, req.auth.householdId, id, servings);
  });

  app.post('/recipes', WRITE_LIMIT, async (req, reply) => {
    const body = parse(RecipeInputSchema, req.body ?? {});
    const id = await createRecipe(app.db, req.auth.householdId, req.auth.userId, body);
    const detail = await getRecipeDetail(app.db, req.auth.householdId, id);
    await afterRecipeWrite(app, req.auth.householdId, [id], { autoImage: true });
    return reply.code(201).send(detail);
  });

  app.put('/recipes/:id', WRITE_LIMIT, async (req): Promise<RecipeDetail> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(RecipeInputSchema, req.body ?? {});
    await updateRecipe(app.db, req.auth.householdId, req.auth.userId, id, body);
    const detail = await getRecipeDetail(app.db, req.auth.householdId, id);
    await afterRecipeWrite(app, req.auth.householdId, [id], { autoImage: false });
    return detail;
  });

  app.patch('/recipes/:id', async (req): Promise<RecipeSummary> => {
    const { id } = parse(zIdParam, req.params);
    const body = parse(RecipePatchSchema, req.body ?? {});
    await patchRecipe(app.db, req.auth.householdId, req.auth.userId, id, body);
    return getRecipeSummary(app.db, req.auth.householdId, id);
  });

  app.delete('/recipes/:id', async (req, reply) => {
    const { id } = parse(zIdParam, req.params);
    await archiveRecipe(app.db, req.auth.householdId, req.auth.userId, id);
    return reply.code(204).send();
  });

  app.post('/recipes/:id/image/generate', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req): Promise<RecipeSummary> => {
    const { id } = parse(zIdParam, req.params);
    await generateRecipeImage(app.db, app.config.mediaDir, req.auth.householdId, id);
    return getRecipeSummary(app.db, req.auth.householdId, id);
  });

  app.post('/recipes/:id/image', async (req): Promise<RecipeSummary> => {
    const { id } = parse(zIdParam, req.params);
    const payload = await readMultipart(req, { maxFileBytes: MAX_IMAGE_BYTES });
    const file = payload.files.find((f) => f.fieldname === 'image');
    if (!file) throw badRequest('Photo manquante (champ «\u00a0image\u00a0»).');
    await uploadRecipeImage(app.db, app.config.mediaDir, req.auth.householdId, id, file.data);
    return getRecipeSummary(app.db, req.auth.householdId, id);
  });

  app.delete('/recipes/:id/image', async (req): Promise<RecipeSummary> => {
    const { id } = parse(zIdParam, req.params);
    await deleteRecipeImage(app.db, app.config.mediaDir, req.auth.householdId, id);
    return getRecipeSummary(app.db, req.auth.householdId, id);
  });

  app.get('/ingredients/match', async (req): Promise<IngredientMatchResponse> => {
    const { name } = parse(IngredientMatchQuerySchema, req.query ?? {});
    return getIngredientMatch(app.db, req.auth.householdId, name);
  });

  app.put('/ingredients/links/:ingredientKey', async (req): Promise<IngredientMatchResponse> => {
    const { ingredientKey } = parse(IngredientKeyParamSchema, req.params);
    const { productId } = parse(SetLinkSchema, req.body ?? {});
    return setIngredientLink(app.db, req.auth.householdId, ingredientKey, productId);
  });
}
