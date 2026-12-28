import type { Uuid } from '@shared/api-types';
import type { Db } from '../../db/pool';
import { badRequest, geminiUnavailable, notFound } from '../../lib/errors';
import { deleteMedia, extForMime, saveMedia } from '../../lib/media';
import { getGemini, type GeminiClient } from '../../services/gemini';
import { mainIngredientNames } from './service';

/**
 * Photos de recettes, stockées sous MEDIA_DIR/recipes/ (lib/media.ts) :
 *   - générées par Gemini (une fois par recette, à la demande ou automatiquement) ;
 *   - envoyées par le foyer (JPEG, PNG ou WebP, 8 Mo maximum).
 * L'ancienne photo est supprimée du disque après l'enregistrement de la nouvelle.
 */

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Type réel d'une image d'après ses premiers octets (le type annoncé par le navigateur n'est pas fiable). */
export function sniffImageMime(data: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length >= 12 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

/** Remplace la photo d'une recette (fichier déjà validé). */
async function replaceImage(db: Db, mediaDir: string, householdId: Uuid, recipeId: Uuid, data: Buffer, mime: string, source: 'generated' | 'upload'): Promise<void> {
  const rel = await saveMedia(mediaDir, 'recipes', data, mime);
  let old: string | null = null;
  try {
    old = await db.tx(async (tx) => {
      const cur = await tx.maybeOne<{ image_path: string | null }>('SELECT image_path FROM recipes WHERE id = $1 AND household_id = $2 FOR UPDATE', [
        recipeId,
        householdId,
      ]);
      if (!cur) throw notFound('Recette introuvable.');
      await tx.exec('UPDATE recipes SET image_path = $3, image_source = $4, updated_at = now() WHERE id = $1 AND household_id = $2', [
        recipeId,
        householdId,
        rel,
        source,
      ]);
      return cur.image_path;
    });
  } catch (err) {
    await deleteMedia(mediaDir, rel).catch(() => undefined);
    throw err;
  }
  if (old && old !== rel) await deleteMedia(mediaDir, old).catch(() => undefined);
}

/** Texte du prompt image (sans aucune donnée personnelle). */
export function recipeImagePrompt(title: string, description: string | null, ingredients: string[]): string {
  const parts = [
    `Photo culinaire appétissante de « ${title} », plat fait maison`,
    description ? `(${description.replace(/\s+/g, ' ').slice(0, 200)})` : null,
    ingredients.length ? `. Ingrédients principaux visibles : ${ingredients.join(', ')}` : null,
    '. Servi dans une assiette ou un plat de service sur une table de cuisine familiale, lumière naturelle douce, style magazine culinaire, vue de trois quarts, couleurs naturelles. Sans texte, sans logo, sans personne ni mains.',
  ];
  return parts.filter(Boolean).join(' ').replace(/\s+\./g, '.').replace(/\s{2,}/g, ' ');
}

/** POST /recipes/:id/image/generate : photo générée par Gemini (4:3). 503 sans Gemini. */
export async function generateRecipeImage(db: Db, mediaDir: string, householdId: Uuid, recipeId: Uuid, opts: { gemini?: GeminiClient } = {}): Promise<void> {
  const recipe = await db.maybeOne<{ title: string; description: string | null }>(
    'SELECT title, description FROM recipes WHERE id = $1 AND household_id = $2',
    [recipeId, householdId],
  );
  if (!recipe) throw notFound('Recette introuvable.');
  const gemini = opts.gemini ?? getGemini();
  if (!gemini.configured) throw geminiUnavailable("L'assistant IA n'est pas configuré (clé GEMINI_API_KEY absente)\u00a0: ajoutez plutôt une photo depuis votre téléphone.");
  const ingredients = await mainIngredientNames(db, recipeId, 6);
  const image = await gemini.generateImage({
    label: 'recipe.image',
    prompt: recipeImagePrompt(recipe.title, recipe.description, ingredients),
    aspectRatio: '4:3',
  });
  const mime = sniffImageMime(image.data) ?? image.mimeType;
  if (!extForMime(mime) || !image.data.length) throw geminiUnavailable("L'assistant IA n'a pas renvoyé d'image exploitable. Réessayez dans un instant.");
  await replaceImage(db, mediaDir, householdId, recipeId, image.data, mime, 'generated');
}

/** POST /recipes/:id/image : photo envoyée par le foyer (JPEG, PNG ou WebP). */
export async function uploadRecipeImage(db: Db, mediaDir: string, householdId: Uuid, recipeId: Uuid, data: Buffer): Promise<void> {
  const exists = await db.maybeOne('SELECT 1 FROM recipes WHERE id = $1 AND household_id = $2', [recipeId, householdId]);
  if (!exists) throw notFound('Recette introuvable.');
  if (!data.length) throw badRequest('Le fichier envoyé est vide.');
  const mime = sniffImageMime(data);
  if (!mime) throw badRequest('Format de photo non pris en charge\u00a0: envoyez une image JPEG, PNG ou WebP (les photos HEIC de l’iPhone doivent être converties).');
  await replaceImage(db, mediaDir, householdId, recipeId, data, mime, 'upload');
}

/** DELETE /recipes/:id/image : retire la photo (repli visuel emoji + dégradé côté front). */
export async function deleteRecipeImage(db: Db, mediaDir: string, householdId: Uuid, recipeId: Uuid): Promise<void> {
  const old = await db.tx(async (tx) => {
    const cur = await tx.maybeOne<{ image_path: string | null }>('SELECT image_path FROM recipes WHERE id = $1 AND household_id = $2 FOR UPDATE', [
      recipeId,
      householdId,
    ]);
    if (!cur) throw notFound('Recette introuvable.');
    if (cur.image_path) {
      await tx.exec('UPDATE recipes SET image_path = NULL, image_source = NULL, updated_at = now() WHERE id = $1 AND household_id = $2', [recipeId, householdId]);
    }
    return cur.image_path;
  });
  if (old) await deleteMedia(mediaDir, old).catch(() => undefined);
}
