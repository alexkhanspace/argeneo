import type { IngredientInput, RecipeDraft, RecipeStep } from '@shared/api-types';
import { parseFrNumber } from '../../domain/units';
import {
  gramsPerPieceFor,
  guessCourse,
  guessEmoji,
  inferMarkers,
  isPackagingUnit,
  isPantryStapleKey,
  keyOf,
  normName,
  parseIngredientText,
  startsWithQuantity,
} from './ingredients';
import { RECIPE_LIMITS } from './schemas';

/**
 * Analyse de repli d'une recette en texte libre, sans IA :
 *   - titre = première ligne (ou ce qui précède « : » pour une dictée d'une seule phrase) ;
 *   - lignes « 200 g de penne », « 2 oignons », « 1 c. à soupe d'huile » -> ingrédients ;
 *   - sections « Ingrédients » / « Préparation » reconnues ;
 *   - « pour 6 personnes », « préparation : 20 min », « cuisson : 1 h » -> portions et temps ;
 *   - le reste = étapes.
 * Le résultat est un brouillon à relire (assumptions explique ce qui a été supposé).
 */

const WORD_NUMBERS: Record<string, number> = { une: 1, un: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, dix: 10, douze: 12 };

/** Durée en minutes dans un texte : « 1 h 30 », « 45 min », « une heure et demie », « 20 minutes ». */
export function parseDurationFr(text: string): number | null {
  const t = normName(text);
  let m = /(\d+)\s*h(?:eures?)?(?![a-z])\s*(?:et\s*)?(\d{1,2})?(?!\d)/.exec(t);
  if (m) {
    const h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : /et demie/.test(t.slice(m.index)) ? 30 : 0;
    return h * 60 + min;
  }
  m = /(\d+(?:[.,]\d+)?)\s*(?:min|mn|minutes?)\b/.exec(t);
  if (m) return Math.round(parseFrNumber(m[1]) ?? 0) || null;
  if (/une demi[- ]heure/.test(t)) return 30;
  if (/un quart d'heure/.test(t)) return 15;
  if (/trois quarts d'heure/.test(t)) return 45;
  m = /\b(une|un|deux|trois|quatre|cinq|six)\s+heures?(\s+et\s+demie)?/.exec(t);
  if (m) return (WORD_NUMBERS[m[1]] ?? 1) * 60 + (m[2] ? 30 : 0);
  m = /\b(dix|quinze|vingt|trente|quarante|cinquante)\s+minutes?/.exec(t);
  if (m) return { dix: 10, quinze: 15, vingt: 20, trente: 30, quarante: 40, cinquante: 50 }[m[1]] ?? null;
  return null;
}

const INGREDIENTS_HEADER = /^(?:#+\s*)?(liste des )?ingr[ée]dients?\b[^:]*:?\s*$/i;
const STEPS_HEADER = /^(?:#+\s*)?(pr[ée]paration|[ée]tapes?|instructions?|m[ée]thode|r[ée]alisation|d[ée]roulement|la recette)\s*:?\s*$/i;
const SERVINGS_RE = /\b(?:pour\s+)?(\d{1,2})\s*(?:personnes?|pers\.?|portions?|parts?|convives)\b/i;
const SERVINGS_WORDS_RE = /\bpour\s+(deux|trois|quatre|cinq|six|huit|dix|douze)\s+(?:personnes?|portions?|parts?)\b/i;
/** « 2 heures au four », « Une heure de cuisson » : une durée, pas un ingrédient. */
const DURATION_START = /^\s*(\d+(?:[.,]\d+)?|une?|deux|trois|quatre|une demi)[\s-]*(h\b|heures?|min\b|minutes?|mn\b)/i;
const PREP_RE = /^\s*(?:temps de\s+)?pr[ée]paration\s*:?\s*(.+)$/i;
const COOK_RE = /^\s*(?:temps de\s+)?cuisson\s*:?\s*(.+)$/i;

function cleanTitle(line: string): string {
  return line
    .replace(/^#+\s*/, '')
    .replace(/\s*[(–—-]?\s*(pour\s+)?\d{1,2}\s*(personnes?|pers\.?|portions?|parts?)\s*\)?\s*$/i, '')
    .replace(/^(recette|titre)\s*(de|du|des|:)?\s*:?\s*/i, '')
    .replace(/[:.\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, RECIPE_LIMITS.titleMax);
}

function capitalize(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}

function cleanStep(line: string): string {
  return capitalize(
    line
      .replace(/^\s*(?:[-–—•*·]|\d{1,2}\s*[.)°-]|[ée]tape\s*\d+\s*[:.)-]?)\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/** Une ligne courte sans verbe ni ponctuation de phrase ressemble à un ingrédient (« sel, poivre »). */
function looksLikeIngredientList(line: string): boolean {
  const s = line.trim();
  if (!s || /[.!?]$/.test(s) || s.length > 80) return false;
  const parts = splitList(s);
  return parts.length >= 1 && parts.every((p) => p.split(/\s+/).length <= 4);
}

function splitList(s: string): string[] {
  return s
    .split(/\s*[,;]\s*|\s+et\s+(?=\S)/i)
    .map((p) => p.trim())
    .filter(Boolean);
}

function toIngredient(text: string): IngredientInput | null {
  const p = parseIngredientText(text);
  if (!p.name) return null;
  const key = keyOf(p.name);
  if (!key) return null;
  return {
    name: p.name,
    display: p.quantity != null ? text.replace(/^[\s\-–—•*·]+/, '').trim().slice(0, 200) : null,
    quantity: p.quantity,
    unit: p.unit,
    gramsPerPiece: isPackagingUnit(p.unit) ? null : (p.unit == null || p.unit === 'piece' || p.unit === 'gousse' || p.unit === 'tranche') && p.quantity != null ? gramsPerPieceFor(key) : null,
    optional: /facultati|si on (veut|aime)|pour d[ée]corer|selon les go[uû]ts/i.test(text),
    pantryStaple: isPantryStapleKey(key),
    note: p.note,
  };
}

/** Brouillon de recette à partir d'un texte libre, sans IA. */
export function parseRecipeTextFallback(text: string, reason: string): RecipeDraft {
  const assumptions: string[] = [reason];
  const rawLines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  let title = '';
  let body: string[] = [];
  if (rawLines.length === 1) {
    // Dictée d'une traite : « Le gratin de la grand-mère : pommes de terre, crème, lardons, une heure au four »
    const line = rawLines[0];
    const colon = line.search(/\s*[:–—]\s+/);
    if (colon > 0 && colon <= RECIPE_LIMITS.titleMax) {
      title = cleanTitle(line.slice(0, colon));
      body = splitList(line.slice(colon).replace(/^\s*[:–—]\s*/, ''));
    } else {
      const firstSentence = line.split(/(?<=[.!?])\s+/)[0];
      title = cleanTitle(firstSentence.length <= RECIPE_LIMITS.titleMax ? firstSentence : line.slice(0, 60));
      body = line
        .slice(firstSentence.length)
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  } else {
    title = cleanTitle(rawLines[0]);
    body = rawLines.slice(1);
  }
  if (!title) title = 'Nouvelle recette';

  let servings: number | null = null;
  let prepMinutes: number | null = null;
  let cookMinutes: number | null = null;
  const ingredients: IngredientInput[] = [];
  const steps: RecipeStep[] = [];
  let mode: 'auto' | 'ingredients' | 'steps' = 'auto';

  const titleServings = SERVINGS_RE.exec(rawLines[0] ?? '');
  if (titleServings) servings = Number(titleServings[1]);

  for (const line of body) {
    if (INGREDIENTS_HEADER.test(line)) {
      mode = 'ingredients';
      const sm = SERVINGS_RE.exec(line);
      if (sm) servings = Number(sm[1]);
      continue;
    }
    if (STEPS_HEADER.test(line)) {
      mode = 'steps';
      continue;
    }
    const sm = SERVINGS_RE.exec(line) ?? SERVINGS_WORDS_RE.exec(line);
    const isOnlyServings = sm && line.replace(sm[0], '').replace(/[\s:.,-]/g, '').length < 3;
    if (sm && servings == null) servings = /^\d+$/.test(sm[1]) ? Number(sm[1]) : (WORD_NUMBERS[sm[1].toLowerCase()] ?? null);
    if (isOnlyServings) continue;
    const prep = PREP_RE.exec(line);
    if (prep && line.length < 60) {
      const d = parseDurationFr(prep[1]);
      if (d != null) {
        prepMinutes = d;
        const cookPart = /cuisson\s*:?\s*(.+)$/i.exec(prep[1]);
        if (cookPart) cookMinutes = parseDurationFr(cookPart[1]);
        continue;
      }
    }
    const cook = COOK_RE.exec(line);
    if (cook && line.length < 60) {
      const d = parseDurationFr(cook[1]);
      if (d != null) {
        cookMinutes = d;
        continue;
      }
    }

    const quantityLine = startsWithQuantity(line) && !DURATION_START.test(line);
    const asIngredient =
      mode === 'ingredients' || (mode === 'auto' && (quantityLine || (rawLines.length === 1 ? looksLikeIngredientList(line) && parseDurationFr(line) == null : false)));
    if (asIngredient && mode !== 'steps') {
      const items = quantityLine && !/,\s*\d/.test(line) ? [line] : splitList(line);
      for (const item of items) {
        const ing = toIngredient(item);
        if (ing && ingredients.length < RECIPE_LIMITS.ingredientsMax) ingredients.push(ing);
      }
      continue;
    }
    if (mode === 'auto' && rawLines.length > 1 && steps.length === 0 && looksLikeIngredientList(line) && line.split(/\s+/).length <= 4) {
      const items = splitList(line)
        .map(toIngredient)
        .filter((i): i is IngredientInput => i != null);
      if (items.length) {
        for (const ing of items) if (ingredients.length < RECIPE_LIMITS.ingredientsMax) ingredients.push(ing);
        continue;
      }
    }
    const stepText = cleanStep(line);
    if (stepText && steps.length < RECIPE_LIMITS.stepsMax) {
      const minutes = parseDurationFr(stepText);
      steps.push(minutes != null ? { text: stepText.slice(0, 2000), minutes } : { text: stepText.slice(0, 2000) });
    }
  }

  if (servings == null || servings < 1 || servings > RECIPE_LIMITS.servingsMax) {
    servings = 4;
    assumptions.push('Nombre de portions non précisé\u00a0: 4 par défaut.');
  }
  if (cookMinutes == null) {
    const cooking = steps.filter((s) => s.minutes != null && /(cui|four|mijot|r[oô]ti|gratin|bouill|po[eê]l|frit|dore)/i.test(s.text));
    if (cooking.length) cookMinutes = cooking.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
  }
  if (!ingredients.length) assumptions.push('Aucun ingrédient reconnu\u00a0: ajoutez-les avec leurs quantités.');
  else if (ingredients.some((i) => i.quantity == null && !i.pantryStaple)) assumptions.push('Certaines quantités manquent\u00a0: complétez-les pour chiffrer la recette.');
  if (!steps.length) assumptions.push('Aucune étape reconnue\u00a0: ajoutez la préparation.');

  const keys = ingredients.map((i) => keyOf(i.name));
  const markers = inferMarkers(keys);
  if (markers.allergens.length) assumptions.push('Allergènes déduits des ingrédients\u00a0: vérifiez-les.');

  return {
    title: capitalize(title),
    description: null,
    emoji: guessEmoji(title, keys),
    servings,
    prepMinutes,
    cookMinutes,
    difficulty: null,
    course: guessCourse(title),
    mealSlots: ['lunch', 'dinner'],
    tags: [],
    cuisine: null,
    steps,
    allergens: markers.allergens,
    dietFlags: markers.dietFlags,
    origin: 'family',
    sourceNote: null,
    nutritionPerServing: null,
    ingredients,
    assumptions,
  };
}
