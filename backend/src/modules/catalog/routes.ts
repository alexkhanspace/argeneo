import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { CatalogImportDto, CreateProductRequest, DealsResponse, PriceSource, UpdateProductRequest } from '@shared/api-types';
import { RAYON_CODES } from '../../domain/reference';
import { badRequest, tooLarge } from '../../lib/errors';
import { isMultipart } from '../../lib/multipart';
import { parse, zCsvList, zIdParam, zQueryBool, zUuid } from '../../lib/validate';
import { getDeals } from './deals';
import { createCatalogImport, importSourceFor, inspectCatalogFile, runCatalogImport } from './import';
import { assertOffEligible, enrichProduct } from './off';
import {
  createCustomProduct,
  createFreshPack,
  deleteCustomProduct,
  getCatalogStats,
  getImport,
  getProductDetail,
  getVisibleProduct,
  listImports,
  listPromos,
  searchProducts,
  updateProduct,
} from './service';

/** Taille maximale d'un export (CSV ou Excel) envoyé par le navigateur. */
export const MAX_IMPORT_BYTES = 80 * 1024 * 1024;

// fetch utilisé pour Open Food Facts (remplaçable dans les tests).
let offFetch: typeof fetch | null = null;
export function setOffFetch(impl: typeof fetch | null): void {
  offFetch = impl;
}

const zSource = z.enum(['drive', 'magasin', 'auto'], {
  errorMap: () => ({ message: 'source attendue : « drive », « magasin » ou « auto » (déduite de la colonne « site »)' }),
});
const zProductId = z.object({ id: z.coerce.number().int('identifiant invalide').positive('identifiant invalide') });
const zBaseUnit = z.enum(['g', 'ml', 'piece']);

