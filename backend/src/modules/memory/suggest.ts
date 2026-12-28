import { z } from 'zod';
import type { MealSlot, MemoryCategory, MemoryFactSuggestion, Uuid, IsoDate } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { addDays, isoWeekday, mondayOf, todayParis } from '../../lib/dates';
import { HttpError } from '../../lib/errors';
import { getGemini, type GeminiClient, type JsonSchema } from '../../services/gemini';
import { buildHouseholdContext, contextToPrompt } from '../../services/gemini/context';
import { COLON, cleanTextFr, deFr, firstNameOf, normalizeTextFr, quoteFr, SLOT_WORDS_FR, truncateFr, weekdayNameFr } from './format';
import { fetchEventRows, toEventDtos } from './history';
import { MEMORY_CATEGORIES, FACT_TEXT_MAX, FACT_TEXT_MIN } from './schemas';
import { dismissedTexts, guessCategory, listFacts } from './service';
import { missingLabelsOf } from './summaries';

/**
 * Propositions de faits (POST /api/memory/suggest) : au plus 6 faits nouveaux, utiles et
 * non redondants, à valider par l'utilisateur (puis POST /api/memory/facts).
 *
 * - Avec Gemini (label « memory.suggest ») : à partir des 60 derniers événements du journal
 *   (repas non cuisinés et leurs raisons, avis, recettes souvent refaites, manques, absences),
 *   d'indices calculés et des faits existants.
 * - Sans Gemini (non configuré ou en échec) : règles simples sur les mêmes données.
 * Les faits existants (actifs ou non) et les propositions écartées ne sont jamais reproposés.
 */

export const MAX_SUGGESTIONS = 6;
export const HISTORY_EVENTS_FOR_PROMPT = 60;
const SKIP_WINDOW_DAYS = 56;
const OFTEN_COOKED_WINDOW_DAYS = 56;
const OFTEN_COOKED_MIN = 3;
const MISSING_WINDOW_DAYS = 90;
const ABSENCE_WINDOW_DAYS = 84;
const FEEDBACK_WINDOW_DAYS = 365;

// -----------------------------------------------------------------------------
// Indices calculés
// -----------------------------------------------------------------------------

export interface MemorySignals {
  skipped: { isoWeekday: number; slot: MealSlot | null; count: number; reasons: string[] }[];
  loved: { recipeId: Uuid; title: string; count: number }[];
  disliked: { recipeId: Uuid; title: string; personId: Uuid | null; personName: string | null }[];
  oftenCooked: { recipeId: Uuid; title: string; count: number }[];
  missing: { label: string; count: number }[];
  absences: { personId: Uuid; name: string; isoWeekday: number; slot: MealSlot | null; weeks: number }[];
}

