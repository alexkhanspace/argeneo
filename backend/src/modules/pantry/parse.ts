import { z } from 'zod';
import type { IsoDate, PantryItemInput, PantryLocation, PantryParseResponse, UnitCode } from '@shared/api-types';
import { parseFrNumber } from '../../domain/units';
import { geminiUnavailable, HttpError } from '../../lib/errors';
import { daysBetween, isIsoDate, todayParis } from '../../lib/dates';
import { audioPart, getGemini, type GeminiClient, type GeminiPart, type JsonSchema } from '../../services/gemini';
import { normalizeUnitLoose } from '../recipes/ingredients';
import { findDatesInText, foldAligned, longDateFr, resolveFrenchDate, upcomingCalendar } from './dates';

/**
 * « Saisie rapide des DLC » : texte libre ou dictée → articles du placard à valider.
 *   - Gemini (label « pantry.parse ») reçoit la date du jour et les 14 jours suivants datés ;
 *     l'expression de date dite (« le 5 », « mardi »…) est ensuite résolue de façon
 *     déterministe (dates.ts) quand elle est comprise, sinon la date de Gemini est gardée.
 *   - Repli sans Gemini (texte uniquement) : analyseur à règles (parsePantryTextRules).
 *   - Audio sans Gemini : 503 gemini_unavailable.
 */

export const PANTRY_LOCATIONS = ['frigo', 'congelateur', 'placard'] as const satisfies readonly PantryLocation[];

/** Unités retenues pour le placard (les unités de recette « filet », « noix », « feuille »… sont ambiguës ici). */
const PANTRY_UNITS = new Set<UnitCode>(['g', 'kg', 'ml', 'cl', 'dl', 'l', 'piece', 'tranche', 'sachet', 'boite', 'pot', 'botte', 'gousse']);

export const LABEL_MAX = 120;
export const PARSE_MAX_ITEMS = 50;
export const PARSE_TEXT_MAX = 4000;

// =============================================================================
// Emplacement et type de date devinés
// =============================================================================

const FREEZER_RE =
  /(surgel|congel|\bglaces?\b|creme glacee|sorbet|esquimau|batonnets? glace|cornets? glace|buche glacee|nuggets?|poissons? panes?|frites surgel|legumes surgel|petits pois surgel|epinards surgel)/;
const CUPBOARD_RE =
  /(\bpates?\b|spaghetti|penne|tagliatelle|fusilli|coquillettes|macaroni|lasagnes? seche|\briz\b|farine|\bsucres?\b|\bsel\b|poivre|\bhuiles?\b|vinaigre|conserve|en boite|\bthon\b|sardines? a l'huile|lentilles?|pois chiches?|haricots? (secs?|rouges?|blancs?)|semoule|quinoa|boulgour|polenta|\bcafe\b|\bthe\b|tisane|chocolat|cacao|biscuits?|gateaux? secs?|madeleines?|cereales?|muesli|flocons? d'avoine|confiture|\bmiel\b|pate a tartiner|pain de mie|biscottes?|compotes?|sauce tomate|coulis|concentre de tomate|tomates? pelees|lait (uht|en brique|longue conservation)|chips|crackers|bretzels?|cacahuetes?|amandes?|noisettes?|noix de cajou|fruits secs|raisins secs|levure|epices?|bouillon|fond de veau|moutarde|ketchup|mayonnaise|cornichons?|olives?|pommes? de terre|patates?|\boignons?\b|echalotes?|\bail\b|bananes?|conserves?|bocal|soupe en brique|purée en flocons|puree en flocons|gnocchis?)/;

/** Emplacement probable d'un produit d'après son libellé (frigo par défaut). */
export function guessLocation(label: string): PantryLocation {
  const s = foldAligned(label);
  if (FREEZER_RE.test(s)) return 'congelateur';
  if (CUPBOARD_RE.test(s)) return 'placard';
  return 'frigo';
}

/** Type de date par défaut : DDM pour l'épicerie sèche (placard), DLC sinon. */
export function defaultExpiryKind(location: PantryLocation): 'dlc' | 'ddm' {
  return location === 'placard' ? 'ddm' : 'dlc';
}

