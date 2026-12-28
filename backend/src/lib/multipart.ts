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
export async function readMultipart(req: FastifyRequest, opts: { maxFileBytes?: number } = {}): Promise<MultipartPayload> {
  const maxFileBytes = opts.maxFileBytes ?? 15 * 1024 * 1024;
  if (!isMultipart(req)) throw badRequest('Envoi de fichier attendu (multipart/form-data).');
  const fields: Record<string, string> = {};
  const files: UploadedFile[] = [];
  for await (const part of req.parts({ limits: { fileSize: maxFileBytes } })) {
    if (part.type === 'file') {
      const data = await part.toBuffer();
      if (part.file.truncated) throw tooLarge();
      files.push({ fieldname: part.fieldname, filename: part.filename, mimetype: part.mimetype, data });
    } else {
      fields[part.fieldname] = String(part.value ?? '');
    }
  }
  return { fields, files };
}

/** Récupère le fichier audio (champ "audio") d'un payload, ou null. */
export function audioFile(payload: MultipartPayload): UploadedFile | null {
  return payload.files.find((f) => f.fieldname === 'audio') ?? null;
}