export async function collectSignals(db: Queryable, householdId: Uuid, today: IsoDate = todayParis()): Promise<MemorySignals> {
  const [skippedRows, feedbackRows, cookedRows, missingRows, absenceRows, household] = await Promise.all([
    db.many<{ date: IsoDate; slot: MealSlot; reason: string | null }>(
      `SELECT m.date, m.slot, nullif(btrim(m.skipped_reason), '') AS reason
         FROM meals m
        WHERE m.household_id = $1 AND m.status = 'skipped' AND m.date BETWEEN $2::date AND $3::date
        ORDER BY m.date DESC`,
      [householdId, addDays(today, -SKIP_WINDOW_DAYS), today],
    ),
    db.many<{ recipe_id: Uuid; title: string; person_id: Uuid | null; person_name: string | null; rating: number; created_at: string }>(
      `SELECT f.recipe_id, r.title, f.person_id, p.name AS person_name, f.rating, f.created_at
         FROM feedback f
         JOIN recipes r ON r.id = f.recipe_id AND r.household_id = f.household_id
         LEFT JOIN persons p ON p.id = f.person_id AND p.household_id = f.household_id
        WHERE f.household_id = $1 AND f.created_at >= now() - make_interval(days => $2)
        ORDER BY f.created_at DESC`,
      [householdId, FEEDBACK_WINDOW_DAYS],
    ),
    db.many<{ recipe_id: Uuid; title: string; count: number }>(
      `SELECT m.recipe_id, r.title, count(*)::int AS count
         FROM meals m JOIN recipes r ON r.id = m.recipe_id AND r.household_id = m.household_id
        WHERE m.household_id = $1 AND m.status = 'cooked' AND m.date BETWEEN $2::date AND $3::date AND NOT r.archived
        GROUP BY m.recipe_id, r.title
       HAVING count(*) >= ${OFTEN_COOKED_MIN}
        ORDER BY count DESC, r.title`,
      [householdId, addDays(today, -OFTEN_COOKED_WINDOW_DAYS), today],
    ),
    db.many<{ payload: Record<string, unknown> | null; created_at: string }>(
      `SELECT payload, created_at FROM events
        WHERE household_id = $1 AND type = 'item_missing' AND created_at >= now() - make_interval(days => $2)`,
      [householdId, MISSING_WINDOW_DAYS],
    ),
    db.many<{ person_id: Uuid; name: string; start_date: IsoDate; end_date: IsoDate; slots: MealSlot[] }>(
      `SELECT a.person_id, p.name, a.start_date, a.end_date, a.slots
         FROM absences a JOIN persons p ON p.id = a.person_id AND p.household_id = a.household_id
        WHERE a.household_id = $1 AND p.is_active AND a.end_date >= $2::date AND a.start_date <= $3::date
          AND a.end_date - a.start_date <= 1`,
      [householdId, addDays(today, -ABSENCE_WINDOW_DAYS), today],
    ),
    db.one<{ meal_slots: MealSlot[] }>('SELECT meal_slots FROM households WHERE id = $1', [householdId], 'Foyer introuvable.'),
  ]);

  // Repas non cuisinés : par jour de semaine, créneau dominant.
  const skipped: MemorySignals['skipped'] = [];
  const byDay = new Map<number, { date: IsoDate; slot: MealSlot; reason: string | null }[]>();
  for (const r of skippedRows) {
    const wd = isoWeekday(r.date);
    byDay.set(wd, [...(byDay.get(wd) ?? []), r]);
  }
  for (const [wd, rows] of byDay) {
    if (rows.length < 2) continue;
    const bySlot = new Map<MealSlot, number>();
    for (const r of rows) bySlot.set(r.slot, (bySlot.get(r.slot) ?? 0) + 1);
    const [topSlot, topCount] = [...bySlot.entries()].sort((a, b) => b[1] - a[1])[0];
    const slot = topCount >= 2 ? topSlot : null;
    const kept = slot ? rows.filter((r) => r.slot === slot) : rows;
    skipped.push({ isoWeekday: wd, slot, count: kept.length, reasons: kept.map((r) => r.reason).filter((x): x is string => !!x) });
  }
  skipped.sort((a, b) => b.count - a.count || a.isoWeekday - b.isoWeekday);

  // Avis : recettes notées 4 au moins deux fois ; dernier avis 1 par personne.
  const loved = new Map<Uuid, { recipeId: Uuid; title: string; count: number }>();
  const latest = new Map<string, (typeof feedbackRows)[number]>();
  for (const f of feedbackRows) {
    if (Number(f.rating) === 4) {
      const cur = loved.get(f.recipe_id) ?? { recipeId: f.recipe_id, title: f.title, count: 0 };
      cur.count++;
      loved.set(f.recipe_id, cur);
    }
    const key = `${f.recipe_id}|${f.person_id ?? ''}`;
    if (!latest.has(key)) latest.set(key, f); // lignes triées du plus récent au plus ancien
  }
  const disliked = [...latest.values()]
    .filter((f) => Number(f.rating) === 1)
    .map((f) => ({ recipeId: f.recipe_id, title: f.title, personId: f.person_id, personName: f.person_name }));

  // Manques signalés plusieurs fois.
  const missingCounts = new Map<string, { label: string; days: Set<string> }>();
  for (const e of missingRows) {
    const day = String(e.created_at).slice(0, 10);
    for (const label of missingLabelsOf(e.payload)) {
      const key = normalizeTextFr(label);
      if (!key) continue;
      const cur = missingCounts.get(key) ?? { label, days: new Set<string>() };
      cur.days.add(day);
      missingCounts.set(key, cur);
    }
  }
  const missing = [...missingCounts.values()]
    .filter((m) => m.days.size >= 2)
    .map((m) => ({ label: m.label, count: m.days.size }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'fr'));

  // Absences courtes récurrentes (même jour de semaine, au moins deux semaines différentes).
  const mealSlots = household.meal_slots?.length ? household.meal_slots : (['lunch', 'dinner'] as MealSlot[]);
  const absenceWeeks = new Map<string, { personId: Uuid; name: string; wd: number; slot: MealSlot; weeks: Set<IsoDate> }>();
  for (const a of absenceRows) {
    for (let d = a.start_date; d <= a.end_date; d = addDays(d, 1)) {
      for (const slot of (a.slots ?? []).filter((s) => mealSlots.includes(s))) {
        const wd = isoWeekday(d);
        const key = `${a.person_id}|${wd}|${slot}`;
        const cur = absenceWeeks.get(key) ?? { personId: a.person_id, name: a.name, wd, slot, weeks: new Set<IsoDate>() };
        cur.weeks.add(mondayOf(d));
        absenceWeeks.set(key, cur);
      }
    }
  }
  const absences: MemorySignals['absences'] = [];
  const byPersonDay = new Map<string, { personId: Uuid; name: string; wd: number; slots: { slot: MealSlot; weeks: number }[] }>();
  for (const v of absenceWeeks.values()) {
    if (v.weeks.size < 2) continue;
    const key = `${v.personId}|${v.wd}`;
    const cur = byPersonDay.get(key) ?? { personId: v.personId, name: v.name, wd: v.wd, slots: [] };
    cur.slots.push({ slot: v.slot, weeks: v.weeks.size });
    byPersonDay.set(key, cur);
  }
  for (const v of byPersonDay.values()) {
    if (v.slots.length >= mealSlots.length) {
      absences.push({ personId: v.personId, name: v.name, isoWeekday: v.wd, slot: null, weeks: Math.min(...v.slots.map((s) => s.weeks)) });
    } else {
      for (const s of v.slots) absences.push({ personId: v.personId, name: v.name, isoWeekday: v.wd, slot: s.slot, weeks: s.weeks });
    }
  }
  absences.sort((a, b) => b.weeks - a.weeks || a.isoWeekday - b.isoWeekday);

  return {
    skipped,
    loved: [...loved.values()].filter((l) => l.count >= 2).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'fr')),
    disliked,
    oftenCooked: cookedRows.map((r) => ({ recipeId: r.recipe_id, title: r.title, count: r.count })),
    missing,
    absences,
  };
}

