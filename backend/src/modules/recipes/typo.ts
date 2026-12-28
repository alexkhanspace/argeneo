/**
 * Typographie française des textes affichés : espace insécable avant « : », espace
 * fine insécable avant « ; ! ? », espaces insécables dans les guillemets « » et entre
 * un nombre et son unité (« 180 °C », « 20 minutes », « 1 h 15 »), apostrophe typographique.
 */
const NBSP = '\u00a0';
const NNBSP = '\u202f';

export function frTypo(text: string): string {
  return text
    .replace(/(\p{L})'(?=\p{L})/gu, '$1’')
    .replace(/[ \u00a0\u202f]*:(?=\s|$)/g, `${NBSP}:`)
    .replace(/[ \u00a0\u202f]*([;!?])(?=\s|$)/g, `${NNBSP}$1`)
    .replace(/«[ \u00a0\u202f]*/g, `«${NBSP}`)
    .replace(/[ \u00a0\u202f]*»/g, `${NBSP}»`)
    .replace(/(\d) (°C|°|%|h|min|minutes?|heures?|cl|dl|ml|l|L|g|kg|mm|cm|portions?|personnes?|€)(?![\p{L}])/gu, `$1${NBSP}$2`)
    .replace(/(\d\u00a0h) (\d)/g, `$1${NBSP}$2`);
}