/** Emplacement dit explicitement (« au congélateur », « dans le frigo ») : position dans le texte. */
const EXPLICIT_LOCATIONS: [RegExp, PantryLocation][] = [
  [/(?:(?:au|dans le|dans mon|dans notre|du|en)\s+)?(?:congelateur|congelo|congel|freezer)(?![a-z])/, 'congelateur'],
  [/(?:(?:au|dans le|dans mon|dans notre|du)\s+)?(?:frigo|refrigerateur|frigidaire|refrigere)(?![a-z])/, 'frigo'],
  [/(?:(?:au|dans le|dans mon|dans notre|dans l'|du)\s*)?(?:placard|garde-manger|cellier|cave|armoire|epicerie)(?![a-z])/, 'placard'],
];

// =============================================================================
// Analyseur à règles (repli sans Gemini)
// =============================================================================

const QTY_WORDS: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, quinze: 15, vingt: 20, trente: 30, demi: 0.5, 'une demi': 0.5, 'un demi': 0.5 };

/** Formules à retirer en tête du libellé (« il reste », « j'ai », articles…). */
const LEADING_NOISE =
  /^(?:(?:et|puis|ensuite|aussi|alors|il\s+reste|il\s+y\s+a|il\s+nous\s+reste|j'ai|on\s+a|nous\s+avons|reste|encore)\s+)+/;
const LEADING_ARTICLE = /^(?:(?:les|le|la|des|du|de\s+la|de|mon|ma|mes|nos|notre|ton|ta|tes|ce|cet|cette|ces)\s+|(?:de\s+l'|l'|d')\s*)/;

/** Formules de péremption résiduelles en fin de libellé (« périment », « à consommer avant »…). */
const TRAILING_NOISE =
  /(?:\s+|^)(?:qui|que|est|sont|c'est|ca|ils|elles|il|elle|perime|periment|perimes?|perimees?|perimera|perimeront|expire|expirent|expirera|a\s+consommer|de\s+preference|consommer|avant|jusqu'au|jusqu'a|jusque|d'ici|pour|le|la|les|au|du|dlc|ddm|date\s+limite|limite|bon|bons|bonne|bonnes|a\s+manger|a\s+finir|a\s+utiliser|se\s+garde|se\s+gardent|tient|tiennent|fin|vers|environ|a|:|-|–)\s*$/;

interface QuantityParse {
  quantity: number | null;
  unit: UnitCode | null;
  rest: string;
}

/** Unité d'un article de placard (« sac », « paquet », « brique »… ramenés à un code connu). */
export function pantryUnit(raw: string | null | undefined): UnitCode | null {
  if (!raw) return null;
  const s = foldAligned(raw.trim()).replace(/\.$/, '');
  if (/^(sacs?|filets? \(sac\)|paquets?|packs?|lots?)$/.test(s)) return 'sachet';
  if (/^(barquettes?|briques?|bouteilles?|bocaux|bocal|boites?|conserves?)$/.test(s)) return 'boite';
  const unit = normalizeUnitLoose(s);
  return unit && PANTRY_UNITS.has(unit) ? unit : null;
}

const QTY_WORD_SRC = 'une?\\s+demie?|demie?|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|quinze|vingt|trente';
const LEAD_QTY_RE = new RegExp(`^(?:(\\d+(?:[.,]\\d+)?)(?![0-9.,])|(${QTY_WORD_SRC})(?![a-z]))\\s*`);
const UNIT_WORD_RE = /^([a-z]+\.?)(?![a-z])\s*(?:de\s+|d'|des\s+)?/;
const TAIL_QTY_RE = /\s+(?:x\s*(\d{1,3})|\((\d{1,3})\)|(\d+(?:[.,]\d+)?)\s*(kg|g|l|cl|ml|[a-z]{3,}))$/;

/** « 6 yaourts » -> 6 pièces ; « 500 g de steak haché » ; « un litre de lait » ; « 1,5kg de pommes ». */
export function extractQuantity(label: string): QuantityParse {
  const folded = foldAligned(label);
  const lead = LEAD_QTY_RE.exec(folded);
  if (lead) {
    const quantity = lead[1] ? parseFrNumber(lead[1]) : (QTY_WORDS[lead[2].replace(/\s+/g, ' ').replace(/demie$/, 'demi')] ?? null);
    const rest = label.slice(lead[0].length);
    if (quantity != null && quantity > 0 && rest.trim()) {
      const u = UNIT_WORD_RE.exec(folded.slice(lead[0].length));
      if (u) {
        const unit = pantryUnit(u[1]);
        const after = rest.slice(u[0].length).trim();
        if (unit && PANTRY_UNITS.has(unit) && after) return { quantity, unit, rest: after };
      }
      // Pas d'unité reconnue : le mot suivant fait partie du libellé (« 6 yaourts », « 2 filets de poulet »).
      return { quantity, unit: 'piece', rest: rest.trim() };
    }
  }
  // Quantité en fin de libellé : « lait 1 l », « steak haché x4 », « yaourts (8) ».
  const tail = TAIL_QTY_RE.exec(folded);
  if (tail) {
    const rest = label.slice(0, tail.index).trim();
    if (rest) {
      if (tail[1] || tail[2]) return { quantity: Number(tail[1] ?? tail[2]), unit: 'piece', rest };
      const quantity = parseFrNumber(tail[3]);
      const unit = pantryUnit(tail[4]);
      if (quantity && unit) return { quantity, unit, rest };
      // « Yaourts 6 pots » sans unité reconnue : rien n'est retiré du libellé.
    }
  }
  return { quantity: null, unit: null, rest: label };
}

/** Majuscule initiale, espaces normalisés, ponctuation de bord retirée. */
export function tidyLabel(raw: string): string {
  const s = raw
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.\-–—«»"“”']+|[\s,;:.\-–—«»"“”]+$/g, '')
    .trim()
    .slice(0, LABEL_MAX)
    .trim();
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : '';
}

/** Retire en boucle un motif (appliqué au texte replié) au début ou à la fin du libellé d'origine. */
function stripRepeated(label: string, re: RegExp, where: 'start' | 'end'): string {
  let current = label;
  for (let i = 0; i < 12; i++) {
    const folded = foldAligned(current);
    const m = re.exec(folded);
    if (!m || m[0].length === 0) break;
    current = where === 'start' ? current.slice(m[0].length) : current.slice(0, m.index);
    current = current.trim();
  }
  return current;
}

interface SegmentParse {
  item: PantryItemInput | null;
  hasDate: boolean;
}

/** Une expression (« les yaourts périment le 5 ») -> un article (ou null si pas de produit). */
export function parseSegment(segment: string, today: IsoDate): SegmentParse {
  let text = segment.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!text) return { item: null, hasDate: false };
  const folded0 = foldAligned(text);

  // Type de date dit explicitement.
  let explicitKind: 'dlc' | 'ddm' | null = null;
  if (/(?:^|[^a-z])(ddm|de preference)(?![a-z])/.test(folded0)) explicitKind = 'ddm';
  else if (/(?:^|[^a-z])(dlc|a consommer jusqu|date limite de consommation)(?![a-z])/.test(folded0)) explicitKind = 'dlc';

  // Date (la première trouvée) : retirée du libellé.
  const dates = findDatesInText(text, today);
  const date = dates[0] ?? null;
  if (date) text = (text.slice(0, date.start) + ' ' + text.slice(date.end)).replace(/\s+/g, ' ').trim();

  // Emplacement dit explicitement : retiré du libellé.
  let location: PantryLocation | null = null;
  for (const [re, loc] of EXPLICIT_LOCATIONS) {
    const m = re.exec(foldAligned(text));
    if (m) {
      location = loc;
      text = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
      break;
    }
  }

  // Nettoyage du libellé (ponctuation laissée par l'emplacement retiré : « Au congélateur : des épinards »).
  let label = stripRepeated(text.replace(/^[\s,;:.\-–—]+/, ''), LEADING_NOISE, 'start');
  label = stripRepeated(label, TRAILING_NOISE, 'end');
  // Formules de date restées au milieu (« périment », « à consommer avant ») : on coupe avant elles.
  const inner = /\s(?:qui\s+)?(?:perime|periment|perimes?|perimees?|expire|expirent|a consommer|dlc|ddm|date limite|bons? jusqu|bonnes? jusqu)(?![a-z])/.exec(foldAligned(label));
  if (inner && inner.index > 0) label = stripRepeated(label.slice(0, inner.index).trim(), TRAILING_NOISE, 'end');
  label = stripRepeated(label.replace(/^[\s,;:.\-–—]+/, ''), LEADING_ARTICLE, 'start');

  const qty = extractQuantity(label);
  label = stripRepeated(qty.rest, LEADING_ARTICLE, 'start');
  label = tidyLabel(label);
  if (!label || !/[a-zà-ÿœæ]/i.test(label)) return { item: null, hasDate: !!date };

  const loc = location ?? guessLocation(label);
  const expiryDate = date?.date ?? null;
  return {
    hasDate: !!date,
    item: {
      label,
      quantity: qty.quantity,
      unit: qty.quantity != null ? qty.unit : null,
      location: loc,
      expiryDate,
      expiryKind: expiryDate ? (explicitKind ?? defaultExpiryKind(loc)) : null,
      dateText: date ? date.text : null,
      addedVia: 'manual',
    },
  };
}

/** Découpe un texte en expressions : « , » « ; » retours à la ligne, « . », tirets, puis « et » / « puis ». */
export function splitSegments(text: string): string[][] {
  return text
    .replace(/\r/g, '')
    .split(/\n+|;|(?<!\d),|,(?!\d)|\.(?=\s+[A-ZÀ-ÝŒ]|\s*$)|\s+[-–•]\s+|^\s*[-–•*]\s*/m)
    .map((hard) => hard.trim())
    .filter(Boolean)
    .map((hard) =>
      hard
        .split(/\s+(?:et|puis|ensuite)\s+/i)
        .map((s) => s.trim())
        .filter(Boolean),
    );
}

/**
 * Analyseur à règles du repli : « Les yaourts périment le 5, le poulet à consommer avant mardi,
 * le jambon jeudi » -> 3 articles datés. Dans une même expression coupée par « et », une date dite
 * à la fin vaut pour les produits cités avant (« les yaourts et la crème le 5 »).
 */
export function parsePantryTextRules(text: string, today: IsoDate = todayParis()): PantryItemInput[] {
  const items: PantryItemInput[] = [];
  for (const group of splitSegments(text.slice(0, PARSE_TEXT_MAX))) {
    const parsed = group.map((s) => parseSegment(s, today));
    // Date dite après des produits sans date : elle s'applique à ceux qui précèdent.
    for (let i = parsed.length - 1; i >= 0; i--) {
      const cur = parsed[i].item;
      if (!cur?.expiryDate) continue;
      for (let j = i - 1; j >= 0; j--) {
        const prev = parsed[j].item;
        if (!prev || prev.expiryDate) break;
        prev.expiryDate = cur.expiryDate;
        prev.dateText = cur.dateText ?? null;
        prev.expiryKind = cur.expiryKind === 'ddm' ? 'ddm' : defaultExpiryKind(prev.location ?? 'frigo');
      }
    }
    for (const p of parsed) if (p.item) items.push(p.item);
    if (items.length >= PARSE_MAX_ITEMS) break;
  }
  return items.slice(0, PARSE_MAX_ITEMS);
}

// =============================================================================
// Gemini
// =============================================================================

const nullable = (type: string, extra: Record<string, unknown> = {}) => ({ type: [type, 'null'], ...extra });

export const pantryParseJsonSchema: JsonSchema = {
  type: 'object',
  properties: {
    transcript: { type: 'string', description: "Transcription fidèle de ce qui a été dit (enregistrement audio) ou texte reçu." },
    items: {
      type: 'array',
      maxItems: PARSE_MAX_ITEMS,
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'Nom court du produit, majuscule initiale, sans quantité ni date (« Yaourts nature », « Blancs de poulet »).' },
          quantity: nullable('number', { description: 'Quantité dite, sinon null.' }),
          unit: nullable('string', { enum: [...PANTRY_UNITS], description: 'Unité de la quantité (piece pour ce qui se compte), null sans quantité.' }),
          location: { type: 'string', enum: [...PANTRY_LOCATIONS], description: 'frigo, congelateur ou placard.' },
          expiryDate: nullable('string', { format: 'date', description: 'Date limite AAAA-MM-JJ résolue avec le calendrier fourni, null si aucune date dite.' }),
          dateText: nullable('string', { description: 'Expression de date telle que dite (« le 5 », « mardi », « dans 3 jours »), null sinon.' }),
          expiryKind: nullable('string', { enum: ['dlc', 'ddm'], description: 'dlc (à consommer jusqu’au) ou ddm (de préférence avant, épicerie sèche) ; null sans date.' }),
        },
        required: ['label', 'quantity', 'unit', 'location', 'expiryDate', 'dateText', 'expiryKind'],
      },
    },
  },
  required: ['transcript', 'items'],
};

const PARSE_SYSTEM = `Tu es l'assistant « placard » de Kourses, une application familiale française de menus et de courses.
On te dit, à l'oral ou par écrit, des produits rangés au frigo, au congélateur ou dans le placard, avec leur date limite : DLC (« à consommer jusqu'au », produits frais) ou DDM (« à consommer de préférence avant », épicerie sèche, conserves, surgelés).
Renvoie un élément par produit cité :
- label : nom court et propre du produit en français, majuscule initiale seulement, sans quantité, sans date ni emplacement (« Yaourts nature », « Blancs de poulet », « Jambon blanc ») ;
- quantity et unit : uniquement si la quantité est dite (« 6 yaourts » → 6, piece ; « 500 g de steak haché » → 500, g ; « un litre de lait » → 1, l ; « deux paquets de jambon » → 2, sachet), sinon null et null ;
- location : celui qui est dit, sinon déduis-le (produits frais → frigo, surgelés et glaces → congelateur, épicerie sèche, conserves, fruits et légumes qui se gardent hors du froid → placard) ;
- expiryDate : la date limite au format AAAA-MM-JJ, lue dans le calendrier fourni ; null si aucune date n'est dite pour ce produit ;
- dateText : l'expression de date exactement telle qu'elle a été dite (« le 5 », « mardi », « demain », « dans 3 jours », « DLC 05/01 ») ; null sinon ;
- expiryKind : ddm si « de préférence » est dit ou pour l'épicerie sèche, sinon dlc ; null sans date.
Règles de dates :
- « le 5 » = le prochain 5 du mois, aujourd'hui compris (le 28 décembre, « le 5 » = 5 janvier) ;
- un jour de la semaine (« mardi », « mardi prochain ») = le prochain à venir, jamais aujourd'hui ;
- « demain », « après-demain », « dans 3 jours », « dans une semaine » se comptent depuis aujourd'hui ;
- « fin de semaine » = le dimanche qui vient ; « ce week-end » = le samedi qui vient ; « fin du mois » = dernier jour du mois ;
- « 05/01 » se lit jour/mois (5 janvier) ; sans année, prends l'occurrence la plus proche (une date passée depuis moins de deux mois reste passée : produit périmé) ;
- une date dite pour plusieurs produits (« les yaourts et la crème le 5 ») vaut pour chacun.
N'invente aucun produit ni aucune date. Ignore les hésitations et ce qui n'est pas un produit à ranger.`;

/** Contexte daté (aujourd'hui + 14 jours) inséré dans le prompt. */
export function calendarPrompt(today: IsoDate): string {
  const days = upcomingCalendar(today, 14);
  return [
    `Aujourd'hui : ${longDateFr(today)} (${today}).`,
    'Calendrier des 14 prochains jours :',
    ...days.slice(1).map((d) => `- ${d.label} = ${d.date}`),
  ].join('\n');
}

const GeminiItemSchema = z.object({
  label: z.string(),
  quantity: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  expiryDate: z.string().nullable().optional(),
  dateText: z.string().nullable().optional(),
  expiryKind: z.string().nullable().optional(),
});

const GeminiParseSchema = z.object({
  transcript: z.string().nullable().optional(),
  items: z.array(GeminiItemSchema).max(200),
});

type GeminiParse = z.infer<typeof GeminiParseSchema>;

/** Date plausible pour une DLC (un an en arrière, dix ans en avant). */
function plausibleDate(iso: string | null | undefined, today: IsoDate): IsoDate | null {
  if (!iso || !isIsoDate(iso)) return null;
  const diff = daysBetween(today, iso);
  return diff >= -366 && diff <= 3660 ? iso : null;
}

/** Normalise la sortie de Gemini en articles valides (libellés propres, dates vérifiées). */
export function normalizeGeminiItems(raw: GeminiParse, today: IsoDate, addedVia: 'voice' | 'manual' = 'manual'): PantryItemInput[] {
  const out: PantryItemInput[] = [];
  for (const it of raw.items) {
    const label = tidyLabel(it.label ?? '');
    if (!label || !/[a-zà-ÿœæ]/i.test(label)) continue;
    const quantity = it.quantity != null && Number.isFinite(it.quantity) && it.quantity > 0 && it.quantity <= 100_000 ? Math.round(it.quantity * 1000) / 1000 : null;
    let unit = pantryUnit(it.unit);
    if (quantity != null && !unit) unit = 'piece';
    const location: PantryLocation = (PANTRY_LOCATIONS as readonly string[]).includes(it.location ?? '') ? (it.location as PantryLocation) : guessLocation(label);
    // Expression de date comprise par l'analyseur : résolution déterministe ; sinon date de Gemini.
    const expiryDate = resolveFrenchDate(it.dateText, today) ?? plausibleDate(it.expiryDate, today);
    const kind = it.expiryKind === 'dlc' || it.expiryKind === 'ddm' ? it.expiryKind : null;
    out.push({
      label,
      quantity,
      unit: quantity != null ? unit : null,
      location,
      expiryDate,
      expiryKind: expiryDate ? (kind ?? defaultExpiryKind(location)) : null,
      dateText: it.dateText?.trim() ? it.dateText.trim().slice(0, 80) : null,
      addedVia,
    });
    if (out.length >= PARSE_MAX_ITEMS) break;
  }
  return out;
}

export interface PantryParseInput {
  text?: string | null;
  audio?: { data: Buffer; mimeType: string } | null;
  today?: IsoDate;
}

const RULES_NOTICE_UNCONFIGURED = "Assistant IA non configuré : analyse simplifiée du texte, vérifiez chaque ligne.";
const RULES_NOTICE_FAILED = "L'assistant IA n'a pas répondu : analyse simplifiée du texte, vérifiez chaque ligne.";

/**
 * POST /pantry/parse : texte ou audio → articles proposés (rien n'est enregistré).
 * Texte sans Gemini (ou Gemini en échec) : analyseur à règles. Audio sans Gemini : 503.
 */
export async function parsePantryInput(input: PantryParseInput, opts: { gemini?: GeminiClient } = {}): Promise<PantryParseResponse> {
  const gemini = opts.gemini ?? getGemini();
  const today = input.today ?? todayParis();
  const text = input.text?.trim().slice(0, PARSE_TEXT_MAX) || null;
  const calendar = calendarPrompt(today);

  if (input.audio) {
    if (!gemini.configured) {
      throw geminiUnavailable("L'assistant IA n'est pas configuré (clé GEMINI_API_KEY absente) : la dictée n'est pas disponible, écrivez vos produits et leurs dates au clavier.");
    }
    const parts: GeminiPart[] = [
      {
        text: `${calendar}\n\nVoici l'enregistrement d'un membre du foyer qui énumère des produits et leurs dates limites. Transcris-le fidèlement dans « transcript », puis remplis « items ».${text ? `\nPrécisions écrites : ${text}` : ''}`,
      },
      audioPart(input.audio.data, input.audio.mimeType),
    ];
    const raw = await gemini.generateJson({
      label: 'pantry.parse',
      system: PARSE_SYSTEM,
      parts,
      schema: pantryParseJsonSchema,
      temperature: 0.1,
      validate: (v) => GeminiParseSchema.parse(v),
    });
    return { transcript: raw.transcript?.trim() || text || '', items: normalizeGeminiItems(raw, today, 'voice'), source: 'gemini', notice: null };
  }

  if (!text) throw new HttpError(400, 'validation', 'Texte ou enregistrement audio attendu (produits et dates limites).');
  if (!gemini.configured) return { transcript: text, items: parsePantryTextRules(text, today), source: 'rules', notice: RULES_NOTICE_UNCONFIGURED };
  try {
    const raw = await gemini.generateJson({
      label: 'pantry.parse',
      system: PARSE_SYSTEM,
      parts: `${calendar}\n\nTexte à analyser :\n"""\n${text}\n"""`,
      schema: pantryParseJsonSchema,
      temperature: 0.1,
      validate: (v) => GeminiParseSchema.parse(v),
    });
    return { transcript: text, items: normalizeGeminiItems(raw, today), source: 'gemini', notice: null };
  } catch (err) {
    if (err instanceof HttpError && err.code === 'gemini_unavailable') {
      return { transcript: text, items: parsePantryTextRules(text, today), source: 'rules', notice: RULES_NOTICE_FAILED };
    }
    throw err;
  }
}
