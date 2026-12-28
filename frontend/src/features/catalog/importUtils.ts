import type { CatalogImportDto, PriceSource } from '@shared/api-types';

/** Taille maximale acceptée par le serveur. */
export const MAX_IMPORT_BYTES = 80 * 1024 * 1024;

/**
 * Nombre de lignes de données d'un CSV (en-tête exclu), compté en flux dans le navigateur
 * pour estimer l'avancement de l'import côté serveur.
 */
export async function countCsvRows(file: File, signal?: AbortSignal): Promise<number> {
  const reader = file.stream().getReader();
  let lines = 0;
  let last = 10;
  try {
    for (;;) {
      if (signal?.aborted) throw new DOMException('Annulé', 'AbortError');
      const { done, value } = await reader.read();
      if (done) break;
      if (!value.length) continue;
      let i = value.indexOf(10);
      while (i !== -1) {
        lines++;
        i = value.indexOf(10, i + 1);
      }
      last = value[value.length - 1];
    }
  } finally {
    reader.releaseLock();
  }
  if (last !== 10) lines++;
  return Math.max(0, lines - 1);
}

/** Source probable d'après le nom du fichier (« belfort_magasin_h01.csv » -> magasin). */
export function guessSource(filename: string): PriceSource | null {
  const n = filename.toLowerCase();
  if (n.includes('magasin') || n.includes('_h0')) return 'magasin';
  if (n.includes('drive') || n.includes('_d0')) return 'drive';
  return null;
}

/** Fichier Excel (.xlsx) ? */
export function isXlsx(file: File): boolean {
  return file.name.toLowerCase().endsWith('.xlsx') || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
}

/** Vérifie qu'un fichier ressemble à un export Leclerc (.xlsx ou .csv) ; message d'erreur français sinon. */
export function checkImportFile(file: File): string | null {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xls')) return 'Ancien format Excel (.xls) non pris en charge : enregistrez le fichier en .xlsx ou en .csv.';
  if (!isXlsx(file) && !name.endsWith('.csv') && !name.endsWith('.txt') && file.type !== 'text/csv')
    return 'Choisissez un export Leclerc (.xlsx ou .csv).';
  if (file.size === 0) return 'Le fichier est vide.';
  if (file.size > MAX_IMPORT_BYTES) return 'Fichier trop volumineux (80 Mo maximum).';
  return null;
}

// Estimations du nombre de lignes par import (survit à un rechargement de la page).
const ESTIMATE_KEY = 'kourses:catalog-import-estimates';
const estimates = new Map<string, number>();

function loadEstimates(): void {
  if (estimates.size) return;
  try {
    const raw = window.sessionStorage.getItem(ESTIMATE_KEY);
    if (!raw) return;
    for (const [id, n] of Object.entries(JSON.parse(raw) as Record<string, number>)) {
      if (typeof n === 'number' && Number.isFinite(n)) estimates.set(id, n);
    }
  } catch {
    // stockage indisponible (navigation privée) : estimation en mémoire seulement
  }
}

export function rememberEstimate(importId: string, rows: number): void {
  loadEstimates();
  estimates.set(importId, rows);
  try {
    const recent = [...estimates.entries()].slice(-10);
    window.sessionStorage.setItem(ESTIMATE_KEY, JSON.stringify(Object.fromEntries(recent)));
  } catch {
    // ignoré
  }
}

export function estimateFor(importId: string): number | null {
  loadEstimates();
  return estimates.get(importId) ?? null;
}

/** Avancement (0–1) d'un import en cours, null si inconnu. */
export function importProgress(imp: CatalogImportDto, estimate: number | null): number | null {
  if (imp.status !== 'running') return 1;
  if (!estimate || estimate <= 0) return null;
  return Math.min(0.99, imp.rowsTotal / estimate);
}

/** Durée d'un import terminé (« 3 s », « 1 min 12 s »). */
export function importDuration(imp: CatalogImportDto): string | null {
  if (!imp.finishedAt) return null;
  const ms = new Date(imp.finishedAt).getTime() - new Date(imp.startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s}\u00A0s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m}\u00A0min ${rest}\u00A0s` : `${m}\u00A0min`;
}