// -----------------------------------------------------------------------------
// Règles simples (repli sans Gemini)
// -----------------------------------------------------------------------------

interface Candidate extends MemoryFactSuggestion {
  /** Mots qui, s'ils figurent tous dans un fait existant, rendent la proposition redondante. */
  coveredBy: string[];
}

const TIME_RE = /\b(temps|tard|fatigu\w*|creve\w*|epuise\w*|rentre\w*|boulot|travail|reunion|press\w*|courir|vite|retard|sport|activite\w*|entrainement)\b/;
const OUT_RE = /\b(restaurant|resto|dehors|exterieur|invite\w*|chez|livr\w*|command\w*|traiteur|fast|kebab|mcdo|sortie|sorti\w*|apero|fete|anniversaire)\b/;

function skipKind(reasons: string[]): 'time' | 'out' | 'other' {
  if (!reasons.length) return 'time';
  let time = 0;
  let out = 0;
  let other = 0;
  for (const r of reasons) {
    const n = normalizeTextFr(r);
    if (TIME_RE.test(n)) time++;
    else if (OUT_RE.test(n)) out++;
    else other++;
  }
  if (time >= out && time >= other) return 'time';
  return out >= other ? 'out' : 'other';
}

function dayPhrase(isoDay: number, slot: MealSlot | null): string {
  return `le ${weekdayNameFr(isoDay)}${slot ? ` ${SLOT_WORDS_FR[slot]}` : ''}`;
}

function tokensOf(s: string): string[] {
  return normalizeTextFr(s)
    .split(' ')
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

const STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'au', 'aux', 'et', 'ou', 'en', 'on', 'est', 'sont', 'ce', 'cet', 'cette',
  'pour', 'par', 'sur', 'avec', 'que', 'qui', 'il', 'elle', 'ils', 'elles', 'nous', 'vous', 'se', 'sa', 'son', 'ses', 'leur',
  'leurs', 'tres', 'plutot', 'souvent', 'recette', 'beaucoup', 'toujours', 'bien', 'trop', 'peu', 'ca', 'cela', 'y', 'dans',
]);

