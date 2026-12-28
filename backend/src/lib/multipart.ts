import type { FastifyRequest } from 'fastify';
import { badRequest, tooLarge } from './errors';

export interface UploadedFile {
  fieldname: string;
  filename: string;
  mimetype: string;
  data: Buffer;
}

export interface MultipartPayload {
  fields: Record<string, string>;
  files: UploadedFile[];
}

/** true si la requête est en multipart/form-data. */
export function isMultipart(req: FastifyRequest): boolean {
  return (req.headers['content-type'] ?? '').toLowerCase().startsWith('multipart/form-data');
}

/**
 * Lit entièrement une requête multipart en mémoire (audio, photo : petits fichiers).
 * Pour les gros CSV du catalogue, utiliser `req.file()` en flux (voir module catalog).
 */
export async function readMultipart(
  req: FastifyRequest,
  opts: { maxFileBytes?: number; maxFiles?: number } = {},
): Promise<MultipartPayload> {
  const maxFileBytes = opts.maxFileBytes ?? 15 * 1024 * 1024;
  if (!isMultipart(req)) throw badRequest('Envoi de fichier attendu (multipart/form-data).');
  const fields: Record<string, string> = {};
  const files: UploadedFile[] = [];
  // maxFiles borne la mémoire retenue par requête (sinon : limite globale de app.ts, 5 fichiers).
  const limits = { fileSize: maxFileBytes, ...(opts.maxFiles ? { files: opts.maxFiles } : {}) };
  try {
    for await (const part of req.parts({ limits })) {
      if (part.type === 'file') {
        const data = await part.toBuffer();
        if (part.file.truncated) throw tooLarge();
        files.push({ fieldname: part.fieldname, filename: part.filename, mimetype: part.mimetype, data });
      } else {
        fields[part.fieldname] = String(part.value ?? '');
      }
    }
  } catch (err) {
    if (opts.maxFiles && (err as { code?: string }).code === 'FST_FILES_LIMIT') {
      throw badRequest(opts.maxFiles === 1 ? 'Un seul fichier attendu.' : `Trop de fichiers (${opts.maxFiles} au maximum).`);
    }
    throw err;
  }
  return { fields, files };
}

/** Récupère le fichier audio (champ "audio") d'un payload, ou null. */
export function audioFile(payload: MultipartPayload): UploadedFile | null {
  return payload.files.find((f) => f.fieldname === 'audio') ?? null;
}
