/**
 * Photos des PDF : les photos de recettes (/api/media/…, JPEG, PNG ou WebP) sont téléchargées,
 * recadrées au format voulu et réencodées en JPEG dans un canevas. react-pdf ne lit ni le WebP
 * ni les URL protégées par cookie : on lui donne une data URL, plus légère qu'une photo brute.
 * En cas d'échec, `null` : le document affiche le visuel de repli.
 */

/** Résolution d'impression : pixels par point PDF. */
const PX_PER_PT = 2.4;
const MAX_SIDE_PX = 1600;

async function decode(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // Repli sur <img> (anciens Safari).
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/**
 * Photo recadrée « cover » au ratio largeur/hauteur demandé (en points PDF), en data URL JPEG.
 * `null` si l'image est absente, illisible ou trop petite.
 */
export async function loadPhoto(url: string | null | undefined, widthPt: number, heightPt: number, signal?: AbortSignal): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { credentials: 'same-origin', signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    const img = await decode(blob);
    try {
      if (img.width < 8 || img.height < 8) return null;
      const ratio = widthPt / heightPt;
      // Zone source recadrée au ratio cible, centrée.
      let sw = img.width;
      let sh = img.width / ratio;
      if (sh > img.height) {
        sh = img.height;
        sw = img.height * ratio;
      }
      const sx = (img.width - sw) / 2;
      const sy = (img.height - sh) / 2;
      let outW = Math.min(sw, widthPt * PX_PER_PT);
      let outH = outW / ratio;
      const scale = Math.min(1, MAX_SIDE_PX / Math.max(outW, outH));
      outW = Math.max(1, Math.round(outW * scale));
      outH = Math.max(1, Math.round(outH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img.source, sx, sy, sw, sh, 0, 0, outW, outH);
      return canvas.toDataURL('image/jpeg', 0.86);
    } finally {
      img.close();
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return null;
  }
}

/** Exécute `task` sur chaque élément avec au plus `limit` tâches simultanées (ordre conservé). */
export async function mapLimit<T, R>(items: T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await task(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}