/** Propositions déduites des indices par des règles simples, par ordre de priorité. */
export function ruleSuggestions(s: MemorySignals): Candidate[] {
  const out: Candidate[] = [];

  for (const d of s.disliked) {
    const first = d.personName ? firstNameOf(d.personName) : null;
    out.push({
      text: first ? `${first} n'aime pas la recette ${quoteFr(d.title)}` : `La recette ${quoteFr(d.title)} n'a pas plu`,
      personId: d.personId,
      category: 'preference',
      source: 'system',
      reason: `Avis ${quoteFr('pas aimé')}${first ? ` ${deFr(first)}` : ''} sur ${d.title}`,
      coveredBy: [...(first ? tokensOf(first) : []), ...tokensOf(d.title)],
    });
  }

  for (const sk of s.skipped) {
    const when = dayPhrase(sk.isoWeekday, sk.slot);
    const sentenceStart = when.charAt(0).toUpperCase() + when.slice(1);
    const kind = skipKind(sk.reasons);
    const text =
      kind === 'time'
        ? `${sentenceStart}, souvent pas le temps de cuisiner`
        : kind === 'out'
          ? `${sentenceStart}, on mange souvent à l'extérieur`
          : `${sentenceStart}, le repas prévu est souvent annulé ou reporté`;
    const topReason = sk.reasons[0] ? ` (${quoteFr(truncateFr(sk.reasons[0], 40))})` : '';
    out.push({
      text,
      personId: null,
      category: kind === 'out' ? 'habit' : 'constraint',
      source: 'system',
      reason: `${sk.count} repas du ${weekdayNameFr(sk.isoWeekday)}${sk.slot ? ` ${SLOT_WORDS_FR[sk.slot]}` : ''} non cuisinés ces 8 dernières semaines${topReason}`,
      coveredBy: [weekdayNameFr(sk.isoWeekday), ...(sk.slot ? [normalizeTextFr(SLOT_WORDS_FR[sk.slot])] : [])],
    });
  }

  for (const a of s.absences) {
    const first = firstNameOf(a.name);
    out.push({
      text: `${first} n'est souvent pas là ${dayPhrase(a.isoWeekday, a.slot)}`,
      personId: a.personId,
      category: 'habit',
      source: 'system',
      reason: `Absence ${deFr(first)} ${dayPhrase(a.isoWeekday, a.slot)} sur ${a.weeks} semaines différentes`,
      coveredBy: [...tokensOf(first), weekdayNameFr(a.isoWeekday)],
    });
  }

  for (const l of s.loved) {
    out.push({
      text: `La recette ${quoteFr(l.title)} plaît beaucoup`,
      personId: null,
      category: 'preference',
      source: 'system',
      reason: `${l.count} avis ${quoteFr('adoré')} sur ${l.title}`,
      coveredBy: tokensOf(l.title),
    });
  }

  for (const m of s.missing) {
    out.push({
      text: `On manque souvent ${deFr(m.label)}${COLON} en garder d'avance`,
      personId: null,
      category: 'habit',
      source: 'system',
      reason: `Manque signalé ${m.count} fois ces 3 derniers mois`,
      coveredBy: tokensOf(m.label),
    });
  }

  const lovedIds = new Set(s.loved.map((l) => l.recipeId));
  for (const c of s.oftenCooked) {
    if (lovedIds.has(c.recipeId)) continue;
    out.push({
      text: `On refait souvent la recette ${quoteFr(c.title)}`,
      personId: null,
      category: 'habit',
      source: 'system',
      reason: `Cuisinée ${c.count} fois ces 8 dernières semaines`,
      coveredBy: tokensOf(c.title),
    });
  }
  return out;
}

// -----------------------------------------------------------------------------
// Redondance
// -----------------------------------------------------------------------------

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a);
  const sb = new Set(b);
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export interface KnownTexts {
  facts: string[];
  dismissed: string[];
}

