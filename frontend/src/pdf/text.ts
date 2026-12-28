/**
 * Texte des PDF : les polices embarquées (Fraunces, Plus Jakarta Sans, sous-ensemble latin) et
 * les polices standard de repli (Helvetica, Times) ne couvrent que le latin courant. Tout texte
 * passe par `pdfText()` : espaces fines → insécables, fractions ⅓ → 1/3, emojis et pictogrammes
 * retirés (ils s'afficheraient en carrés vides).
 *
 * Module pur (aucune dépendance à @react-pdf) : utilisable aussi pour les noms de fichiers.
 */
import { normalizeText } from '@/lib/visual';

/** Caractères présents dans les polices du PDF (latin de base, Latin-1, ponctuation française, €). */
const ALLOWED = /[\u0020-\u007E\u00A0-\u00AC\u00AE-\u00FF\u0152\u0153\u2013\u2014\u2018-\u201A\u201C-\u201E\u2022\u2026\u2039\u203A\u20AC\u2122]/u;

/** Remplacements lisibles des caractères absents des polices. */
const REPLACEMENTS: Record<string, string> = {
  '\u202F': '\u00A0', // espace fine insécable (séparateur de milliers, « : »)
  '\u2007': '\u00A0', // espace tabulaire
  '\u2060': '',
  '\u2002': ' ',
  '\u2003': ' ',
  '\u2004': ' ',
  '\u2005': ' ',
  '\u2006': ' ',
  '\u2008': ' ',
  '\u2009': ' ',
  '\u200A': ' ',
  '\t': ' ',
  '\r': '',
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '–',
  '\u2015': '—',
  '\u2212': '-',
  '\u2032': '’',
  '\u2033': '"',
  '\u2044': '/',
  '\u2215': '/',
  '\u2248': '~',
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2192': '>',
  '\u2190': '<',
  '\u2153': '1/3',
  '\u2154': '2/3',
  '\u2155': '1/5',
  '\u2156': '2/5',
  '\u2157': '3/5',
  '\u2158': '4/5',
  '\u2159': '1/6',
  '\u215A': '5/6',
  '\u215B': '1/8',
  '\u215C': '3/8',
  '\u215D': '5/8',
  '\u215E': '7/8',
  '\u00AD': '',
};

/**
 * Texte affichable dans un PDF. Les retours à la ligne sont conservés (react-pdf les respecte),
 * les espaces multiples nés d'un emoji retiré sont fusionnés.
 */
export function pdfText(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const input = String(value).normalize('NFC');
  let out = '';
  for (const ch of input) {
    const rep = REPLACEMENTS[ch];
    if (rep !== undefined) out += rep;
    else if (ch === '\n' || ALLOWED.test(ch)) out += ch;
  }
  return out
    .replace(/ {2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/^[ \u00A0]+|[ \u00A0]+$/g, '');
}

/** Première lettre en majuscule (après nettoyage). */
export function pdfCapitalize(value: string | null | undefined): string {
  const t = pdfText(value);
  return t ? t.charAt(0).toLocaleUpperCase('fr-FR') + t.slice(1) : t;
}

/** Initiales d'un titre de plat (« Gratin dauphinois » → « GD »), pour les visuels de repli. */
export function monogram(title: string): string {
  const words = normalizeText(title)
    .split(' ')
    .filter((w) => w.length > 2 && !['aux', 'les', 'des', 'une', 'pour', 'avec', 'sans', 'sur'].includes(w));
  const source = words.length ? words : normalizeText(title).split(' ').filter(Boolean);
  const letters = source.slice(0, 2).map((w) => w.charAt(0).toUpperCase());
  return letters.join('') || 'K';
}

/** Fragment de nom de fichier : « Lasagnes à la bolognaise » → « lasagnes-a-la-bolognaise ». */
export function fileSlug(text: string, max = 60): string {
  const slug = normalizeText(text).replace(/\s+/g, '-').slice(0, max).replace(/-+$/g, '');
  return slug || 'document';
}

/** Coupe un texte trop long à la fin d'un mot (« … »). */
export function truncateWords(text: string, max: number): string {
  const t = pdfText(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.–—-]+$/u, '')}…`;
}