const SearchQuerySchema = z.object({
  q: z.string().max(200).optional(),
  rayon: z.enum(RAYON_CODES).optional(),
  food: zQueryBool.optional(),
  availableOnly: zQueryBool.optional(),
  custom: zQueryBool.optional(),
  promo: zQueryBool.optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const PromoQuerySchema = z.object({
  rayon: z.enum(RAYON_CODES).optional(),
  food: zQueryBool.optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

/** GET /api/deals : bons plans (limite des listes, personnes dont on respecte allergies et régimes). */
const DealsQuerySchema = z.object({
  limit: z.coerce.number().int('nombre entier attendu').min(1, 'au moins 1').max(100, '100 au maximum').optional(),
  forPersonIds: zCsvList.pipe(z.array(zUuid).max(50)).optional(),
});

const UpdateProductSchema = z
  .object({
    packQty: z.number().positive().max(1_000_000).nullable().optional(),
    packUnit: zBaseUnit.nullable().optional(),
    packCount: z.number().int().min(1).max(1000).nullable().optional(),
    rayon: z.enum(RAYON_CODES).optional(),
    isFood: z.boolean().optional(),
    label: z.string().trim().min(1, 'libellé vide').max(200).optional(),
    priceCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
  })
  .strict();

const CreateProductSchema = z
  .object({
    label: z.string().trim().min(1, 'libellé obligatoire').max(200),
    rayon: z.enum(RAYON_CODES).optional(),
    isFood: z.boolean().optional(),
    priceCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
    packQty: z.number().positive().max(1_000_000).nullable().optional(),
    packUnit: zBaseUnit.nullable().optional(),
    packCount: z.number().int().min(1).max(1000).nullable().optional(),
  })
  .strict();

/**
 * Reçoit le multipart (champ « file » en flux vers un fichier temporaire + champ « source »
 * facultatif), puis lit l'en-tête pour refuser tout de suite un fichier qui n'est pas un export
 * Leclerc, ou un ancien export (sans colonne « site ») envoyé sans source.
 */
async function receiveUpload(req: FastifyRequest): Promise<{ filePath: string; filename: string; source: PriceSource | 'unified' }> {
  if (!isMultipart(req)) throw badRequest('Envoi de fichier attendu (multipart/form-data, champ « file »).');
  const fields: Record<string, string> = {};
  let filePath: string | null = null;
  let filename = 'catalogue.csv';
  try {
    for await (const part of req.parts({ limits: { fileSize: MAX_IMPORT_BYTES, files: 1, fields: 10 } })) {
      if (part.type === 'file') {
        if (part.fieldname !== 'file' || filePath) {
          part.file.resume();
          continue;
        }
        filename = path.basename(part.filename || filename).slice(0, 200);
        filePath = path.join(os.tmpdir(), `kourses-import-${crypto.randomUUID()}.upload`);
        await pipeline(part.file, fs.createWriteStream(filePath));
        if (part.file.truncated) throw tooLarge('Fichier trop volumineux (80 Mo maximum).');
      } else {
        fields[part.fieldname] = String(part.value ?? '');
      }
    }
    if (!filePath) throw badRequest('Fichier attendu (champ « file », export Leclerc .csv ou .xlsx).');
    const query = (req.query ?? {}) as Record<string, unknown>;
    const raw = String(fields.source || query.source || '').trim().toLowerCase();
    const requested = raw ? parse(z.object({ source: zSource }), { source: raw }).source : 'auto';
    const info = await inspectCatalogFile(filePath, filename);
    return { filePath, filename, source: importSourceFor(info, requested) };
  } catch (err) {
    if (filePath) await fs.promises.rm(filePath, { force: true });
    if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw tooLarge('Fichier trop volumineux (80 Mo maximum).');
    throw err;
  }
}

/**
 * Module « catalog » — routes authentifiées montées sous /api (voir API.md).
 */
export async function catalogRoutes(app: FastifyInstance) {
  let running: Promise<CatalogImportDto> | null = null;
  // À l'arrêt, laisser l'import en cours se terminer (ou échouer proprement).
  app.addHook('onClose', async () => {
    if (running) await running.catch(() => undefined);
  });

  // --- Imports ------------------------------------------------------------------
  // Catalogue Leclerc global (partagé par tous les foyers) : import réservé à l'administrateur.
  app.post('/catalog/import', { preHandler: app.requireAdmin }, async (req, reply) => {
    const upload = await receiveUpload(req);
    let created: CatalogImportDto;
    try {
      created = await createCatalogImport(app.db, { source: upload.source, filename: upload.filename, userId: req.auth.userId });
    } catch (err) {
      await fs.promises.rm(upload.filePath, { force: true });
      throw err;
    }
    const task: Promise<CatalogImportDto> = runCatalogImport(app.db, created.id, {
      source: upload.source,
      filePath: upload.filePath,
      filename: upload.filename,
      userId: req.auth.userId,
    })
      .catch((err) => {
        req.log.error({ err }, 'import du catalogue en échec');
        return getImport(app.db, created.id);
      })
      .finally(async () => {
        await fs.promises.rm(upload.filePath, { force: true }).catch(() => undefined);
        if (running === task) running = null;
      });
    running = task;
    return reply.code(202).send(created);
  });

  app.get('/catalog/imports', async () => listImports(app.db));

  app.get('/catalog/imports/:id', async (req) => {
    const { id } = parse(zIdParam, req.params);
    return getImport(app.db, id);
  });

  app.get('/catalog/stats', async (req) => getCatalogStats(app.db, req.auth.householdId));

  // --- Produits ---------------------------------------------------------------
  app.get('/catalog/products', async (req) => {
    const q = parse(SearchQuerySchema, req.query);
    return searchProducts(app.db, req.auth.householdId, q);
  });

  app.get('/catalog/promos', async (req) => {
    const q = parse(PromoQuerySchema, req.query);
    return listPromos(app.db, req.auth.householdId, q);
  });

  // Bons plans : promotions alimentaires utiles en cuisine + recettes du foyer qui en profitent.
  app.get('/deals', async (req): Promise<DealsResponse> => {
    const q = parse(DealsQuerySchema, req.query ?? {});
    return getDeals(app.db, req.auth.householdId, { limit: q.limit, forPersonIds: q.forPersonIds });
  });

  app.post('/catalog/products', async (req, reply) => {
    const body = parse(CreateProductSchema, req.body) as CreateProductRequest;
    const detail = await createCustomProduct(app.db, req.auth.householdId, body);
    return reply.code(201).send(detail);
  });

  app.post('/catalog/fresh-pack', async (req) => createFreshPack(app.db, req.auth.householdId));

  app.get('/catalog/products/:id', async (req) => {
    const { id } = parse(zProductId, req.params);
    return getProductDetail(app.db, req.auth.householdId, id);
  });

  app.patch('/catalog/products/:id', async (req) => {
    const { id } = parse(zProductId, req.params);
    const body = parse(UpdateProductSchema, req.body ?? {}) as UpdateProductRequest;
    // Produit Leclerc (partagé par tous les foyers) : correction réservée à l'administrateur (403 sinon),
    // contrôlé dans updateProduct ; les produits perso du foyer se corrigent librement.
    return updateProduct(app.db, req.auth.householdId, id, body, { isAdmin: req.auth.isAdmin === true });
  });

  app.delete('/catalog/products/:id', async (req, reply) => {
    const { id } = parse(zProductId, req.params);
    await deleteCustomProduct(app.db, req.auth.householdId, id);
    return reply.code(204).send();
  });

  app.post('/catalog/products/:id/enrich', async (req) => {
    const { id } = parse(zProductId, req.params);
    const p = await getVisibleProduct(app.db, req.auth.householdId, id);
    assertOffEligible(p);
    await enrichProduct(app.db, id, {
      userAgent: app.config.offUserAgent,
      householdId: req.auth.householdId,
      fetchImpl: offFetch ?? undefined,
    });
    return getProductDetail(app.db, req.auth.householdId, id);
  });
}
