import type { ShoppingItemDto, ShoppingListDetail } from '@shared/api-types';
import { RAYON_BY_CODE } from '../../domain/reference';
import { formatEurosFr } from '../../domain/budget';
import { addDays, todayParis } from '../../lib/dates';

/**
 * Export d'une liste de courses (GET /shopping/lists/:id/export) — fonctions PURES :
 *   - texte lisible à partager (WhatsApp, SMS, e-mail), groupé par rayon dans l'ordre de
 *     parcours, cases « ☐ » / « ☑ », quantités, prix et totaux ;
 *   - CSV « ; » en UTF-8 avec BOM (Excel) : rayon;article;quantité;paquets;prix unitaire;total;coché.
 */

const NBSP = '\u00a0';
const COLON = `${NBSP}:`;
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

export type ExportFormat = 'txt' | 'csv';

/** Date de référence du fichier : lundi de la semaine liée, sinon date de création (Paris). */
export function exportDate(list: Pick<ShoppingListDetail, 'weekStartDate' | 'createdAt'>): string {
  return list.weekStartDate ?? todayParis(new Date(list.createdAt));
}

/** « kourses-courses-2026-12-28.txt » */
export function exportFilename(list: Pick<ShoppingListDetail, 'weekStartDate' | 'createdAt'>, format: ExportFormat): string {
  return `kourses-courses-${exportDate(list)}.${format}`;
}

export function exportContentType(format: ExportFormat): string {
  return format === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8';
}

function dayMonth(iso: string): { d: number; m: number } {
  return { d: Number(iso.slice(8, 10)), m: Number(iso.slice(5, 7)) };
}

/** « du 4 au 10 janvier », « du 28 décembre au 3 janvier » */
export function weekRangeFr(monday: string): string {
  const a = dayMonth(monday);
  const b = dayMonth(addDays(monday, 6));
  const fmt = (x: { d: number }) => (x.d === 1 ? '1er' : String(x.d));
  return a.m === b.m ? `du ${fmt(a)} au ${fmt(b)}${NBSP}${MONTHS[b.m - 1]}` : `du ${fmt(a)}${NBSP}${MONTHS[a.m - 1]} au ${fmt(b)}${NBSP}${MONTHS[b.m - 1]}`;
}

function plural(n: number, one: string, many: string): string {
  return `${n}${NBSP}${n > 1 ? many : one}`;
}

/** Quantité affichée : texte de la ligne, sinon « × 2 » pour plusieurs paquets. */
function quantityOf(it: ShoppingItemDto): string | null {
  if (it.quantityText) return it.quantityText;
  return it.packages > 1 ? `×${NBSP}${it.packages}` : null;
}

function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/g, 'oe')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function sameText(a: string, b: string): boolean {
  return norm(a) === norm(b);
}

/**
 * Libellé exporté : celui de la ligne, suivi du produit entre crochets s'il diffère
 * (« Penne [PENNE RIGATE 500G] ») ; un produit personnel dont le libellé commence par celui
 * de la ligne (« Ail (3 têtes, 150 g) ») le remplace.
 */
export function articleLabel(it: Pick<ShoppingItemDto, 'label' | 'product'>): string {
  const p = it.product;
  if (!p || sameText(p.label, it.label)) return it.label;
  if (p.custom && norm(p.label).startsWith(norm(it.label).replace(/s$/, ''))) return p.label;
  return `${it.label} [${p.label}]`;
}

function itemLine(it: ShoppingItemDto): string {
  const box = it.checked ? '☑' : '☐';
  let line = `${box} ${articleLabel(it)}`;
  const qty = quantityOf(it);
  if (qty) line += ` — ${qty}`;
  if (it.estimatedCents != null) line += ` — ${formatEurosFr(it.estimatedCents)}`;
  if (it.note) line += ` · ${it.note}`;
  return line;
}

