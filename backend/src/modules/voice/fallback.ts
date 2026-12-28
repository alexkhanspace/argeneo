import type { IsoDate, MealSlot, MealStatus, MemoryCategory, PantryItemInput, PantryLocation, SwapMode, Uuid, VoiceAction, VoiceShoppingItem } from '@shared/api-types';
import { addDays, isIsoDate, isoWeekday, mondayOf } from '../../lib/dates';
import { parseRecipeTextFallback } from '../recipes/fallback';

/**
 * Interprétation « sans IA » d'une commande écrite (règles françaises), utilisée quand
 * Gemini n'est pas configuré ou ne répond pas. Fonctions pures (aucun accès base) :
 * la résolution des produits et la journalisation sont faites par service.ts.
 *
 * Couvre : courses (« ajoute du lait et des œufs »), manques (« il manque du beurre »),
 * absences (« on n'est pas là jeudi soir », « Léa n'est pas là ce week-end »), mémoire
 * (« retiens que Paul n'aime pas les champignons »), budget (« budget 120 euros »),
 * repas cuisinés / non faits / décalés, DLC (« le yaourt périme le 5 »), changement de
 * plat, génération de la semaine, avis, recette dictée et « qu'est-ce qu'on mange ce soir ? ».
 */

export interface FallbackPerson {
  id: Uuid;
  name: string;
  /** Moins de 18 ans (« les enfants »). */
  isChild?: boolean;
}

export interface FallbackMeal {
  id: Uuid;
  date: IsoDate;
  slot: MealSlot;
  title: string;
  status: MealStatus;
}

export interface FallbackEnv {
  today: IsoDate;
  /** Heure locale (0–23) : créneau par défaut (« on a mangé les lasagnes »). */
  hour: number;
  persons: FallbackPerson[];
  /** Repas planifiés autour d'aujourd'hui (résolution « ce soir », « les lasagnes »). */
  meals: FallbackMeal[];
  mealSlots: MealSlot[];
  /** Semaine affichée par le client (génération de la semaine). */
  weekStart?: IsoDate | null;
  /** Repas en cours (page recette/repas) : rattaché aux manques signalés. */
  mealId?: Uuid | null;
}

export interface FallbackResult {
  reply: string;
  actions: VoiceAction[];
}

// =============================================================================
// Normalisation avec correspondance d'indices (pour garder accents et casse d'origine)
// =============================================================================

interface NText {
  orig: string;
  /** Minuscules, sans accents, apostrophes droites, « œ » -> « oe ». */
  n: string;
  /** map[i] = index dans `orig` du caractère i de `n` (map[n.length] = orig.length). */
  map: number[];
}

export function normalizeFr(s: string): string {
  return ntext(s).n;
}

function ntext(orig: string): NText {
  let n = '';
  const map: number[] = [];
  for (let i = 0; i < orig.length; i++) {
    const c = orig[i];
    let out: string;
    if (c === 'œ' || c === 'Œ') out = 'oe';
    else if (c === 'æ' || c === 'Æ') out = 'ae';
    else if (c === '’' || c === '‘' || c === '`' || c === '´' || c === 'ʼ') out = "'";
    else if (c === '\u00A0' || c === '\u202F' || c === '\t') out = ' ';
    else if (c === '–' || c === '—') out = '-';
    else out = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (let k = 0; k < out.length; k++) {
      n += out[k];
      map.push(i);
    }
  }
  map.push(orig.length);
  return { orig, n, map };
}

function sliceOrig(t: NText, start: number, end: number): string {
  return t.orig.slice(t.map[start], t.map[end]);
}

function sub(t: NText, start: number, end: number = t.n.length): NText {
  const orig = sliceOrig(t, start, end);
  return ntext(orig);
}

function capitalize(s: string): string {
  const t = s.trim();
  return t ? t.charAt(0).toLocaleUpperCase('fr-FR') + t.slice(1) : t;
}

function cleanSpaces(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/\s+([,.;!?])/g, '$1').trim();
}

// =============================================================================
// Dates relatives
// =============================================================================

const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const MONTH_RE = `(${MONTHS.join('|')}|janv|fevr?|avr|juil|sept?|oct|nov|dec)\\.?`;
const NUMBER_WORDS: Record<string, number> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12,
  treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30, quarante: 40, cinquante: 50, cent: 100,
};

function monthIndex(word: string): number {
  const w = word.replace('.', '');
  const i = MONTHS.findIndex((m) => m === w || m.startsWith(w));
  return i;
}

function dayNum(raw: string): number {
  if (raw === '1er' || raw === 'premier') return 1;
  return Number(raw);
}

function makeDate(y: number, m: number, d: number): IsoDate | null {
  const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}

/** Date du jour de mois `d` (mois `m` facultatif), dans le futur ou le passé proche. */
function resolveDayOfMonth(today: IsoDate, d: number, m: number | null, y: number | null, dir: Direction): IsoDate | null {
  const ty = Number(today.slice(0, 4));
  const tm = Number(today.slice(5, 7)) - 1;
  if (m != null) {
    if (y != null) return makeDate(y < 100 ? 2000 + y : y, m, d);
    const same = makeDate(ty, m, d);
    if (!same) return null;
    if (dir === 'future') return same >= today ? same : makeDate(ty + 1, m, d);
    return same <= today ? same : makeDate(ty - 1, m, d);
  }
  for (let k = 0; k < 3; k++) {
    const mm = dir === 'future' ? tm + k : tm - k;
    const yy = ty + Math.floor(mm / 12);
    const date = makeDate(yy, ((mm % 12) + 12) % 12, d);
    if (!date) continue;
    if (dir === 'future' ? date >= today : date <= today) return date;
  }
  return null;
}

type Direction = 'future' | 'past';

export interface WhenResult {
  /** Jours cités (triés, sans doublon). */
  dates: IsoDate[];
  /** Période explicite (« du 12 au 16 », « ce week-end », « jusqu'à dimanche »). */
  range: { start: IsoDate; end: IsoDate } | null;
  slots: MealSlot[];
  /** Texte normalisé où les expressions de date et de créneau sont effacées. */
  rest: string;
}

/**
 * Extrait jours, période et créneaux d'un texte normalisé (`normalizeFr`), relativement
 * à `today`. `dir` : un jour de semaine seul désigne le prochain (futur, aujourd'hui compris)
 * ou le dernier passé (aujourd'hui compris).
 */