/** Proposition déjà connue (fait existant, proposition refusée, ou autre proposition retenue) ? */
export function isRedundant(c: { text: string; coveredBy?: string[] }, known: KnownTexts, accepted: string[] = []): boolean {
  const norm = normalizeTextFr(c.text);
  const tokens = tokensOf(c.text);
  for (const f of [...known.facts, ...accepted]) {
    if (normalizeTextFr(f) === norm) return true;
    const ft = tokensOf(f);
    if (jaccard(tokens, ft) >= 0.6) return true;
    if (c.coveredBy && c.coveredBy.length) {
      const set = new Set(ft);
      if (c.coveredBy.every((t) => set.has(t))) return true;
    }
  }
  for (const d of known.dismissed) {
    if (normalizeTextFr(d) === norm || jaccard(tokens, tokensOf(d)) >= 0.8) return true;
  }
  return false;
}

function pickNonRedundant<T extends { text: string; coveredBy?: string[] }>(candidates: T[], known: KnownTexts, max = MAX_SUGGESTIONS): T[] {
  const kept: T[] = [];
  for (const c of candidates) {
    if (kept.length >= max) break;
    if (isRedundant(c, known, kept.map((k) => k.text))) continue;
    kept.push(c);
  }
  return kept;
}

// -----------------------------------------------------------------------------
// Gemini
// -----------------------------------------------------------------------------

export const memorySuggestJsonSchema: JsonSchema = {
  type: 'object',
  properties: {
    facts: {
      type: 'array',
      maxItems: MAX_SUGGESTIONS,
      description: 'Nouveaux faits proposés (liste vide si rien de nouveau)',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'Fait court et autonome, en français, au présent (3 à 300 caractères)' },
          personId: { type: ['string', 'null'], description: "id exact d'une personne du foyer si le fait la concerne, sinon null" },
          category: { type: 'string', enum: [...MEMORY_CATEGORIES] },
          reason: { type: 'string', description: 'Indices observés qui justifient ce fait (une phrase)' },
        },
        required: ['text', 'personId', 'category', 'reason'],
      },
    },
  },
  required: ['facts'],
};

const GeminiOutputSchema = z.object({
  facts: z
    .array(
      z
        .object({
          text: z.string(),
          personId: z.string().nullable().optional(),
          category: z.string().optional(),
          reason: z.string().optional(),
        })
        .passthrough(),
    )
    .max(30),
});

const SYSTEM_PROMPT = `Tu es la mémoire de Kourses, l'application qui planifie les repas d'une famille française.
À partir du journal d'activité récent, des indices calculés et des faits déjà connus, propose au plus ${MAX_SUGGESTIONS} NOUVEAUX faits utiles pour planifier les repas : préférences et rejets, habitudes (jours, rituels), contraintes de temps ou de budget, santé, équipement de cuisine.
Règles :
- Chaque fait est une phrase courte, factuelle, en français, au présent, compréhensible seule (exemples : « Le mardi soir, souvent pas le temps de cuisiner », « Léa n'aime pas les champignons », « Le vendredi, c'est pizza maison »).
- Ne propose jamais un fait qui répète, reformule ou contredit un fait déjà enregistré ou une proposition refusée.
- Ne déduis un fait que s'il est appuyé par au moins deux indices concordants ou par un avis explicite. N'invente rien.
- personId : l'id exact d'une personne de la liste si le fait la concerne, sinon null. Utilise uniquement les prénoms.
- reason : les indices observés, en une phrase.
- Si rien de nouveau n'est justifié, renvoie une liste vide.`;

function signalsToPrompt(s: MemorySignals): string[] {
  const lines: string[] = [];
  for (const x of s.skipped) {
    lines.push(
      `- ${x.count} repas non cuisinés ${dayPhrase(x.isoWeekday, x.slot)} (8 dernières semaines)${x.reasons.length ? ` ; raisons : ${x.reasons.slice(0, 4).join(' / ')}` : ''}`,
    );
  }
  for (const x of s.loved) lines.push(`- ${x.title} : ${x.count} avis « adoré, à refaire »`);
  for (const x of s.disliked) lines.push(`- ${x.title} : dernier avis « pas aimé »${x.personName ? ` (${firstNameOf(x.personName)})` : ''}`);
  for (const x of s.oftenCooked) lines.push(`- ${x.title} : cuisinée ${x.count} fois en 8 semaines`);
  for (const x of s.missing) lines.push(`- Manque signalé ${x.count} fois : ${x.label}`);
  for (const x of s.absences) lines.push(`- ${firstNameOf(x.name)} absent·e ${dayPhrase(x.isoWeekday, x.slot)} (${x.weeks} semaines différentes)`);
  return lines;
}