/** Groupes de rayons dans l'ordre de parcours (les articles sont déjà triés). */
function groups(list: ShoppingListDetail): { code: string; title: string; items: ShoppingItemDto[] }[] {
  const out = new Map<string, { code: string; title: string; items: ShoppingItemDto[] }>();
  const order = (code: string) => RAYON_BY_CODE.get(code as never)?.order ?? 999;
  for (const it of [...list.items].sort((a, b) => order(a.rayon) - order(b.rayon))) {
    const ref = RAYON_BY_CODE.get(it.rayon);
    const g = out.get(it.rayon) ?? { code: it.rayon, title: ref ? `${ref.emoji} ${ref.label}` : '🛒 Autre', items: [] };
    g.items.push(it);
    out.set(it.rayon, g);
  }
  return [...out.values()];
}

/** Texte à partager (lignes séparées par « \n »). */
export function shoppingListToText(list: ShoppingListDetail): string {
  const lines: string[] = [`🛒 ${list.title}`];
  const head: string[] = [];
  if (list.weekStartDate) head.push(`Menu de la semaine ${weekRangeFr(list.weekStartDate)}`);
  head.push(plural(list.itemCount, 'article', 'articles'));
  if (list.estimatedCents > 0) head.push(`${formatEurosFr(list.estimatedCents)} estimés`);
  lines.push(head.join(' · '));

  if (!list.items.length) {
    lines.push('', 'La liste est vide.');
  }
  for (const g of groups(list)) {
    lines.push('', g.title);
    for (const it of g.items) lines.push(itemLine(it));
  }

  lines.push('');
  if (list.estimatedCents > 0) {
    const parts: string[] = [];
    if (list.foodEstimatedCents > 0 && list.nonFoodEstimatedCents > 0) {
      parts.push(`alimentaire${COLON} ${formatEurosFr(list.foodEstimatedCents)}`, `non alimentaire${COLON} ${formatEurosFr(list.nonFoodEstimatedCents)}`);
    }
    lines.push(`Total estimé${COLON} ${formatEurosFr(list.estimatedCents)}${parts.length ? ` (${parts.join(' · ')})` : ''}`);
  }
  const unpriced = list.unpricedCount ?? list.items.filter((i) => i.estimatedCents == null).length;
  if (unpriced > 0 && list.items.length) lines.push(`${plural(unpriced, 'article sans prix', 'articles sans prix')} (non compté${unpriced > 1 ? 's' : ''})`);
  if (list.budgetCents != null) lines.push(`Budget de la semaine${COLON} ${formatEurosFr(list.budgetCents)}`);
  if (list.checkedCount > 0) lines.push(`Déjà dans le caddie${COLON} ${list.checkedCount} sur ${list.itemCount}`);
  if (list.actualCents != null) lines.push(`Ticket de caisse${COLON} ${formatEurosFr(list.actualCents)}`);
  lines.push('', '— Liste préparée avec Kourses');
  return lines.join('\n') + '\n';
}

/** Montant CSV en euros, virgule décimale, sans symbole (« 2,58 »). */
function csvEuros(cents: number | null): string {
  if (cents == null) return '';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

export function csvField(value: string | number | null | undefined): string {
  if (value == null) return '';
  const s = String(value).replace(/\u00a0|\u202f/g, ' ');
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV « ; » avec BOM UTF-8 et fins de ligne CRLF. */
export function shoppingListToCsv(list: ShoppingListDetail): string {
  const rows: string[] = [['rayon', 'article', 'quantité', 'paquets', 'prix unitaire', 'total', 'coché'].join(';')];
  for (const g of groups(list)) {
    const rayon = RAYON_BY_CODE.get(g.code as never)?.label ?? 'Autre';
    for (const it of g.items) {
      const article = articleLabel(it);
      rows.push(
        [rayon, article, it.quantityText ?? '', it.packages, csvEuros(it.priceCents), csvEuros(it.estimatedCents), it.checked ? 'oui' : 'non']
          .map(csvField)
          .join(';'),
      );
    }
  }
  return '\ufeff' + rows.join('\r\n') + '\r\n';
}

export function renderExport(list: ShoppingListDetail, format: ExportFormat): string {
  return format === 'csv' ? shoppingListToCsv(list) : shoppingListToText(list);
}
