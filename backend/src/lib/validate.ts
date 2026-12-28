import { z, type ZodTypeAny } from 'zod';
import { badRequest } from './errors';

/**
 * Valide `data` avec un schéma zod ; lève une 400 avec un message français
 * listant les champs invalides.
 *
 *   const body = parse(CreateRecipeSchema, req.body);
 */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fields = result.error.issues.map((i) => {
    const where = i.path.length ? i.path.join('.') : 'requête';
    return `${where}\u00a0: ${i.message}`;
  });
  throw badRequest(`Données invalides (${fields.slice(0, 5).join('\u202f; ')}).`, result.error.issues);
}

// --- Briques réutilisables ----------------------------------------------------
export const zIsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date attendue au format AAAA-MM-JJ');
export const zUuid = z.string().uuid('identifiant invalide');
export const zMealSlot = z.enum(['breakfast', 'lunch', 'dinner']);
export const zCents = z.number().int().min(0);
/** Paramètre de requête booléen ("true"/"false"/"1"/"0"). */
export const zQueryBool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');
/** Paramètre de requête numérique. */
export const zQueryInt = z.coerce.number().int();
/** Liste séparée par des virgules dans une query string. */
export const zCsvList = z
  .union([z.string(), z.array(z.string())])
  .transform((v) => (Array.isArray(v) ? v : v.split(',')).map((s) => s.trim()).filter(Boolean));
export const zIdParam = z.object({ id: zUuid });
