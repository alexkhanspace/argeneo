import fs from 'node:fs';
import { parse } from 'csv-parse';
import { HttpError } from '../../lib/errors';

/**
 * Lecture en flux d'un export Leclerc, CSV (« ; », UTF-8 ou Latin-1) ou Excel (.xlsx) :
 * chaque enregistrement est un tableau de cellules en texte (en-tête compris), quel que
 * soit le format. Le décodage métier (colonnes, prix, promotions) est fait ensuite par
 * import.ts, identique pour les deux formats.
 *
 * Excel : exceljs (WorkbookReader en flux, première feuille uniquement). Les nombres sont
 * convertis en texte (« 11.99 »), les dates en « AAAA-MM-JJ », les formules en leur résultat.
 */

export type CatalogFileFormat = 'csv' | 'xlsx';

/** Signature du fichier : « PK » (zip) = xlsx, D0 CF 11 E0 = ancien Excel (.xls), sinon texte. */
export async function detectFileFormat(filePath: string, filename?: string | null): Promise<CatalogFileFormat> {
  const fh = await fs.promises.open(filePath, 'r');
  let head: Buffer;
  try {
    const buf = Buffer.alloc(8);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    head = buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
  if (head.length === 0) throw new HttpError(400, 'validation', 'Le fichier est vide.');
  if (head[0] === 0x50 && head[1] === 0x4b) return 'xlsx';
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
    throw new HttpError(
      400,
      'validation',
      'Format Excel 97-2003 (.xls) non pris en charge : enregistrez le fichier au format .xlsx ou .csv.',
    );
  }
  if (filename && /\.xlsx$/i.test(filename)) {
    throw new HttpError(400, 'validation', 'Fichier Excel (.xlsx) illisible : il semble endommagé ou incomplet.');
  }
  return 'csv';
}

/** UTF-8 (avec ou sans BOM) sinon Latin-1 (exports Windows). */
export async function detectEncoding(filePath: string): Promise<'utf8' | 'latin1'> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(256 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, bytesRead), { stream: true });
      return 'utf8';
    } catch {
      return 'latin1';
    }
  } finally {
    await fh.close();
  }
}

// -----------------------------------------------------------------------------
// CSV
// -----------------------------------------------------------------------------

async function* readCsv(filePath: string): AsyncGenerator<string[]> {
  const encoding = await detectEncoding(filePath);
  const input = fs.createReadStream(filePath, { encoding });
  const parser = input.pipe(parse({ bom: true, delimiter: ';', relax_quotes: true, relax_column_count: true, skip_empty_lines: true }));
  try {
    for await (const rec of parser as AsyncIterable<string[]>) yield rec;
  } finally {
    // Lecture interrompue (en-tête seul, erreur) : libérer le fichier.
    input.destroy();
    parser.destroy();
  }
}

// -----------------------------------------------------------------------------
// Excel
// -----------------------------------------------------------------------------

type ExcelJsModule = typeof import('exceljs');
let excelJs: Promise<ExcelJsModule> | null = null;

/** exceljs est chargé à la demande (module volumineux, inutile au démarrage du serveur). */
function loadExcelJs(): Promise<ExcelJsModule> {
  excelJs ??= import('exceljs').then((m) => ((m as unknown as { default?: ExcelJsModule }).default ?? m) as ExcelJsModule);
  return excelJs;
}

/** Valeur de cellule exceljs -> texte. */
export function cellText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as { richText?: { text?: string }[]; result?: unknown; formula?: string; sharedFormula?: string; text?: unknown; error?: unknown };
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text ?? '').join('');
    if ('result' in o && o.result !== undefined) return cellText(o.result);
    if (typeof o.formula === 'string') return o.formula; // libellé commençant par « = » interprété comme formule
    if (typeof o.sharedFormula === 'string') return '';
    if (o.text !== undefined) return cellText(o.text);
    if (o.error !== undefined) return '';
  }
  return String(v);
}

/**
 * Flux d'une feuille qu'exceljs a recopiée, décompressée, dans un fichier temporaire (tmp-<pid>-*, via le
 * module « tmp ») : c'est le cas quand la feuille précède xl/sharedStrings.xml dans le zip (ordre d'Excel).
 */
function deferredSheetStream(sheet: unknown): fs.ReadStream | null {
  const it = (sheet as { iterator?: unknown } | null)?.iterator;
  return it instanceof fs.ReadStream && typeof it.path === 'string' ? it : null;
}