async function geminiSuggestions(
  gemini: GeminiClient,
  db: Queryable,
  householdId: Uuid,
  input: { signals: MemorySignals; facts: { text: string; personId: Uuid | null; active: boolean }[]; dismissed: string[] },
): Promise<MemoryFactSuggestion[]> {
  const ctx = await buildHouseholdContext(db, householdId);
  const personIds = new Set(ctx.persons.map((p) => p.personId));
  const firstNames = new Map(ctx.persons.map((p) => [p.personId, p.firstName]));
  const rows = await fetchEventRows(db, householdId, { limit: HISTORY_EVENTS_FOR_PROMPT });
  const events = await toEventDtos(db, householdId, rows, { firstNamesOnly: true });

  const parts: string[] = [contextToPrompt({ ...ctx, facts: [] })];
  parts.push('');
  parts.push('Faits déjà enregistrés (ne pas reproposer) :');
  if (input.facts.length) {
    for (const f of input.facts) {
      const who = f.personId ? firstNames.get(f.personId) : null;
      parts.push(`- ${who ? `${who} : ` : ''}${f.text}${f.active ? '' : ' (désactivé)'}`);
    }
  } else parts.push('- (aucun)');
  if (input.dismissed.length) {
    parts.push('');
    parts.push('Propositions refusées par le foyer (ne pas reproposer) :');
    for (const d of input.dismissed.slice(0, 40)) parts.push(`- ${d}`);
  }
  const signalLines = signalsToPrompt(input.signals);
  parts.push('');
  parts.push('Indices calculés :');
  parts.push(...(signalLines.length ? signalLines : ['- (aucun indice marquant)']));
  parts.push('');
  parts.push(`Journal d'activité récent (${events.length} événements, du plus récent au plus ancien) :`);
  if (events.length) {
    for (const e of events) parts.push(`- ${e.createdAt.slice(0, 10)} : ${e.summary}`);
  } else parts.push('- (vide)');

  const out = await gemini.generateJson({
    label: 'memory.suggest',
    system: SYSTEM_PROMPT,
    parts: parts.join('\n'),
    schema: memorySuggestJsonSchema,
    validate: (v) => GeminiOutputSchema.parse(v),
    temperature: 0.3,
  });

  const result: MemoryFactSuggestion[] = [];
  for (const f of out.facts) {
    const text = cleanTextFr(f.text).replace(/^[-•*]\s*/, '');
    if (text.length < FACT_TEXT_MIN || text.length > FACT_TEXT_MAX) continue;
    const personId = f.personId && personIds.has(f.personId) ? f.personId : null;
    const category: MemoryCategory = (MEMORY_CATEGORIES as readonly string[]).includes(f.category ?? '') ? (f.category as MemoryCategory) : guessCategory(text);
    const reason = f.reason ? truncateFr(cleanTextFr(f.reason), 200) : "Déduit de l'activité récente du foyer";
    result.push({ text, personId, category, source: 'gemini', reason });
  }
  return result;
}

// -----------------------------------------------------------------------------
// Point d'entrée
// -----------------------------------------------------------------------------

export async function suggestFacts(
  db: Queryable,
  householdId: Uuid,
  opts: { gemini?: GeminiClient; today?: IsoDate; log?: (msg: string) => void } = {},
): Promise<MemoryFactSuggestion[]> {
  const gemini = opts.gemini ?? getGemini();
  const [signals, facts, dismissed] = await Promise.all([
    collectSignals(db, householdId, opts.today ?? todayParis()),
    listFacts(db, householdId),
    dismissedTexts(db, householdId),
  ]);
  const known: KnownTexts = { facts: facts.map((f) => f.text), dismissed: dismissed.map((d) => d.text) };

  if (gemini.configured) {
    try {
      const proposed = await geminiSuggestions(gemini, db, householdId, {
        signals,
        facts: facts.map((f) => ({ text: f.text, personId: f.personId, active: f.active })),
        dismissed: known.dismissed,
      });
      return pickNonRedundant(proposed, known);
    } catch (err) {
      if (!(err instanceof HttpError) && !(err instanceof z.ZodError)) throw err;
      opts.log?.(`memory.suggest : repli sur les règles (${err.message})`);
    }
  }
  return pickNonRedundant(ruleSuggestions(signals), known).map(({ coveredBy: _coveredBy, ...s }) => s);
}