export function parseWhen(n: string, today: IsoDate, dir: Direction = 'future'): WhenResult {
  let s = ` ${n} `;
  const dates = new Set<IsoDate>();
  let range: { start: IsoDate; end: IsoDate } | null = null;
  const slots = new Set<MealSlot>();
  const blank = (re: RegExp, fn: (m: RegExpExecArray) => void) => {
    s = s.replace(re, (...args) => {
      const m = args.slice(0, -2) as unknown as RegExpExecArray;
      fn(m);
      return ' '.repeat(String(args[0]).length);
    });
  };
  const monday = mondayOf(today);

  // Créneaux (petit-déjeuner avant déjeuner)
  blank(/\b(?:au |le |du |pour le |ce )?(?:petit[- ]?dej(?:euner)?|petit[- ]dej|matin|reveil)\b/g, () => slots.add('breakfast'));
  blank(/\bce soir\b/g, () => {
    dates.add(today);
    slots.add('dinner');
  });
  blank(/\bce midi\b/g, () => {
    dates.add(today);
    slots.add('lunch');
  });
  blank(/\b(?:au |le |du |pour le |a |ce )?(?:midi|dejeuner|cantine)\b/g, () => slots.add('lunch'));
  blank(/\b(?:au |le |du |pour le |a |ce )?(?:soir|diner|souper)s?\b/g, () => slots.add('dinner'));

  // Périodes
  blank(new RegExp(`\\bdu (\\d{1,2}|1er|premier)(?: ${MONTH_RE})? (?:au|jusqu'au) (\\d{1,2}|1er)(?: ${MONTH_RE})?(?: (\\d{4}))?\\b`, 'g'), (m) => {
    const d1 = dayNum(m[1]);
    const d2 = dayNum(m[3]);
    const m2 = m[4] ? monthIndex(m[4]) : null;
    const m1 = m[2] ? monthIndex(m[2]) : m2 != null && d1 <= d2 ? m2 : null;
    // L'année citée en fin d'expression (« du 28 décembre au 3 janvier 2027 ») est celle de la fin :
    // le début est l'année d'avant si son mois suit celui de la fin.
    const y = m[5] ? Number(m[5]) : null;
    const yStart = y != null && m1 != null && m2 != null && m1 > m2 ? y - 1 : y;
    const start = resolveDayOfMonth(today, d1, m1, yStart, 'future');
    let end = start ? resolveDayOfMonth(start, d2, m2, y, 'future') : null;
    if (start && end && end < start) end = null;
    if (start) range = { start, end: end ?? start };
  });
  blank(/\b(?:(?:le|ce) )?(?:prochain week-?end|week-?end prochain)\b/g, () => {
    range = { start: addDays(monday, 12), end: addDays(monday, 13) };
  });
  blank(/\b(?:(?:ce|le|du|pour le|tout le) )?(?:week-?end|we)\b/g, () => {
    const sat = addDays(monday, 5);
    const sun = addDays(monday, 6);
    range = { start: dir === 'future' && today > sat ? today : sat, end: sun };
  });
  blank(/\b(?:toute )?la semaine prochaine\b|\bsemaine prochaine\b/g, () => {
    range = { start: addDays(monday, 7), end: addDays(monday, 13) };
  });
  blank(/\b(?:toute la|cette) semaine\b/g, () => {
    range = dir === 'future' ? { start: today, end: addDays(monday, 6) } : { start: monday, end: today };
  });

  // Jours relatifs
  blank(/\baujourd'hui\b|\bce jour\b/g, () => dates.add(today));
  blank(/\bapres[- ]demain\b/g, () => dates.add(addDays(today, 2)));
  blank(/\bavant[- ]hier\b/g, () => dates.add(addDays(today, -2)));
  blank(/\bdemain\b/g, () => dates.add(addDays(today, 1)));
  blank(/\bhier\b/g, () => dates.add(addDays(today, -1)));
  // « dans huit jours » = dans une semaine, « dans quinze jours » = dans deux semaines (avant la règle générale).
  blank(/\bdans (huit|quinze) jours\b/g, (m) => dates.add(addDays(today, m[1] === 'huit' ? 7 : 14)));
  blank(/\bdans (\d{1,2}|un|une|deux|trois|quatre|cinq|six|sept|huit|dix|quinze) (jours?|semaines?)\b/g, (m) => {
    const k = /^\d+$/.test(m[1]) ? Number(m[1]) : (NUMBER_WORDS[m[1]] ?? 0);
    dates.add(addDays(today, m[2].startsWith('semaine') ? k * 7 : k));
  });

  // Dates explicites
  blank(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g, (m) => {
    const d = resolveDayOfMonth(today, Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : null, dir);
    if (d) dates.add(d);
  });
  const jusqua = (date: IsoDate) => {
    range = { start: today <= date ? today : date, end: today <= date ? date : today };
  };
  blank(new RegExp(`\\bjusqu'(?:au|a|a le) (\\d{1,2}|1er)(?: ${MONTH_RE})?\\b`, 'g'), (m) => {
    const d = resolveDayOfMonth(today, dayNum(m[1]), m[2] ? monthIndex(m[2]) : null, null, 'future');
    if (d) jusqua(d);
  });
  blank(new RegExp(`\\bjusqu'(?:a |au )?(${WEEKDAYS.join('|')})\\b`, 'g'), (m) => {
    const wd = WEEKDAYS.indexOf(m[1]) + 1;
    jusqua(addDays(today, (wd - isoWeekday(today) + 7) % 7));
  });
  blank(new RegExp(`\\b(?:le |au |du |pour le |avant le |d'ici le )?(\\d{1,2}|1er|premier)(?: ${MONTH_RE})(?: (\\d{4}))?\\b`, 'g'), (m) => {
    const d = resolveDayOfMonth(today, dayNum(m[1]), monthIndex(m[2]), m[3] ? Number(m[3]) : null, dir);
    if (d) dates.add(d);
  });
  blank(/\b(?:le|au|avant le|d'ici le|pour le) (\d{1,2}|1er|premier)\b(?! ?(?:euros?|eur|€|g\b|kg|l\b|litres?|personnes?|jours?|min))/g, (m) => {
    const d = dayNum(m[1]);
    if (d >= 1 && d <= 31) {
      const date = resolveDayOfMonth(today, d, null, null, dir);
      if (date) dates.add(date);
    }
  });

  // Jours de la semaine
  blank(new RegExp(`\\b(${WEEKDAYS.join('|')})s?( prochain)?\\b`, 'g'), (m) => {
    const wd = WEEKDAYS.indexOf(m[1]) + 1;
    const twd = isoWeekday(today);
    if (dir === 'future') {
      let delta = (wd - twd + 7) % 7;
      if (m[2] && delta === 0) delta = 7;
      dates.add(addDays(today, delta));
    } else {
      dates.add(addDays(today, -((twd - wd + 7) % 7)));
    }
  });

  return {
    dates: [...dates].sort(),
    range,
    slots: (['breakfast', 'lunch', 'dinner'] as MealSlot[]).filter((x) => slots.has(x)),
    rest: s.replace(/\s+/g, ' ').trim(),
  };
}

// =============================================================================
// Découpage en propositions et intentions
// =============================================================================

type Intent =
  | 'budget'
  | 'memory'
  | 'question'
  | 'absence'
  | 'pantry'
  | 'skip'
  | 'postpone'
  | 'cooked'
  | 'feedback'
  | 'preference'
  | 'swap'
  | 'generate'
  | 'missing'
  | 'add';

const RE = {
  recipe: /^\s*(?:(?:alors |bon |ok )?(?:voila|voici) (?:comment on (?:fait|prepare|cuisine)|la recette|ma recette|notre recette)|(?:ajoute|enregistre|note|cree|nouvelle)(?: la| une)? (?:nouvelle )?recette|recette (?:du|de la|des|de l'|de|d')\b)/,
  budget: /\bbudget\b|\b(\d+(?:[.,]\d{1,2})?) ?(?:euros?|eur|€) (?:par|pour la|cette|la) semaine\b/,
  memory: /^(?:\s*(?:et |alors |bon |ok )?)(?:retiens|retenez|retiens bien|souviens[- ]toi|rappelle[- ]toi|note bien|note|notez|n'oublie pas|n'oubliez pas|sache|sachez|pour info|a savoir|garde en memoire|memorise)\s*(?:que|qu'|:|de ce que)\s*/,
  question: /(?:qu'est[- ]ce qu'on mange|qu'est[- ]ce que l'on mange|on mange quoi|que mange[- ]t[- ]on|qu'est[- ]ce qu'il y a (?:a manger|au menu)|il y a quoi (?:a manger|au menu)|c'est quoi (?:le|au) (?:menu|repas|diner|dejeuner)|quel est le (?:menu|repas|plat)|qu'est[- ]ce qui est prevu)/,
  genericQuestion: /\?\s*$|^\s*(?:est[- ]ce que|combien|quand|comment|pourquoi|quel|quelle|quels|quelles|qu'est[- ]ce)\b/,
  absence:
    /\b(?:n'est pas|ne sera pas|ne seront pas|ne sont pas|ne serons pas|ne sommes pas|n'est plus|est pas|sera pas|sont pas|seront pas|serons pas|sommes pas) (?:la|a la maison|chez nous|present|presente|presents)\b|\bpas a la maison\b|\bpas la\b(?=\s*(?:$|ce |cette |le |la semaine|du |de |demain|aujourd|apres|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|midi|soir|jusqu|pendant|toute))|\babsente?s?\b|\b(?:ne )?mange(?:ra|ront|nt|ons)? (?:pas )?(?:a la cantine|dehors|au restaurant|chez|ailleurs)\b|\bne mange(?:ra|ront|nt)? pas (?:a la maison|ici|avec nous)\b|\b(?:part|partent|partons|sera|seront|est|sont|serons|sommes) en (?:vacances|deplacement|voyage|week-?end)\b|\b(?:on est|nous sommes|est|sont) invites?\b|\bne (?:dine|dejeune)(?:ra|ront|nt)? pas\b/,
  pantry: /\b(?:perime|periment|perimera|perimeront|expire|expirent|expirera|dlc|ddm|a consommer (?:avant|jusqu|de preference)|date limite|bon(?:ne)?s? jusqu|a manger avant|limite le)\b/,
  skip:
    /\b(?:on n'a pas|on a pas|nous n'avons pas|j'ai pas|je n'ai pas|on ne va pas|on va pas|on ne|on n'|on)\s*(?:pu |eu le temps de )?(?:fait|faire|fera|fais|mange|manger|cuisine|cuisiner|prepare|preparer)\b(?=.*)|\bpas eu le temps\b|\b(?:annule|annuler|annulez|laisse tomber|on saute|on zappe)\b/,
  skipNeg: /\b(?:n'a pas|a pas|n'avons pas|ai pas|n'ai pas|ne va pas|va pas|ne fera pas|fera pas|ne fait pas|fait pas|ne mangera pas|n'a pas pu|pas eu le temps|annule|annuler|annulez|laisse tomber|saute|zappe)\b/,
  postpone:
    /\b(?:on (?:le |la |les |l')?(?:decale|reporte|repousse|deplace|fera|feras|fait|garde|mangera|prepare|preparera|refera)|(?:decale|reporte|repousse|deplace)[rz]?(?:-le|-la|-les)?|a la place|on verra)\b/,
  cooked:
    /\b(?:on a (?:bien )?(?:mange|fait|cuisine|prepare)|j'ai (?:fait|cuisine|prepare)|on vient de (?:manger|finir)|nous avons (?:mange|fait|cuisine)|c'est fait|c'etait fait|on l'a fait|on les a faites?|on l'a mange|on les a manges?|a ete (?:fait|cuisine|mange)e?s?)\b/,
  feedback:
    /\b(?:c'etait (?:trop |tres |vraiment |super |pas )?(?:bon|bonne|delicieux|delicieuse|excellent|excellente|top|moyen|bof|sale|fade|rate|mauvais|nul|parfait|genial|trop sale)|(?:a|ont|avons) (?:adore|aime|deteste|apprecie|pas aime|bien aime|moyennement aime)|trop sale|pas terrible|a refaire|on refera|un regal|vraiment bon|super bon|tres bon|pas bon|bof)\b/,
  preference:
    /\b(?:n'aime pas|n'aime plus|aime pas|deteste|detestent|adore|adorent|prefere|preferent|aime bien|aiment|est allergique|sont allergiques|allergique|intolerante?s?|ne mange(?:nt)? pas de|ne mange(?:nt)? jamais|ne supporte(?:nt)? pas|est vegetarien|est vegetarienne|sont vegetariens)\b/,
  swap: /\b(?:change|changer|changez|remplace|remplacer|remplacez|trouve|trouver|trouvez|propose|proposer|proposez|autre chose|autre idee|autre plat)\b.*\b(?:plat|repas|recette|idee|chose|diner|dejeuner|menu de|pour (?:ce |demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|le ))|\b(?:plus rapide|moins cher|plus sain|plus leger|plus simple)\b/,
  generate:
    /\b(?:genere|generer|generez|prepare|preparer|preparez|propose|proposer|proposez|fais|faire|faites|planifie|planifier|organise|organiser|refais|refaire|cree|creer)\b.*\b(?:menus?|planning|semaine|repas de la semaine)\b/,
  missing:
    /\b(?:il (?:n'|n )?y a plus|(?:il )?n'y a plus|y a plus|il manque|il nous manque|manque de|on (?:n'|n )?a plus|nous n'avons plus|il ne reste plus|il reste plus|on est a court|on a fini|plus de (?:\w+ )?(?:du tout|dans le frigo|au frigo|dans le placard))\b|^\s*plus (?:de |d')/,
  add: /\b(?:ajoute|ajouter|ajoutes|ajoutez|rajoute|rajouter|rajoutez|mets|mettre|mettez|met|inscris|inscrire|achete|acheter|achetez|rachete|racheter|prends|prendre|prenez|pense a|n'oublie pas (?:d'acheter|de prendre|le|la|les|du|des|de la)|on a besoin|il nous faut|il faut|il faudrait|il faudra|besoin de|on doit acheter)\b/,
} as const;

function detectIntent(n: string): Intent | null {
  if (RE.memory.test(n)) return 'memory';
  if (RE.budget.test(n) && /\d/.test(n)) return 'budget';
  if (RE.question.test(n)) return 'question';
  if (RE.pantry.test(n)) return 'pantry';
  if (RE.absence.test(n)) return 'absence';
  if (RE.skip.test(n) && RE.skipNeg.test(n)) return 'skip';
  if (RE.postpone.test(n)) return 'postpone';
  if (RE.cooked.test(n)) return 'cooked';
  if (RE.feedback.test(n)) return 'feedback';
  if (RE.preference.test(n)) return 'preference';
  if (RE.missing.test(n)) return 'missing';
  if (RE.generate.test(n) && !/\b(?:plat|recette|idee)\b/.test(n)) return 'generate';
  if (RE.swap.test(n)) return 'swap';
  if (RE.add.test(n)) return 'add';
  return null;
}

interface Clause {
  t: NText;
  intent: Intent | null;
}

const SEPARATOR = /\s*(?:[;!?\n]|(?<!\d)[,.]|[,.](?!\d))+(?:\s*(?:et puis|et|puis|ensuite|mais|aussi)\b)?\s*|\s+(?:et puis|et|puis|ensuite|mais|et aussi|aussi)\s+/g;

/** Découpe en propositions : un morceau sans intention propre est rattaché au précédent (listes d'articles). */
export function splitClauses(text: string): { text: string; intent: Intent | null }[] {
  return clausesOf(ntext(text)).map((c) => ({ text: c.t.orig, intent: c.intent }));
}

function clausesOf(full: NText): Clause[] {
  const pieces: { start: number; end: number; sepStart: number }[] = [];
  let last = 0;
  SEPARATOR.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SEPARATOR.exec(full.n))) {
    if (m[0].length === 0) {
      SEPARATOR.lastIndex++;
      continue;
    }
    pieces.push({ start: last, end: m.index, sepStart: m.index });
    last = m.index + m[0].length;
  }
  pieces.push({ start: last, end: full.n.length, sepStart: full.n.length });

  const clauses: { start: number; end: number; intent: Intent | null }[] = [];
  for (const p of pieces) {
    const n = full.n.slice(p.start, p.end).trim();
    if (!n) continue;
    const intent = detectIntent(n);
    const prev = clauses[clauses.length - 1];
    if (prev && intent === null) {
      prev.end = p.end;
    } else {
      clauses.push({ start: p.start, end: p.end, intent });
    }
  }
  return clauses.map((c) => ({ t: sub(full, c.start, c.end), intent: c.intent }));
}

// =============================================================================
// Articles (courses, manques, placard)
// =============================================================================

const PACKAGE_WORDS = /^(?:paquets?|boites?|bouteilles?|packs?|briques?|pots?|sachets?|rouleaux|rouleau|lots?|barquettes?|tablettes?|bocaux|bocal|filets?|sacs?|bottes?|cartons?|canettes?|flacons?|tubes?|baguettes?)$/;
const QTY_UNITS =
  'kg|kilos?|kilogrammes?|g|grammes?|gr|l|litres?|cl|centilitres?|ml|millilitres?|paquets?|boites?|bouteilles?|packs?|briques?|pots?|sachets?|rouleaux|rouleau|lots?|barquettes?|tablettes?|bocaux|bocal|tranches?|douzaines?|filets?|sacs?|bottes?|pieces?|cartons?|canettes?|flacons?|tubes?|portions?|morceaux|morceau';
const NUM_WORD_RE = `\\d+(?:[.,]\\d+)?|une demi-douzaine|une douzaine|${Object.keys(NUMBER_WORDS).join('|')}`;
const QTY_RE = new RegExp(`^(${NUM_WORD_RE})(?![a-z0-9])(?:\\s+(${QTY_UNITS})\\b)?\\s*(?:de |d')?`);
const ARTICLE_RE = /^(?:(?:du|de la|des|de|un peu de|quelques|un|une|le|la|les|mon|ma|mes|notre|nos|ton|ta|tes|encore|aussi|plus de)\s+|(?:de l'|d'|l'|un peu d'|plus d')\s*)+/;
const LIST_SEP = /\s*(?:(?<!\d),|,(?!\d)|;|\bet\b|\bainsi que\b|\bavec\b|\bpuis\b|\b(?:et )?aussi\b)\s*/g;
const STOP_LABELS = new Set(['', 'rien', 'ca', 'cela', 'tout', 'le', 'la', 'les', 'du', 'de', 'des', 'truc', 'chose', 'trucs', 'choses', 'quoi', 'liste', 'la liste', 'courses']);
const TRAILING_NOISE =
  /\s*(?:a|sur|dans) (?:la|ma|notre) liste(?: de courses| des courses)?\b.*$|\s*(?:aux|pour les) courses\b.*$|\s*s'il (?:te|vous) plait\b.*$|\s*\bstp\b.*$|\s*\bsvp\b.*$|\s*\bmerci\b.*$|\s*\bdu tout\b.*$|\s*\b(?:dans le|au) (?:frigo|placard|congelateur)\b.*$|\s*\bpour (?:la semaine|ce soir|demain|ce midi)\b.*$/;

function parseCount(raw: string): number | null {
  if (/^\d/.test(raw)) {
    const v = Number(raw.replace(',', '.'));
    return Number.isFinite(v) ? v : null;
  }
  if (raw === 'une douzaine') return 12;
  if (raw === 'une demi-douzaine') return 6;
  return NUMBER_WORDS[raw] ?? null;
}

interface ParsedItem {
  label: string;
  count: number | null;
  unitWord: string | null;
  quantityText: string | null;
}

function parseItem(t: NText): ParsedItem | null {
  let n = t.n;
  let start = 0;
  const skip = (re: RegExp) => {
    const m = re.exec(n.slice(start));
    if (m && m.index === 0) start += m[0].length;
    return m && m.index === 0 ? m : null;
  };
  const trailing = TRAILING_NOISE.exec(n);
  if (trailing) n = n.slice(0, trailing.index);
  skip(/^\s+/);
  skip(/^(?:il (?:me |nous )?faut|on a besoin|besoin)\s*(?:de |d')?/);
  // « du lait », « 2 litres de lait », « une douzaine d'œufs », « des yaourts »
  let count: number | null = null;
  let unitWord: string | null = null;
  let quantityText: string | null = null;
  skip(/^(?:du|des|de la|de l'|un peu de|quelques)\s+(?=\d)/);
  const q = skip(QTY_RE);
  if (q) {
    count = parseCount(q[1]);
    unitWord = q[2] ?? null;
    const qtyEnd = start - (q[0].length - q[0].replace(/\s*(?:de |d')$/, '').length);
    quantityText = cleanSpaces(sliceOrig(t, start - q[0].length, qtyEnd));
    if (count === 1 && !unitWord) quantityText = null;
  }
  skip(ARTICLE_RE);
  const label = cleanSpaces(sliceOrig(t, start, n.length)).replace(/^[-–—•*·]+\s*/, '').replace(/[.!?]+$/, '');
  const ln = normalizeFr(label);
  if (STOP_LABELS.has(ln) || ln.length < 2) return null;
  return { label: label.slice(0, 120), count, unitWord, quantityText: quantityText ? quantityText.slice(0, 60) : null };
}

function splitItems(t: NText): NText[] {
  const out: NText[] = [];
  let last = 0;
  LIST_SEP.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LIST_SEP.exec(t.n))) {
    if (m[0].length === 0) {
      LIST_SEP.lastIndex++;
      continue;
    }
    out.push(sub(t, last, m.index));
    last = m.index + m[0].length;
  }
  out.push(sub(t, last));
  return out.filter((x) => x.n.trim());
}

/** Articles après le déclencheur (« ajoute », « il manque »…). */
function shoppingItemsAfter(t: NText, trigger: RegExp): VoiceShoppingItem[] {
  const m = trigger.exec(t.n);
  const rest = m ? sub(t, m.index + m[0].length) : t;
  const items: VoiceShoppingItem[] = [];
  for (const piece of splitItems(rest)) {
    const p = parseItem(piece);
    if (!p) continue;
    const packages = p.count != null && p.unitWord && PACKAGE_WORDS.test(p.unitWord) ? Math.min(50, Math.max(1, Math.round(p.count))) : undefined;
    const item: VoiceShoppingItem = { label: capitalizeLabel(p.label) };
    if (p.quantityText) item.quantityText = p.quantityText;
    if (packages) item.packages = packages;
    items.push(item);
  }
  return items;
}

function capitalizeLabel(label: string): string {
  // Libellé tel que dit (minuscules conservées), première lettre en majuscule pour l'affichage.
  return capitalize(label);
}

const ADD_TRIGGER =
  /\b(?:ajoute|ajouter|ajoutes|ajoutez|rajoute|rajouter|rajoutez|mets|mettre|mettez|met|inscris|inscrire|achete|acheter|achetez|rachete|racheter|prends|prendre|prenez|pense a (?:acheter|prendre|racheter)|pense a|n'oublie pas (?:d'acheter|de prendre|de racheter)|n'oublie pas|on a besoin (?:de|d')|il nous faut|il faut (?:acheter|prendre|racheter)|il faudrait (?:acheter|prendre|racheter)|il faudra (?:acheter|prendre|racheter)|il faut|il faudrait|il faudra|besoin (?:de|d')|on doit acheter)(?:-(?:moi|nous))?\s*(?:moi |nous )?(?:a la liste |sur la liste |dans la liste )?/;
const MISSING_TRIGGER =
  /\b(?:il (?:n'|n )?y a plus|(?:il )?n'y a plus|y a plus|il (?:nous )?manque|manque|on (?:n'|n )?a plus|nous n'avons plus|il ne reste plus|il reste plus|on est a court|on a fini|on n'a plus)\s*(?:de |d'|du |des |de la |le |la |les |l')?|^\s*plus (?:de |d')/;

// =============================================================================
// Personnes
// =============================================================================

function personsIn(n: string, persons: FallbackPerson[]): FallbackPerson[] {
  const found: FallbackPerson[] = [];
  for (const p of persons) {
    const first = normalizeFr(p.name.split(/\s+/)[0] ?? p.name);
    const full = normalizeFr(p.name);
    const re = (w: string) => new RegExp(`(?:^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`);
    if ((first.length >= 2 && re(first).test(n)) || (full.length >= 2 && re(full).test(n))) found.push(p);
  }
  return found;
}

function unknownSubject(orig: string, persons: FallbackPerson[]): string | null {
  const m = /^\s*(?:et\s+)?([A-ZÀ-ÖØ-Þ][\p{L}-]{1,30})\s+(?:n['’]|ne\s|est\s|sera\s|mange|part|dîne|dine|déjeune|dejeune)/u.exec(orig);
  if (!m) return null;
  const word = normalizeFr(m[1]);
  if (['on', 'nous', 'je', 'il', 'elle', 'ils', 'elles', 'personne', 'les', 'le', 'la', 'ce', 'demain', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'].includes(word)) return null;
  if (persons.some((p) => normalizeFr(p.name.split(/\s+/)[0]) === word || normalizeFr(p.name) === word)) return null;
  return m[1];
}

// =============================================================================
// Repas
// =============================================================================

const DISH_STOP = new Set(
  (
    "le la les l du de des d un une au aux a en et ou on nous n ne pas plus fait faire fera mange manger cuisine cuisiner prepare preparer repas plat plats diner dejeuner " +
    'ce cette ces soir midi matin aujourd hui demain hier ca cela c est etait eu temps finalement bien vraiment tout tous enfants ont avons ai j vient de finir ' +
    'decale reporte repousse deplace garde reporter decaler place verra alors bon ok merci y qu que qui car parce fatigue fatigues trop le mien lui leur leurs ' +
    'annule annuler laisse tomber saute zappe va vais faut prochain prochaine semaine'
  ).split(/\s+/),
);

function dishTokens(n: string): string[] {
  return n
    .replace(/[^a-z0-9' -]/g, ' ')
    .split(/[\s'-]+/)
    .filter((w) => w.length >= 3 && !DISH_STOP.has(w) && !/^\d+$/.test(w))
    .map(stemFr);
}

function stemFr(w: string): string {
  return w.length > 4 ? w.replace(/(?:es|s|x)$/, '') : w;
}

function dishScore(tokens: string[], title: string): number {
  if (!tokens.length) return 0;
  const tt = new Set(dishTokens(normalizeFr(title)));
  if (!tt.size) return 0;
  const hit = tokens.filter((w) => tt.has(w) || [...tt].some((x) => x.length >= 5 && w.length >= 5 && (x.startsWith(w) || w.startsWith(x)))).length;
  return hit / tokens.length;
}

/** Créneau « du moment » pour un fait passé (« on a mangé… ») : dernier repas écoulé. */
function lastMealMoment(env: FallbackEnv): { date: IsoDate; slot: MealSlot } {
  const has = (s: MealSlot) => env.mealSlots.includes(s);
  if (env.hour >= 18 && has('dinner')) return { date: env.today, slot: 'dinner' };
  if (env.hour >= 11 && has('lunch')) return { date: env.today, slot: 'lunch' };
  if (env.hour < 11) {
    if (has('breakfast') && env.hour >= 8) return { date: env.today, slot: 'breakfast' };
    return { date: addDays(env.today, -1), slot: has('dinner') ? 'dinner' : (env.mealSlots[env.mealSlots.length - 1] ?? 'dinner') };
  }
  return { date: env.today, slot: has('dinner') ? 'dinner' : (env.mealSlots[env.mealSlots.length - 1] ?? 'dinner') };
}

/** Prochain repas (« qu'est-ce qu'on mange ? »). */
function nextMealMoment(env: FallbackEnv): { date: IsoDate; slot: MealSlot } {
  const has = (s: MealSlot) => env.mealSlots.includes(s);
  if (env.hour < 10 && has('breakfast')) return { date: env.today, slot: 'breakfast' };
  if (env.hour < 14 && has('lunch')) return { date: env.today, slot: 'lunch' };
  if (env.hour < 21 && has('dinner')) return { date: env.today, slot: 'dinner' };
  return { date: addDays(env.today, 1), slot: has('lunch') ? 'lunch' : (env.mealSlots[0] ?? 'dinner') };
}

function defaultSlot(env: FallbackEnv): MealSlot {
  return env.mealSlots.includes('dinner') ? 'dinner' : (env.mealSlots[env.mealSlots.length - 1] ?? 'dinner');
}

interface MealTarget {
  date: IsoDate;
  slot: MealSlot;
  mealId: Uuid | null;
}

/**
 * Repas visé. Sans jour cité, un plat nommé est cherché dans la semaine écoulée (`past`) ou à venir
 * (`future`) ; avec `bothWays`, puis dans l'autre sens s'il n'y est pas (« annule le poulet »).
 */
function targetMeal(when: WhenResult, tokens: string[], dir: Direction, env: FallbackEnv, bothWays = false): MealTarget {
  const days = when.dates.length ? when.dates : when.range ? [when.range.start] : [];
  let pool = env.meals;
  if (days.length) pool = pool.filter((m) => days.includes(m.date));
  if (when.slots.length) pool = pool.filter((m) => when.slots.includes(m.slot));
  if (tokens.length) {
    const near = (d: Direction) =>
      env.meals.filter((m) => Math.abs(dayDiff(env.today, m.date)) <= 6 && (d === 'past' ? m.date <= env.today : m.date >= addDays(env.today, -1)));
    const windows = days.length ? [pool] : bothWays ? [near(dir), near(dir === 'past' ? 'future' : 'past')] : [near(dir)];
    for (const window of windows) {
      const ranked = window
        .map((m) => ({ m, s: dishScore(tokens, m.title) }))
        .filter((x) => x.s >= 0.5)
        .sort((a, b) => b.s - a.s || Math.abs(dayDiff(env.today, a.m.date)) - Math.abs(dayDiff(env.today, b.m.date)) || (a.m.status === 'planned' ? -1 : 1));
      if (ranked.length) return { date: ranked[0].m.date, slot: ranked[0].m.slot, mealId: ranked[0].m.id };
    }
  }
  if (days.length) {
    const slot = when.slots[0] ?? (pool.length === 1 ? pool[0].slot : dir === 'past' && days[0] === env.today ? lastMealMoment(env).slot : defaultSlot(env));
    const meal = env.meals.find((m) => m.date === days[0] && m.slot === slot) ?? null;
    return { date: days[0], slot, mealId: meal?.id ?? null };
  }
  const moment = dir === 'past' ? lastMealMoment(env) : nextMealMoment(env);
  const slot = when.slots[0] ?? moment.slot;
  const date = when.slots.length && dir === 'past' && moment.date !== env.today ? env.today : moment.date;
  const meal = env.meals.find((m) => m.date === date && m.slot === slot) ?? null;
  return { date, slot, mealId: meal?.id ?? null };
}

function dayDiff(a: IsoDate, b: IsoDate): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);
}

const SLOT_FR: Record<MealSlot, string> = { breakfast: 'petit-déjeuner', lunch: 'midi', dinner: 'soir' };
const DAY_FR = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

function dayFr(date: IsoDate, today: IsoDate): string {
  const diff = dayDiff(today, date);
  if (diff === 0) return 'aujourd’hui';
  if (diff === 1) return 'demain';
  if (diff === -1) return 'hier';
  return `${DAY_FR[isoWeekday(date) - 1]} ${Number(date.slice(8, 10))}`;
}

function momentFr(date: IsoDate, slot: MealSlot, today: IsoDate): string {
  const diff = dayDiff(today, date);
  if (diff === 0 && slot === 'dinner') return 'ce soir';
  if (diff === 0 && slot === 'lunch') return 'ce midi';
  return `${dayFr(date, today)} ${SLOT_FR[slot]}`;
}

// =============================================================================
// Règles par intention
// =============================================================================

function memoryCategory(n: string): MemoryCategory {
  if (/\b(?:allergi|intoleran|diabet|cholesterol|regime|enceinte|sans gluten|sans lactose|medecin)/.test(n)) return 'health';
  if (/\b(?:four|robot|thermomix|cookeo|plaque|induction|micro-?ondes|friteuse|airfryer|cocotte|congelateur|barbecue|plancha|mixeur|casserole)\b/.test(n)) return 'kitchen';
  if (/\b(?:n'aime|aime|adore|deteste|prefere|gout|raffole)/.test(n)) return 'preference';
  if (/\b(?:le (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|tous les|toutes les|chaque|souvent|d'habitude|habituellement|en general|toujours|courses le)\b/.test(n)) return 'habit';
  if (/\b(?:jamais|pas de|sans|ne mange pas|ne peut pas|interdit|eviter|evite|budget|maximum|max)\b/.test(n)) return 'constraint';
  return 'other';
}

function memoryAction(text: string, env: FallbackEnv): VoiceAction | null {
  const t = text.replace(/[.!]+$/, '').replace(/^\s*(?:que|qu')\s*/i, '').trim();
  if (t.length < 3) return null;
  const n = normalizeFr(t);
  const person = personsIn(n, env.persons)[0] ?? null;
  return { type: 'add_memory_fact', text: capitalize(t).slice(0, 500), personId: person?.id ?? null, personName: person?.name ?? null, category: memoryCategory(n) };
}

function pantryLocation(n: string): PantryLocation {
  if (/\b(?:congel|surgel|glace|glaces)/.test(n)) return 'congelateur';
  if (/\b(?:pates|riz|farine|sucre|conserve|biscuit|cereale|chocolat|cafe|the|huile|epice|gateau|chips|lentille|semoule|boite|confiture|miel|sauce tomate|compote en gourde)/.test(n)) return 'placard';
  return 'frigo';
}

function pantryItems(t: NText, env: FallbackEnv): PantryItemInput[] {
  const pieces = splitItems(t);
  const parsed: { item: PantryItemInput; hasDate: boolean }[] = [];
  for (const piece of pieces) {
    const when = parseWhen(piece.n, env.today, 'future');
    const date = when.dates[0] ?? when.range?.end ?? null;
    // Libellé : texte avant le verbe ou la première expression de date.
    const cut = /\s(?:perime|periment|perimera|perimeront|expire|expirent|expirera|dlc|ddm|a consommer|date limite|bon(?:ne)?s? jusqu|a manger avant|limite|est bon|sont bons|le \d|le 1er|au \d|avant|jusqu|demain|aujourd'hui|apres-demain|ce soir|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b|\d{1,2}\/\d{1,2})/.exec(` ${piece.n}`);
    const labelEnd = cut ? Math.max(0, cut.index - 1) : piece.n.length;
    const labelPart = sub(piece, 0, labelEnd);
    const p = parseItem(labelPart);
    if (!p) continue;
    const label = p.label.replace(/^(?:et |puis )/i, '');
    if (normalizeFr(label).length < 2) continue;
    const item: PantryItemInput = {
      label: capitalize(label).slice(0, 120),
      location: pantryLocation(piece.n + ' ' + t.n),
      expiryDate: date,
      expiryKind: date ? (/\b(?:ddm|de preference|preference)\b/.test(piece.n) ? 'ddm' : 'dlc') : null,
      addedVia: 'voice',
    };
    if (p.count != null && p.count > 0 && p.count <= 1000) {
      item.quantity = p.count;
      item.unit = p.unitWord ? unitFromWord(p.unitWord) : 'piece';
    }
    parsed.push({ item, hasDate: !!date });
  }
  // « les yaourts et la crème périment le 5 » : la date s'applique aux articles sans date voisins.
  for (let i = 0; i < parsed.length; i++) {
    if (parsed[i].hasDate) continue;
    const donor = parsed.slice(i + 1).find((x) => x.hasDate) ?? [...parsed.slice(0, i)].reverse().find((x) => x.hasDate);
    if (donor) {
      parsed[i].item.expiryDate = donor.item.expiryDate;
      parsed[i].item.expiryKind = donor.item.expiryKind;
    }
  }
  return parsed.map((x) => x.item);
}

function unitFromWord(w: string): PantryItemInput['unit'] {
  if (/^(?:kg|kilos?|kilogrammes?)$/.test(w)) return 'kg';
  if (/^(?:g|gr|grammes?)$/.test(w)) return 'g';
  if (/^(?:l|litres?)$/.test(w)) return 'l';
  if (/^(?:cl|centilitres?)$/.test(w)) return 'cl';
  if (/^(?:ml|millilitres?)$/.test(w)) return 'ml';
  if (/^(?:pots?)$/.test(w)) return 'pot';
  if (/^(?:boites?)$/.test(w)) return 'boite';
  if (/^(?:sachets?)$/.test(w)) return 'sachet';
  if (/^(?:tranches?)$/.test(w)) return 'tranche';
  if (/^(?:bottes?)$/.test(w)) return 'botte';
  return 'piece';
}

function swapMode(n: string): SwapMode {
  if (/\b(?:plus rapide|rapide|vite|moins long|express|pas le temps)\b/.test(n)) return 'faster';
  if (/\b(?:moins cher|pas cher|economique|petit budget|moins couteux)\b/.test(n)) return 'cheaper';
  if (/\b(?:plus sain|plus leger|leger|equilibre|legumes|healthy|moins gras)\b/.test(n)) return 'healthier';
  if (/\b(?:perime|dlc|restes?|utilise|finir|placard|frigo)\b/.test(n)) return 'use_expiring';
  return 'other';
}

function feedbackRating(n: string): 1 | 2 | 3 | 4 {
  if (/\b(?:pas aime|deteste|pas bon|mauvais|nul|rate|immangeable|degoutant|beurk)\b/.test(n)) return 1;
  if (/\b(?:bof|moyen|moyennement|pas terrible|trop sale|fade|sec|trop cuit|sans plus)\b/.test(n)) return 2;
  if (/\b(?:adore|a refaire|on refera|un regal|parfait|genial|excellent|excellente|delicieux|delicieuse|top|super bon|trop bon)\b/.test(n)) return 4;
  return 3;
}

function budgetCents(n: string): number | null {
  const m = /(\d+(?:[ .]\d{3})*(?:[.,]\d{1,2})?)\s*(?:euros?|eur|€|balles)?/.exec(n.replace(/\bbudget\b/, ' budget '));
  if (!m) return null;
  const v = Number(m[1].replace(/[ .](?=\d{3}\b)/g, '').replace(',', '.'));
  if (!Number.isFinite(v) || v < 0 || v > 10_000) return null;
  return Math.round(v * 100);
}

// =============================================================================
// Point d'entrée
// =============================================================================

export const FALLBACK_HELP =
  'Je n’ai pas compris. Essayez par exemple : « Ajoute du lait et des œufs », « Il manque du beurre », « Léa n’est pas là jeudi soir », « Retiens que Paul n’aime pas les champignons » ou « Le yaourt périme le 5 ».';

/** Interprète une commande écrite sans IA. */
export function interpretFallback(text: string, env: FallbackEnv): FallbackResult {
  const full = ntext(text.trim());
  const actions: VoiceAction[] = [];
  const notes: string[] = [];

  // Recette dictée : tout le texte décrit la recette.
  if (RE.recipe.test(full.n)) {
    const body = text.trim().replace(/^\s*(?:alors |bon |ok )?(?:voilà|voila|voici)\s+(?:comment on (?:fait|prépare|prepare|cuisine)|la recette (?:du|de la|des|de l'|de|d')?|ma recette (?:du|de la|des|de)?|notre recette (?:du|de la|des|de)?)\s*/i, '');
    const cleaned = body.replace(/^\s*(?:ajoute|enregistre|note|crée|cree|nouvelle)(?: la| une)? (?:nouvelle )?recette(?: (?:du|de la|des|de l'|de|d'))?\s*[:,-]?\s*/i, '');
    try {
      const draft = parseRecipeTextFallback(cleaned || text, 'Analyse simplifiée sans assistant IA : relisez les ingrédients et les étapes.');
      // « Le chili » -> « Chili » (titre de fiche sans article).
      const bare = draft.title.replace(/^(?:le|la|les)\s+(?=\p{L})|^l['’](?=\p{L})/iu, '');
      if (bare.length >= 3 && bare !== draft.title) draft.title = bare.charAt(0).toLocaleUpperCase('fr-FR') + bare.slice(1);
      actions.push({ type: 'add_recipe', draft });
      return { reply: `Je prépare la fiche « ${draft.title} » : relisez-la avant de l’enregistrer.`, actions };
    } catch {
      return { reply: 'Je n’ai pas réussi à lire cette recette : saisissez-la depuis la page Recettes.', actions: [{ type: 'answer', text: 'Je n’ai pas réussi à lire cette recette : saisissez-la depuis la page Recettes.' }] };
    }
  }

  const clauses = clausesOf(full);
  let lastMeal: MealTarget | null = null;

  for (const [ci, c] of clauses.entries()) {
    const n = c.t.n;
    switch (c.intent) {
      case 'memory': {
        const m = RE.memory.exec(n);
        const a = memoryAction(m ? sliceOrig(c.t, m.index + m[0].length, n.length) : c.t.orig, env);
        if (a) actions.push(a);
        break;
      }
      case 'preference': {
        const a = memoryAction(c.t.orig, env);
        if (a) actions.push(a);
        break;
      }
      case 'budget': {
        const cents = budgetCents(n);
        if (cents != null) actions.push({ type: 'set_budget', weeklyBudgetCents: cents });
        break;
      }
      case 'question': {
        const when = parseWhen(n, env.today, 'future');
        const target = when.dates.length || when.slots.length ? targetMeal(when, [], 'future', env) : nextMealMoment(env);
        const day = when.dates[0] ?? target.date;
        const slots = when.slots.length ? when.slots : when.dates.length ? env.mealSlots : [target.slot];
        const meals = env.meals.filter((m) => m.date === day && slots.includes(m.slot));
        const answer = meals.length
          ? meals.map((m) => `${capitalize(momentFr(m.date, m.slot, env.today))} : ${m.title}${m.status === 'cooked' ? ' (déjà cuisiné)' : m.status === 'skipped' ? ' (non cuisiné)' : ''}.`).join(' ')
          : `Rien n’est prévu ${slots.length === 1 ? momentFr(day, slots[0], env.today) : dayFr(day, env.today)} pour l’instant : générez la semaine ou choisissez une recette.`;
        actions.push({ type: 'answer', text: answer });
        break;
      }
      case 'absence': {
        const when = parseWhen(n, env.today, 'future');
        let persons = personsIn(n, env.persons);
        if (/\b(?:les enfants|des enfants)\b/.test(n)) persons = [...persons, ...env.persons.filter((p) => p.isChild && !persons.includes(p))];
        const unknown = persons.length ? null : unknownSubject(c.t.orig, env.persons);
        if (unknown) {
          notes.push(`Je ne connais pas « ${unknown} » dans le foyer : ajoutez cette personne dans Foyer pour noter ses absences.`);
          break;
        }
        if (!persons.length) persons = env.persons;
        if (!persons.length) {
          notes.push('Ajoutez d’abord les personnes du foyer pour noter les absences.');
          break;
        }
        const start = when.range?.start ?? when.dates[0] ?? env.today;
        const end = when.range?.end ?? when.dates[when.dates.length - 1] ?? start;
        const noteMatch = /\b(?:a la cantine|au restaurant|chez [a-z' -]{2,30}|en vacances|en deplacement|en voyage|invites?)\b/.exec(n);
        actions.push({
          type: 'set_absence',
          personIds: persons.map((p) => p.id),
          personNames: persons.map((p) => p.name),
          startDate: start <= end ? start : end,
          endDate: start <= end ? end : start,
          slots: when.slots.length ? when.slots : ['breakfast', 'lunch', 'dinner'],
          note: noteMatch ? capitalize(sliceOrig(c.t, noteMatch.index, noteMatch.index + noteMatch[0].length)) : null,
        });
        break;
      }
      case 'pantry': {
        const items = pantryItems(c.t, env);
        const prev = actions[actions.length - 1];
        if (items.length && prev?.type === 'add_pantry_items') prev.items.push(...items);
        else if (items.length) actions.push({ type: 'add_pantry_items', items });
        break;
      }
      case 'skip': {
        const pp = RE.postpone.exec(n);
        const srcN = pp ? n.slice(0, pp.index) : n;
        const dir = skipDirection(srcN);
        const when = parseWhen(srcN, env.today, dir);
        const tokens = dishTokens(when.rest);
        const target = targetMeal(when, tokens, dir, env, true);
        const reasonM = /\b(?:parce qu'|parce que|car |pas eu le temps|trop fatigues?|on etait|on a mange (?:dehors|au restaurant|chez)|on est sortis|imprevu|on n'avait pas)/.exec(n);
        const reason = reasonM
          ? capitalize(
              cleanSpaces(sliceOrig(c.t, reasonM.index, pp && pp.index > reasonM.index ? pp.index : n.length))
                .replace(/^(?:parce qu['’]|parce que|car)\s*/i, '')
                .replace(/\s+(?:ce soir|ce midi|ce matin|hier(?: soir| midi)?|aujourd['’]hui|tout à l['’]heure)\s*$/i, ''),
            )
          : null;
        const action: Extract<VoiceAction, { type: 'skip_meal' }> = { type: 'skip_meal', date: target.date, slot: target.slot, mealId: target.mealId, reason: reason || null, action: 'cancel', targetDate: null, targetSlot: null };
        if (pp) applyPostpone(action, postponeTarget(n.slice(pp.index), env.today), env);
        actions.push(action);
        lastMeal = target;
        break;
      }
      case 'postpone': {
        const prev = actions[actions.length - 1];
        const pp = RE.postpone.exec(n);
        if (prev && prev.type === 'skip_meal') {
          // « …, on les décale à demain » / « …, demain on les fera » : toute la proposition donne la cible.
          applyPostpone(prev, postponeTarget(n, env.today), env);
          break;
        }
        // « Le poulet de jeudi, on le décale à samedi » : la proposition précédente (sans intention) désigne le repas.
        const lead = ci > 0 && clauses[ci - 1].intent === null ? clauses[ci - 1].t.n + ' ' : '';
        const before = lead + (pp ? n.slice(0, pp.index) : '');
        const after = pp ? n.slice(pp.index + pp[0].length) : n;
        // « décale les lasagnes de mercredi à vendredi » : le repas d'origine (plat, « de mercredi ») est avant
        // le « à » qui introduit la date cible ; un report vise par défaut un repas à venir.
        const split = splitPostpone(after, env.today);
        const tokens = dishTokens(parseWhen(before + ' ' + after, env.today, 'future').rest);
        const source = targetMeal(parseWhen(split ? `${before} ${split.source}` : before, env.today, 'future'), tokens, 'future', env, true);
        const action: Extract<VoiceAction, { type: 'skip_meal' }> = { type: 'skip_meal', date: source.date, slot: source.slot, mealId: source.mealId, reason: null, action: 'postpone', targetDate: null, targetSlot: null };
        applyPostpone(action, split ? split.target : after, env);
        actions.push(action);
        lastMeal = source;
        break;
      }
      case 'cooked': {
        const when = parseWhen(n, env.today, 'past');
        const tokens = dishTokens(when.rest);
        const target = targetMeal(when, tokens, 'past', env);
        actions.push({ type: 'mark_cooked', date: target.date, slot: target.slot, mealId: target.mealId });
        lastMeal = target;
        break;
      }
      case 'feedback': {
        const when = parseWhen(n, env.today, 'past');
        const tokens = dishTokens(when.rest);
        const target = !when.dates.length && !when.slots.length && !tokens.length && lastMeal ? lastMeal : targetMeal(when, tokens, 'past', env);
        actions.push({ type: 'feedback', date: target.date, slot: target.slot, mealId: target.mealId, rating: feedbackRating(n), comment: capitalize(c.t.orig.replace(/^(?:et|mais)\s+/i, '')).slice(0, 1000) });
        break;
      }
      case 'swap': {
        const when = parseWhen(n, env.today, 'future');
        const tokens = dishTokens(when.rest.replace(/\b(?:change|changer|remplace|remplacer|trouve|trouver|propose|proposer|autre|chose|idee|rapide|cher|sain|leger|simple|moins|plus)\b/g, ' '));
        const target = targetMeal(when, tokens, 'future', env);
        actions.push({ type: 'swap_meal', date: target.date, slot: target.slot, mealId: target.mealId, mode: swapMode(n), instructions: null });
        break;
      }
      case 'generate': {
        const monday = mondayOf(env.today);
        const weekStart = /\bprochaine?\b|\bsuivante\b/.test(n) ? addDays(monday, 7) : env.weekStart && env.weekStart >= monday ? mondayOf(env.weekStart) : monday;
        // « avec plus de légumes » -> « Plus de légumes » ; « sans poisson » garde son mot-clé.
        const im = /(?:\b(avec|en mettant|en privilegiant|mais)|(:))\s+(.+)$|\b(?:en evitant|sans)\s+.+$/.exec(n);
        const from = im ? (im[3] !== undefined ? im.index + im[0].length - im[3].length : im.index) : -1;
        const instructions = im ? capitalize(cleanSpaces(sliceOrig(c.t, from, n.length))).slice(0, 500) : null;
        actions.push({ type: 'generate_week', weekStart, instructions });
        break;
      }
      case 'missing': {
        const items = shoppingItemsAfter(c.t, MISSING_TRIGGER);
        const prev = actions[actions.length - 1];
        if (items.length && prev?.type === 'report_missing') prev.items.push(...items.map(({ label }) => ({ label })));
        else if (items.length) actions.push({ type: 'report_missing', items: items.map(({ label }) => ({ label })), mealId: env.mealId ?? null });
        break;
      }
      case 'add': {
        const items = shoppingItemsAfter(c.t, ADD_TRIGGER);
        if (items.length) {
          const prev = actions[actions.length - 1];
          if (prev && prev.type === 'add_shopping_items') prev.items.push(...items);
          else actions.push({ type: 'add_shopping_items', items });
        }
        break;
      }
      default:
        break;
    }
  }

  const meaningful = actions.filter((a) => a.type !== 'answer');
  if (!actions.length) {
    const help = notes.length ? notes.join(' ') : RE.genericQuestion.test(full.n) ? 'Sans l’assistant IA, je réponds seulement aux questions sur les repas prévus (« qu’est-ce qu’on mange ce soir ? »).' : FALLBACK_HELP;
    return { reply: help, actions: notes.length ? [] : [{ type: 'answer', text: help }] };
  }
  const answers = actions.filter((a): a is Extract<VoiceAction, { type: 'answer' }> => a.type === 'answer').map((a) => a.text);
  const summary = meaningful.length ? `J’ai compris ${meaningful.length === 1 ? 'une action' : `${meaningful.length} actions`} : vérifiez puis confirmez.` : '';
  return { reply: cleanSpaces([...answers, summary, ...notes].filter(Boolean).join(' ')), actions };
}

/** Formes passées (« on n'a pas fait », « pas eu le temps », « on a annulé ») : le repas visé est derrière nous. */
const SKIP_PAST = /\b(?:n'a|a|n'avons|avons|n'ai|ai|n'ont|ont|n'avait|avait|n'avions|avions) pas\b|\bpas eu le temps\b|\b(?:a|avons|ai|ont) (?:annule|saute|zappe)\b/;
/** Formes à venir (« annule », « on ne fera pas », « on zappe ») : le repas visé est devant nous. */
const SKIP_FUTURE = /\b(?:annule|annuler|annulez|zappe|zapper|zappez|saute|sauter|sautez|laisse tomber|va pas|vais pas|allons pas|vont pas|fera pas|ferons pas|feront pas|mangera pas|mangerons pas|mangeront pas|fait pas|fais pas|faisons pas)\b/;

function skipDirection(n: string): Direction {
  if (SKIP_PAST.test(n)) return 'past';
  return SKIP_FUTURE.test(n) ? 'future' : 'past';
}

const POSTPONE_PREP = /(?:^|\s)(?:a|au|pour|jusqu'a|jusqu'au)\s+/g;

/**
 * Sépare « <repas d'origine> à <date cible> » (texte après le verbe de report) : dernier « à|au|pour|jusqu'à »
 * suivi d'un jour (à défaut d'un créneau seul). null s'il n'y en a pas.
 */
function splitPostpone(n: string, today: IsoDate): { source: string; target: string } | null {
  let dated: { start: number; end: number } | null = null;
  let slotOnly: { start: number; end: number } | null = null;
  for (const m of n.matchAll(POSTPONE_PREP)) {
    const end = m.index + m[0].length;
    const w = parseWhen(n.slice(end), today, 'future');
    if (w.dates.length || w.range) dated = { start: m.index, end };
    else if (w.slots.length) slotOnly = { start: m.index, end };
  }
  const cut = dated ?? slotOnly;
  return cut ? { source: n.slice(0, cut.start), target: n.slice(cut.end) } : null;
}

/** Partie « date cible » d'un report (sans le repas d'origine). */
function postponeTarget(n: string, today: IsoDate): string {
  return splitPostpone(n, today)?.target ?? n;
}

function applyPostpone(action: Extract<VoiceAction, { type: 'skip_meal' }>, n: string, env: FallbackEnv): void {
  // Un jour de semaine se lit après le repas d'origine (« de jeudi à samedi ») ; « demain » part d'aujourd'hui.
  const relative = /\b(?:demain|apres[- ]demain|aujourd'hui|ce soir|ce midi|dans \S+ (?:jours?|semaines?))\b/.test(n);
  const ref = !relative && action.date >= env.today ? action.date : env.today;
  const when = parseWhen(n, ref, 'future');
  // Dernière date citée : « de mercredi à vendredi » sans « à » isolable vise vendredi.
  let date = when.dates[when.dates.length - 1] ?? when.range?.start ?? null;
  if (!date) date = addDays(action.date >= env.today ? action.date : env.today, 1);
  if (date === action.date && !when.slots.length) date = addDays(date, 1);
  action.action = 'postpone';
  action.targetDate = date;
  action.targetSlot = when.slots[0] ?? action.slot;
}
