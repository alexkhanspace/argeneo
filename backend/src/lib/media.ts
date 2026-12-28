import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Fichiers médias (photos de recettes) stockés sous MEDIA_DIR et servis
 * publiquement (noms aléatoires non devinables) par GET /api/media/<relPath>.
 */

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export function extForMime(mime: string): string | null {
  return EXT_BY_MIME[mime.toLowerCase()] ?? null;
}

/** Enregistre un fichier, renvoie le chemin relatif (ex. "recipes/ab12….png"). */
export async function saveMedia(mediaDir: string, subdir: string, data: Buffer, mime: string): Promise<string> {
  const ext = extForMime(mime);
  if (!ext) throw new Error(`Type de fichier non pris en charge : ${mime}`);
  const rel = path.posix.join(subdir, `${crypto.randomUUID()}.${ext}`);
  const abs = path.join(mediaDir, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, data);
  return rel;
}

export async function deleteMedia(mediaDir: string, rel: string | null | undefined): Promise<void> {
  if (!rel) return;
  const abs = path.resolve(mediaDir, rel);
  if (!abs.startsWith(path.resolve(mediaDir) + path.sep)) return; // garde-fou
  await fs.rm(abs, { force: true });
}

/** URL publique d'un média (null si pas de fichier). */
export function mediaUrl(rel: string | null | undefined): string | null {
  return rel ? `/api/media/${rel}` : null;
}