/**
 * Fin de lecture (complète, interrompue après l'en-tête ou en erreur). exceljs ne ferme et ne supprime la
 * copie temporaire d'une feuille (tempFileCleanupCallback) que lorsqu'on reprend son générateur après
 * cette feuille : sans cela, chaque import laissait la feuille décompressée sur le disque (descripteur
 * ouvert compris) jusqu'à l'arrêt du service. Pour les feuilles différées, le zip est déjà entièrement
 * lu : reprendre le générateur jusqu'au bout ne fait que libérer les copies, sans lire les autres feuilles.
 */
async function releaseXlsx(sheets: AsyncIterator<unknown>, current: unknown): Promise<void> {
  const stream = deferredSheetStream(current);
  if (!stream) {
    await sheets.return?.(undefined)?.catch(() => undefined);
    return;
  }
  const copies = [String(stream.path)];
  try {
    stream.destroy();
    for (let next = await sheets.next(); !next.done; next = await sheets.next()) {
      const other = deferredSheetStream(next.value);
      if (other) {
        other.destroy();
        copies.push(String(other.path));
      }
    }
  } catch {
    // Nettoyage au mieux : la lecture elle-même est terminée.
  }
  // exceljs ferme puis supprime ses copies de façon asynchrone : supprimer tout de suite (au besoin à sa place).
  await Promise.all(copies.map((p) => fs.promises.rm(p, { force: true }).catch(() => undefined)));
}

/**
 * Lecture en flux d'un .xlsx, avec nouvel essai si exceljs échoue au démarrage sur une course
 * interne (« Cannot read properties of undefined (reading 'sheets') » : feuille rencontrée avant le
 * classeur dans l'archive, aléatoire) — jamais après la première ligne lue.
 */
async function* readXlsx(filePath: string): AsyncGenerator<string[]> {
  for (let attempt = 1; ; attempt++) {
    let yielded = false;
    try {
      for await (const record of readXlsxOnce(filePath)) {
        yielded = true;
        yield record;
      }
      return;
    } catch (err) {
      const racy = /reading 'sheets'/.test((err as Error)?.message ?? '');
      if (yielded || !racy || attempt >= 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, 40 * attempt));
    }
  }
}

async function* readXlsxOnce(filePath: string): AsyncGenerator<string[]> {
  const ExcelJS = await loadExcelJs();
  let reader: InstanceType<ExcelJsModule['stream']['xlsx']['WorkbookReader']>;
  try {
    reader = new ExcelJS.stream.xlsx.WorkbookReader(filePath, {
      entries: 'emit',
      sharedStrings: 'cache',
      worksheets: 'emit',
      styles: 'ignore',
      hyperlinks: 'ignore',
    });
  } catch (err) {
    throw new HttpError(400, 'validation', `Fichier Excel illisible : ${(err as Error).message}`);
  }
  const sheets = (reader as unknown as AsyncIterable<AsyncIterable<unknown>>)[Symbol.asyncIterator]();
  let sheet: AsyncIterable<unknown> | null = null;
  try {
    // Première feuille uniquement.
    const first = await sheets.next();
    if (first.done) return;
    sheet = first.value;
    for await (const row of sheet) {
      const values = (row as { values: unknown[] }).values;
      if (!Array.isArray(values) || values.length < 2) continue;
      const out = new Array<string>(values.length - 1);
      for (let i = 1; i < values.length; i++) out[i - 1] = cellText(values[i]);
      if (out.every((c) => c.trim() === '')) continue;
      yield out;
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'validation', `Fichier Excel illisible : ${(err as Error).message}`);
  } finally {
    await releaseXlsx(sheets, sheet);
  }
}

/** Enregistrements du fichier (en-tête en premier), en flux. */
export function readCatalogRecords(filePath: string, format: CatalogFileFormat): AsyncGenerator<string[]> {
  return format === 'xlsx' ? readXlsx(filePath) : readCsv(filePath);
}

/** Première ligne non vide du fichier (en-tête), sans lire le reste. */
export async function readHeaderRecord(filePath: string, format: CatalogFileFormat): Promise<string[] | null> {
  const it = readCatalogRecords(filePath, format);
  try {
    const first = await it.next();
    return first.done ? null : first.value;
  } finally {
    await it.return(undefined);
  }
}
