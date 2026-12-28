import type {
  IsoDate,
  MealKind,
  MealSlot,
  MealStatus,
  PantryItemInput,
  ProductSummary,
  RecipeCourse,
  Uuid,
  VoiceAction,
  VoiceContext,
  VoiceInterpretation,
  VoiceMealRef,
  VoiceShoppingItem,
} from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { MEAL_SLOT_ORDER, UNIT_CODES } from '../../domain/reference';
import { addDays, daysBetween, isIsoDate, mondayOf, todayParis } from '../../lib/dates';
import { HttpError, conflict, geminiUnavailable } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { mediaUrl } from '../../lib/media';
import { audioPart, getGemini, type GeminiClient, type GeminiPart } from '../../services/gemini';
import { buildHouseholdContext, contextToPrompt } from '../../services/gemini/context';
import { findProductCandidates, getProductSummaries, searchProducts } from '../catalog/service';
import { listPersons } from '../persons/service';
import { RECIPE_DRAFT_GUIDE, parseRecipeDraft } from '../recipes/draft';
import { interpretFallback, normalizeFr, type FallbackEnv, type FallbackMeal, type FallbackPerson } from './fallback';
import { LIMITS, MEMORY_CATEGORIES, PANTRY_LOCATIONS, SLOTS, SWAP_MODES, VoiceActionSchema, voiceInterpretationJsonSchema } from './schema';

/**
 * Assistant vocal : interprétation d'une commande (texte ou audio) en actions
 * structurées, à confirmer par l'utilisateur ; le front exécute ensuite les actions
 * via les endpoints REST des modules concernés puis appelle /voice/confirm.
 *
 * EXPORTS : interpretVoice(), confirmVoice(), buildVoicePrompt(), normalizeGeminiOutput().
 */

/** Score minimal (0–1) pour rattacher un article dicté à un produit du catalogue. */
export const MIN_PRODUCT_SCORE = 0.32;
/** Score minimal quand la recherche du catalogue confirme le même produit en tête. */
export const MIN_AGREED_SCORE = 0.1;
/** Plus strict pour le placard (le lien sert aux recettes et aux courses). */
export const MIN_PANTRY_PRODUCT_SCORE = 0.45;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isoOrNull(v: unknown): IsoDate | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, 10);
  return isIsoDate(s) ? s : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Identifiant UUID valide, sinon null (Gemini peut renvoyer un prénom à la place d'un id). */
function uuidOrNull(v: unknown): Uuid | null {
  return typeof v === 'string' && UUID_RE.test(v.trim()) ? v.trim().toLowerCase() : null;
}

function slotOrNull(v: unknown): MealSlot | null {
  return typeof v === 'string' && (SLOTS as readonly string[]).includes(v) ? (v as MealSlot) : null;
}

function strings(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => str(x, maxLen)).filter((x): x is string => !!x).slice(0, maxItems);
}

/** Heure courante à Paris (0–23). */
export function parisHour(now: Date = new Date()): number {
  const h = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(now);
  return Number(h.replace(/\D/g, '')) % 24;
}

/** Date du client si plausible (± 1 jour du serveur), sinon celle du serveur (Europe/Paris). */
export function resolveToday(clientToday: string | undefined, now: Date = new Date()): IsoDate {
  const server = todayParis(now);
  if (clientToday && isIsoDate(clientToday) && Math.abs(daysBetween(server, clientToday)) <= 1) return clientToday;
  return server;
}

// =============================================================================
// Données du foyer utiles à l'interprétation
// =============================================================================

interface MealRow {
  id: Uuid;
  date: IsoDate;
  slot: MealSlot;
  kind: MealKind;
  status: MealStatus;
  title_override: string | null;
  recipe_id: Uuid | null;
  recipe_title: string | null;
  emoji: string | null;
  image_path: string | null;
  course: RecipeCourse | null;
}

const KIND_TITLES: Record<MealKind, string> = { recipe: 'Repas', leftovers: 'Restes', out: 'Repas dehors', free: 'Repas libre' };

function mealTitle(r: MealRow): string {
  return r.title_override?.trim() || r.recipe_title || KIND_TITLES[r.kind] || 'Repas';
}

function mapMealRef(r: MealRow): VoiceMealRef {
  return {
    id: r.id,
    date: r.date,
    slot: r.slot,
    title: mealTitle(r),
    emoji: r.emoji,
    imageUrl: mediaUrl(r.image_path),
    course: r.course,
    recipeId: r.recipe_id,
    kind: r.kind,
    status: r.status,
  };
}

const MEAL_SELECT = `SELECT m.id, m.date, m.slot, m.kind, m.status, m.title_override, m.recipe_id,
         r.title AS recipe_title, r.emoji, r.image_path, r.course
    FROM meals m
    LEFT JOIN recipes r ON r.id = m.recipe_id AND r.household_id = m.household_id`;

async function mealsBetween(db: Queryable, householdId: Uuid, from: IsoDate, to: IsoDate): Promise<VoiceMealRef[]> {
  const rows = await db.many<MealRow>(`${MEAL_SELECT} WHERE m.household_id = $1 AND m.date BETWEEN $2 AND $3 ORDER BY m.date, m.slot`, [householdId, from, to]);
  return rows.map(mapMealRef).sort((a, b) => a.date.localeCompare(b.date) || MEAL_SLOT_ORDER[a.slot] - MEAL_SLOT_ORDER[b.slot]);
}

async function mealById(db: Queryable, householdId: Uuid, id: Uuid): Promise<VoiceMealRef | null> {
  const row = await db.maybeOne<MealRow>(`${MEAL_SELECT} WHERE m.household_id = $1 AND m.id = $2`, [householdId, id]);
  return row ? mapMealRef(row) : null;
}

async function mealAt(db: Queryable, householdId: Uuid, date: IsoDate, slot: MealSlot): Promise<VoiceMealRef | null> {
  const row = await db.maybeOne<MealRow>(`${MEAL_SELECT} WHERE m.household_id = $1 AND m.date = $2 AND m.slot = $3 LIMIT 1`, [householdId, date, slot]);
  return row ? mapMealRef(row) : null;
}

export interface VoiceEnv {
  today: IsoDate;
  hour: number;
  context: VoiceContext;
  persons: FallbackPerson[];
  mealSlots: MealSlot[];
  /** Repas de la semaine passée, courante, suivante (et de la semaine affichée). */
  meals: VoiceMealRef[];
}

async function loadEnv(db: Queryable, householdId: Uuid, context: VoiceContext, now: Date): Promise<VoiceEnv> {
  const today = resolveToday(context.today, now);
  const monday = mondayOf(today);
  let from = addDays(monday, -7);
  let to = addDays(monday, 13);
  if (context.weekStart) {
    const ws = mondayOf(context.weekStart);
    if (ws < from) from = ws;
    if (addDays(ws, 6) > to) to = addDays(ws, 6);
  }
  const [persons, household, meals] = await Promise.all([
    listPersons(db, householdId, { activeOnly: true }),
    db.one<{ meal_slots: MealSlot[] }>('SELECT meal_slots FROM households WHERE id = $1', [householdId]),
    mealsBetween(db, householdId, from, to),
  ]);
  return {
    today,
    hour: parisHour(now),
    context,
    persons: persons.map((p) => ({ id: p.id, name: p.name, isChild: p.age != null && p.age < 18 })),
    mealSlots: [...(household.meal_slots ?? ['lunch', 'dinner'])].sort((a, b) => MEAL_SLOT_ORDER[a] - MEAL_SLOT_ORDER[b]),
    meals,
  };
}

// =============================================================================
// Prompt Gemini
// =============================================================================

const PAGE_LABELS: Record<string, string> = {
  home: 'accueil',
  week: 'planning de la semaine',
  shopping: 'liste de courses',
  pantry: 'placard et DLC',
  recipes: 'liste des recettes',
  recipe: 'fiche recette',
  memory: 'mémoire du foyer',
  history: 'historique',
  household: 'foyer (personnes)',
  catalog: 'catalogue des produits',
  settings: 'réglages',
};

const SLOT_FR: Record<MealSlot, string> = { breakfast: 'petit-déjeuner', lunch: 'midi', dinner: 'soir' };
const STATUS_FR: Record<MealStatus, string> = { planned: 'prévu', cooked: 'cuisiné', skipped: 'non cuisiné' };

function longDate(iso: IsoDate): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const VOICE_SYSTEM = `Tu es l'assistant vocal de Kourses, une application familiale française qui planifie les repas de la semaine, la liste de courses (prix Leclerc), le budget, le placard (dates limites) et la mémoire du foyer.
On te transmet une commande d'un membre du foyer (enregistrement audio ou texte tapé), souvent orale, approximative ou hésitante. Tu la traduis en ACTIONS structurées que l'application affichera pour confirmation avant de les exécuter : tu n'exécutes rien toi-même.

Règles générales :
- transcript : transcription fidèle et complète de ce qui a été dit, en français correctement orthographié ; pour un texte tapé, recopie-le tel quel. N'invente rien.
- reply : une phrase courte et chaleureuse qui résume ce que tu as compris (« J'ajoute le lait et les œufs à la liste et je note que Léa n'est pas là jeudi soir. »), ou la réponse à la question posée.
- actions : une action par intention ; une même phrase peut en contenir plusieurs (« il manque du beurre et Léa n'est pas là jeudi » = deux actions). Regroupe dans une seule action les articles d'une même intention.
- Dates : toujours ABSOLUES au format AAAA-MM-JJ, calculées avec la date du jour et le calendrier fourni (« demain », « jeudi », « le 5 », « ce week-end », « du 12 au 16 »). Un jour de semaine seul désigne le prochain (aujourd'hui compris) pour une action à venir, et le plus récent (aujourd'hui compris) pour un fait passé (« lundi on a mangé… »). « Le 5 » = le prochain 5 du mois. « Ce week-end » = samedi et dimanche de la semaine en cours.
- Créneaux : breakfast (matin, petit-déjeuner), lunch (midi, déjeuner, cantine), dinner (soir, dîner). « Ce soir » = aujourd'hui, dinner.
- Personnes : n'utilise que les identifiants de la liste du foyer (personIds, personId) et renseigne aussi les prénoms (personNames, personName). « On », « nous », « toute la famille » = toutes les personnes ; « les enfants » = les personnes de moins de 18 ans. Si une personne citée n'est pas dans le foyer, n'invente pas d'identifiant et signale-le dans reply.
- Repas : quand l'utilisateur parle d'un repas (« les lasagnes de ce soir », « le repas de mercredi »), renseigne date, slot ET mealId en le prenant dans la liste des repas planifiés ; si aucun repas ne correspond, mealId = null.
- Question (« qu'est-ce qu'on mange ce soir ? », « qu'est-ce qui périme bientôt ? », « combien coûte la liste ? ») : une action answer avec une réponse utile et précise tirée du contexte, et la même réponse dans reply.
- Rien de compréhensible ou d'utile : aucune action, et reply demande poliment de reformuler avec un exemple.
- Ne propose jamais une action que l'utilisateur n'a pas demandée. Les champs inutiles pour un type d'action sont null ou absents.

Types d'actions (champ type) :
- add_shopping_items : items[] { label, quantityText, packages } — « ajoute », « il faut acheter », « pense à prendre ». label = nom simple du produit, sans article ni quantité (« lait », « papier toilette ») ; quantityText = quantité dite (« 2 litres », « 6 »), sinon null ; packages = nombre de paquets à acheter (1 par défaut).
- report_missing : items[] { label }, mealId (repas en cours de préparation, sinon null) — « il n'y a plus de », « il manque », « on n'a plus de ».
- set_absence : personIds, personNames, startDate, endDate (= startDate pour un seul jour), slots (créneaux concernés ; les trois pour une journée entière), note (« cantine », « chez mamie ») — « on n'est pas là jeudi soir », « Paul mange à la cantine mardi midi », « pas à la maison du 12 au 16 ».
- add_recipe : draft = fiche recette complète — quand l'utilisateur décrit une recette (« voilà comment on fait le chili… »).
- add_memory_fact : text (fait durable, phrase autonome à la 3e personne : « Paul n'aime pas les champignons », « Le vendredi, c'est pizza maison »), personId et personName si le fait concerne une personne, category (preference, habit, constraint, health, kitchen, other) — « retiens que », « n'oublie pas que », ou une préférence durable exprimée.
- add_pantry_items : items[] { label, quantity, unit, location (frigo, congelateur, placard), expiryDate, expiryKind (dlc « à consommer jusqu'au », ddm « de préférence avant ») } — « les yaourts périment le 5, le poulet à consommer avant mardi ».
- skip_meal : date, slot, mealId, reason (raison donnée, sinon null), skipAction (postpone si le repas est décalé à un autre moment, cancel s'il est abandonné), targetDate et targetSlot (pour postpone ; même créneau que l'original si non précisé) — « ce soir on n'a pas fait les lasagnes, on les décale à demain ».
- mark_cooked : date, slot, mealId — « ce soir on a mangé les lasagnes », « c'est fait pour le gratin ».
- swap_meal : date, slot, mealId, mode (other, cheaper = moins cher, faster = plus rapide, healthier = plus sain, use_expiring = utiliser ce qui périme), instructions — « trouve un plat plus rapide pour mercredi ».
- set_budget : weeklyBudgetEuros (budget courses par semaine, en euros) — « mets le budget à 120 euros ».
- generate_week : weekStart (lundi de la semaine visée), instructions (« plus de légumes », « raclette samedi ») — « prépare les menus de la semaine prochaine ».
- feedback : date, slot, mealId, rating (1 pas aimé, 2 moyen, 3 bien aimé, 4 adoré ou à refaire souvent), comment — « les enfants ont adoré le gratin », « c'était trop salé ».
- answer : text — réponse à une question.

${RECIPE_DRAFT_GUIDE}`;

/** Contexte texte de la commande (foyer, calendrier, repas, page, placard, liste, recettes). */
export async function buildVoicePrompt(db: Queryable, householdId: Uuid, env: VoiceEnv): Promise<string> {
  const ctx = await buildHouseholdContext(db, householdId);
  const lines: string[] = [contextToPrompt({ ...ctx, today: env.today })];
  const children = env.persons.filter((p) => p.isChild).map((p) => p.name.split(/\s+/)[0]);
  if (children.length) lines.push(`Enfants (moins de 18 ans) : ${children.join(', ')}.`);
  lines.push(`Il est environ ${env.hour} h (heure de Paris).`);
  lines.push(`Créneaux de repas planifiés par le foyer : ${env.mealSlots.map((s) => `${s} (${SLOT_FR[s]})`).join(', ')}.`);

  lines.push('Calendrier :');
  for (let i = -1; i <= 13; i++) {
    const d = addDays(env.today, i);
    const tag = i === -1 ? ' (hier)' : i === 0 ? " (aujourd'hui)" : i === 1 ? ' (demain)' : '';
    lines.push(`- ${longDate(d)} = ${d}${tag}`);
  }
  const monday = mondayOf(env.today);
  lines.push(`Semaine en cours : du lundi ${monday} au dimanche ${addDays(monday, 6)} ; semaine prochaine : lundi ${addDays(monday, 7)}.`);

  const page = env.context.page ? (PAGE_LABELS[env.context.page] ?? env.context.page) : null;
  if (page) lines.push(`Page affichée dans l'application : ${page}.`);
  if (env.context.weekStart) lines.push(`Semaine affichée : celle du lundi ${mondayOf(env.context.weekStart)}.`);
  if (env.context.recipeId) {
    const r = await db.maybeOne<{ title: string }>('SELECT title FROM recipes WHERE id = $1 AND household_id = $2', [env.context.recipeId, householdId]);
    if (r) lines.push(`Recette affichée : « ${r.title} ».`);
  }
  if (env.context.mealId) {
    const m = env.meals.find((x) => x.id === env.context.mealId) ?? (await mealById(db, householdId, env.context.mealId));
    if (m) lines.push(`Repas en cours (mealId ${m.id}) : ${m.title}, ${m.date} ${SLOT_FR[m.slot]}.`);
  }

  const shown = env.meals.filter((m) => m.date >= addDays(monday, -1) || m.date >= addDays(env.today, -2));
  if (shown.length) {
    lines.push('Repas planifiés (mealId | date | créneau | plat | statut) :');
    for (const m of shown.slice(0, 60)) lines.push(`- ${m.id} | ${m.date} | ${m.slot} (${SLOT_FR[m.slot]}) | ${m.title} | ${STATUS_FR[m.status]}`);
  } else {
    lines.push('Aucun repas planifié pour le moment.');
  }

  const [pantry, shopping, recipes] = await Promise.all([
    db.many<{ label: string; expiry_date: IsoDate | null; location: string }>(
      `SELECT label, expiry_date, location FROM pantry_items
        WHERE household_id = $1 AND status = 'available'
        ORDER BY expiry_date NULLS LAST, created_at DESC LIMIT 25`,
      [householdId],
    ),
    db.many<{ label: string; quantity_text: string | null; packages: number }>(
      `SELECT i.label, i.quantity_text, i.packages FROM shopping_items i
         JOIN shopping_lists l ON l.id = i.list_id AND l.household_id = i.household_id
        WHERE i.household_id = $1 AND l.status = 'active' AND NOT i.checked
        ORDER BY i.created_at DESC LIMIT 40`,
      [householdId],
    ),
    db.many<{ title: string }>('SELECT title FROM recipes WHERE household_id = $1 AND NOT archived ORDER BY updated_at DESC LIMIT 80', [householdId]),
  ]);
  if (pantry.length) {
    lines.push('Au placard (par date limite) : ' + pantry.map((p) => `${p.label}${p.expiry_date ? ` (date limite ${p.expiry_date})` : ''} [${p.location}]`).join(' ; ') + '.');
  }
  if (shopping.length) {
    lines.push('Liste de courses en cours (non cochés) : ' + shopping.map((s) => `${s.label}${s.quantity_text ? ` (${s.quantity_text})` : s.packages > 1 ? ` (×${s.packages})` : ''}`).join(', ') + '.');
  }
  if (recipes.length) lines.push('Recettes connues du foyer : ' + recipes.map((r) => r.title).join(' ; ') + '.');
  return lines.join('\n');
}

// =============================================================================
// Normalisation de la sortie Gemini
// =============================================================================

export interface NormalizedOutput {
  transcript: string;
  reply: string;
  actions: VoiceAction[];
  dropped: number;
}

function guessLocation(label: string): PantryItemInput['location'] {
  const n = normalizeFr(label);
  if (/\b(?:congel|surgel|glace)/.test(n)) return 'congelateur';
  if (/\b(?:pates|riz|farine|sucre|conserve|biscuit|cereale|chocolat|cafe|the|huile|epice|lentille|semoule|confiture|miel)/.test(n)) return 'placard';
  return 'frigo';
}

/** Construit une action typée à partir d'une action « à plat » de Gemini (null si inexploitable). */
function toAction(raw: unknown, env: VoiceEnv): unknown {
  if (!isObj(raw)) return null;
  const type = raw.type;
  const meal = typeof raw.mealId === 'string' ? env.meals.find((m) => m.id === raw.mealId) : undefined;
  const date = isoOrNull(raw.date) ?? meal?.date ?? null;
  const slot = slotOrNull(raw.slot) ?? meal?.slot ?? null;
  const mealId = uuidOrNull(raw.mealId);
  const items = Array.isArray(raw.items) ? raw.items.filter(isObj) : [];
  switch (type) {
    case 'add_shopping_items':
    case 'report_missing': {
      const list: VoiceShoppingItem[] = items
        .map((it) => {
          const label = str(it.label, LIMITS.labelMax);
          if (!label) return null;
          const out: VoiceShoppingItem = { label: label.charAt(0).toLocaleUpperCase('fr-FR') + label.slice(1) };
          const qt = str(it.quantityText, LIMITS.quantityTextMax);
          if (qt) out.quantityText = qt;
          const pk = num(it.packages);
          if (pk != null && type === 'add_shopping_items') out.packages = Math.min(LIMITS.packagesMax, Math.max(1, Math.round(pk)));
          return out;
        })
        .filter((x): x is VoiceShoppingItem => !!x)
        .slice(0, LIMITS.itemsMax);
      return type === 'add_shopping_items' ? { type, items: list } : { type, items: list.map(({ label }) => ({ label })), mealId: mealId ?? env.context.mealId ?? null };
    }
    case 'add_pantry_items': {
      const list: PantryItemInput[] = items
        .map((it) => {
          const label = str(it.label, LIMITS.labelMax);
          if (!label) return null;
          const quantity = num(it.quantity);
          const unit = typeof it.unit === 'string' && (UNIT_CODES as string[]).includes(it.unit) ? (it.unit as PantryItemInput['unit']) : null;
          const location = typeof it.location === 'string' && (PANTRY_LOCATIONS as readonly string[]).includes(it.location) ? (it.location as PantryItemInput['location']) : guessLocation(label);
          const expiryDate = isoOrNull(it.expiryDate);
          const out: PantryItemInput = {
            label: label.charAt(0).toLocaleUpperCase('fr-FR') + label.slice(1),
            location,
            expiryDate,
            expiryKind: expiryDate ? (it.expiryKind === 'ddm' ? 'ddm' : 'dlc') : null,
            addedVia: 'voice',
          };
          if (quantity != null && quantity > 0 && quantity <= 100_000) {
            out.quantity = Math.round(quantity * 1000) / 1000;
            out.unit = unit ?? 'piece';
          }
          return out;
        })
        .filter((x): x is PantryItemInput => !!x)
        .slice(0, LIMITS.itemsMax);
      return { type, items: list };
    }
    case 'set_absence': {
      let start = isoOrNull(raw.startDate) ?? date;
      let end = isoOrNull(raw.endDate) ?? start;
      if (start && end && end < start) [start, end] = [end, start];
      const slots = strings(raw.slots, 3, 20).filter((s): s is MealSlot => (SLOTS as readonly string[]).includes(s));
      return {
        type,
        personIds: strings(raw.personIds, 30, 40).map(uuidOrNull).filter((x): x is Uuid => !!x),
        personNames: strings(raw.personNames, 30, 60),
        startDate: start,
        endDate: end,
        slots: slots.length ? [...new Set(slots)].sort((a, b) => MEAL_SLOT_ORDER[a] - MEAL_SLOT_ORDER[b]) : ['breakfast', 'lunch', 'dinner'],
        note: str(raw.note, LIMITS.noteMax),
      };
    }
    case 'add_recipe':
      return { type, draft: parseRecipeDraft(raw.draft, { origin: 'family' }) };
    case 'add_memory_fact': {
      const category = typeof raw.category === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(raw.category) ? raw.category : 'other';
      const text = str(raw.text, LIMITS.factMax);
      return { type, text: text ? text.charAt(0).toLocaleUpperCase('fr-FR') + text.slice(1) : null, personId: uuidOrNull(raw.personId), personName: str(raw.personName, 60), category };
    }
    case 'skip_meal': {
      const targetDate = isoOrNull(raw.targetDate);
      const action = raw.skipAction === 'postpone' || raw.action === 'postpone' || (targetDate && raw.skipAction !== 'cancel') ? 'postpone' : 'cancel';
      return {
        type,
        date,
        slot,
        mealId,
        reason: str(raw.reason, LIMITS.noteMax),
        action,
        targetDate: action === 'postpone' ? (targetDate ?? (date ? addDays(date, 1) : null)) : null,
        targetSlot: action === 'postpone' ? (slotOrNull(raw.targetSlot) ?? slot) : null,
      };
    }
    case 'mark_cooked':
      return { type, date, slot, mealId };
    case 'swap_meal': {
      const mode = typeof raw.mode === 'string' && (SWAP_MODES as readonly string[]).includes(raw.mode) ? raw.mode : 'other';
      return { type, date, slot, mealId, mode, instructions: str(raw.instructions, LIMITS.instructionsMax) };
    }
    case 'set_budget': {
      const euros = num(raw.weeklyBudgetEuros);
      const cents = euros != null ? Math.round(euros * 100) : num(raw.weeklyBudgetCents);
      return { type, weeklyBudgetCents: cents == null ? null : Math.round(cents) };
    }
    case 'generate_week': {
      const ws = isoOrNull(raw.weekStart) ?? isoOrNull(raw.date) ?? env.context.weekStart ?? env.today;
      return { type, weekStart: mondayOf(ws), instructions: str(raw.instructions, LIMITS.instructionsMax) };
    }
    case 'feedback': {
      const r = num(raw.rating);
      return { type, date, slot, mealId, rating: r == null ? null : Math.min(4, Math.max(1, Math.round(r))), comment: str(raw.comment, LIMITS.commentMax) };
    }
    case 'answer':
      return { type, text: str(raw.text, LIMITS.answerMax) ?? str(raw.reply, LIMITS.answerMax) };
    default:
      return null;
  }
}

/**
 * Valide et normalise la sortie de Gemini : chaque action est convertie puis validée
 * (zod) ; une action invalide est écartée (journalisée) sans faire échouer la commande.
 * Lève une erreur seulement si la sortie est inexploitable (réessai de generateJson).
 */
export function normalizeGeminiOutput(value: unknown, env: VoiceEnv, typedText?: string | null): NormalizedOutput {
  if (!isObj(value)) throw new Error('objet JSON attendu (transcript, reply, actions)');
  const transcript = typedText?.trim() || str(value.transcript, LIMITS.textMax * 5) || '';
  const reply = str(value.reply, LIMITS.answerMax) ?? '';
  const rawActions = Array.isArray(value.actions) ? value.actions.slice(0, LIMITS.actionsMax) : [];
  if (!Array.isArray(value.actions) && !transcript && !reply) throw new Error('actions : tableau attendu');
  const actions: VoiceAction[] = [];
  let dropped = 0;
  for (const raw of rawActions) {
    try {
      const candidate = toAction(raw, env);
      if (candidate == null) throw new Error(`type d'action inconnu (${isObj(raw) ? String(raw.type) : typeof raw})`);
      const parsed = VoiceActionSchema.safeParse(candidate);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new Error(`${issue.path.join('.') || 'action'} : ${issue.message}`);
      }
      actions.push(parsed.data as VoiceAction);
    } catch (err) {
      dropped++;
      console.warn(`[voice] action ignorée (${isObj(raw) ? String(raw.type) : 'inconnue'}) : ${(err as Error).message}`);
    }
  }
  return { transcript, reply, actions, dropped };
}

// =============================================================================
// Résolution (personnes, repas, produits)
// =============================================================================

function matchPersons(names: string[], persons: FallbackPerson[]): { found: FallbackPerson[]; unknown: string[] } {
  const found: FallbackPerson[] = [];
  const unknown: string[] = [];
  for (const name of names) {
    const n = normalizeFr(name);
    if (!n) continue;
    if (/^(?:on|nous|tout le monde|toute la famille|la famille|tous)$/.test(n)) {
      for (const p of persons) if (!found.includes(p)) found.push(p);
      continue;
    }
    if (/^(?:les )?enfants$/.test(n)) {
      for (const p of persons) if (p.isChild && !found.includes(p)) found.push(p);
      continue;
    }
    const p =
      persons.find((x) => normalizeFr(x.name) === n) ??
      persons.find((x) => normalizeFr(x.name.split(/\s+/)[0]) === n.split(/\s+/)[0]) ??
      persons.find((x) => normalizeFr(x.name).startsWith(n) && n.length >= 3);
    if (p) {
      if (!found.includes(p)) found.push(p);
    } else unknown.push(name);
  }
  return { found, unknown };
}

interface ResolveResult {
  actions: VoiceAction[];
  notes: string[];
}

async function resolveMeal(db: Queryable, householdId: Uuid, env: VoiceEnv, a: { date: IsoDate; slot: MealSlot; mealId?: Uuid | null }): Promise<VoiceMealRef | null> {
  if (a.mealId) {
    const byId = env.meals.find((m) => m.id === a.mealId) ?? (await mealById(db, householdId, a.mealId));
    if (byId) return byId;
  }
  return env.meals.find((m) => m.date === a.date && m.slot === a.slot) ?? (await mealAt(db, householdId, a.date, a.slot));
}

async function resolveShoppingItems(db: Queryable, householdId: Uuid, items: VoiceShoppingItem[]): Promise<VoiceShoppingItem[]> {
  const givenIds = items.map((i) => i.productId).filter((x): x is number => typeof x === 'number');
  const known = givenIds.length ? await getProductSummaries(db, householdId, givenIds) : new Map<number, ProductSummary>();
  return Promise.all(
    items.map(async (item) => {
      let product: ProductSummary | null = item.productId != null ? (known.get(item.productId) ?? null) : null;
      if (!product) {
        const cands = await findProductCandidates(db, householdId, item.label, { limit: 3 });
        product = cands[0] && cands[0].score >= MIN_PRODUCT_SCORE ? cands[0].product : null;
        if (!product && cands.length) {
          // Libellés Leclerc abrégés (« PAP.TOIL ») : on retient le produit si la recherche du
          // catalogue (qui tolère les abréviations) le classe aussi en tête.
          const search = await searchProducts(db, householdId, { q: item.label, pageSize: 1, availableOnly: true });
          const top = search.items[0];
          const agreed = top ? cands.find((c) => c.product.id === top.id && c.score >= MIN_AGREED_SCORE) : undefined;
          product = agreed?.product ?? null;
        }
      }
      const out: VoiceShoppingItem = { ...item, productId: product?.id ?? null, product };
      // « 6 œufs » : une boîte de 6 ; « 2 baguettes » : 2 baguettes.
      if (out.packages == null) {
        const count = out.quantityText && /^\d{1,3}$/.test(out.quantityText.trim()) ? Number(out.quantityText.trim()) : null;
        if (count && product) {
          out.packages = product.packUnit === 'piece' && product.packQty && product.packQty > 1 ? Math.max(1, Math.ceil(count / product.packQty)) : Math.min(LIMITS.packagesMax, count);
        } else out.packages = 1;
      }
      return out;
    }),
  );
}

async function resolvePantryItems(db: Queryable, householdId: Uuid, items: PantryItemInput[]): Promise<PantryItemInput[]> {
  return Promise.all(
    items.map(async (item) => {
      if (item.productId) return item;
      const cands = await findProductCandidates(db, householdId, item.label, { food: true, limit: 2 });
      const best = cands[0] && cands[0].score >= MIN_PANTRY_PRODUCT_SCORE ? cands[0].product : null;
      return best ? { ...item, productId: best.id } : { ...item, productId: null };
    }),
  );
}

/** Complète les actions : identifiants de personnes, repas visés, produits du catalogue. */
export async function resolveActions(db: Queryable, householdId: Uuid, actions: VoiceAction[], env: VoiceEnv): Promise<ResolveResult> {
  const out: VoiceAction[] = [];
  const notes: string[] = [];
  const personById = new Map(env.persons.map((p) => [p.id, p]));
  for (const a of actions) {
    switch (a.type) {
      case 'set_absence': {
        // Identifiants invalides (texte libre) ou d'un autre foyer : ignorés.
        const byId = a.personIds.map((id) => personById.get(id)).filter((p): p is FallbackPerson => !!p);
        const byName = matchPersons(a.personNames, env.persons);
        const found = [...new Set([...byId, ...byName.found])];
        if (!found.length) {
          if (byName.unknown.length) {
            notes.push(`Je ne connais pas ${byName.unknown.map((n) => `« ${n} »`).join(', ')} dans le foyer : ajoutez la personne dans Foyer pour noter ses absences.`);
            break;
          }
          if (!env.persons.length) {
            notes.push('Ajoutez d’abord les personnes du foyer pour noter les absences.');
            break;
          }
          found.push(...env.persons);
        } else if (byName.unknown.length) {
          notes.push(`Je ne connais pas ${byName.unknown.map((n) => `« ${n} »`).join(', ')} dans le foyer : cette absence n’est pas notée.`);
        }
        const ordered = env.persons.filter((p) => found.includes(p));
        out.push({ ...a, personIds: ordered.map((p) => p.id), personNames: ordered.map((p) => p.name) });
        break;
      }
      case 'add_memory_fact': {
        let person = a.personId ? personById.get(a.personId) : undefined;
        if (!person && a.personName) person = matchPersons([a.personName], env.persons).found[0];
        out.push({ ...a, personId: person?.id ?? null, personName: person?.name ?? null });
        break;
      }
      case 'mark_cooked':
      case 'swap_meal':
      case 'feedback': {
        const meal = await resolveMeal(db, householdId, env, a);
        out.push(meal ? { ...a, date: meal.date, slot: meal.slot, mealId: meal.id, meal } : { ...a, mealId: null, meal: null });
        break;
      }
      case 'skip_meal': {
        const meal = await resolveMeal(db, householdId, env, a);
        const resolved = meal ? { ...a, date: meal.date, slot: meal.slot, mealId: meal.id, meal } : { ...a, mealId: null, meal: null };
        if (resolved.action === 'postpone') {
          let targetDate = resolved.targetDate ?? addDays(resolved.date, 1);
          const targetSlot = resolved.targetSlot ?? resolved.slot;
          if (targetDate === resolved.date && targetSlot === resolved.slot) targetDate = addDays(targetDate, 1);
          const targetMeal = env.meals.find((m) => m.date === targetDate && m.slot === targetSlot) ?? (await mealAt(db, householdId, targetDate, targetSlot));
          out.push({ ...resolved, targetDate, targetSlot, targetMeal: targetMeal && targetMeal.id !== resolved.mealId ? targetMeal : null });
        } else {
          out.push({ ...resolved, targetDate: null, targetSlot: null, targetMeal: null });
        }
        break;
      }
      case 'report_missing': {
        const meal = a.mealId ? await resolveMeal(db, householdId, env, { date: env.today, slot: 'dinner', mealId: a.mealId }) : null;
        const items = await resolveShoppingItems(db, householdId, a.items);
        out.push({ ...a, items: items.map(({ label, productId, product }) => ({ label, productId, product })), mealId: meal && meal.id === a.mealId ? meal.id : null, meal: meal && meal.id === a.mealId ? meal : null });
        break;
      }
      case 'add_shopping_items':
        out.push({ ...a, items: await resolveShoppingItems(db, householdId, a.items) });
        break;
      case 'add_pantry_items':
        out.push({ ...a, items: await resolvePantryItems(db, householdId, a.items) });
        break;
      default:
        out.push(a);
    }
  }
  return { actions: out, notes };
}

// =============================================================================
// Interprétation
// =============================================================================

export interface InterpretInput {
  text?: string | null;
  audio?: { data: Buffer; mimeType: string } | null;
  context?: VoiceContext;
}

export interface InterpretAuth {
  householdId: Uuid;
  userId: Uuid | null;
}

async function insertLog(
  db: Queryable,
  auth: InterpretAuth,
  status: 'proposed' | 'failed',
  transcript: string | null,
  interpretation: Record<string, unknown>,
): Promise<Uuid> {
  const row = await db.one<{ id: Uuid }>(
    `INSERT INTO voice_logs (household_id, user_id, transcript, interpretation, status) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [auth.householdId, auth.userId, transcript, JSON.stringify(interpretation), status],
  );
  return row.id;
}

function fallbackEnv(env: VoiceEnv): FallbackEnv {
  return {
    today: env.today,
    hour: env.hour,
    persons: env.persons,
    meals: env.meals.map((m): FallbackMeal => ({ id: m.id, date: m.date, slot: m.slot, title: m.title, status: m.status })),
    mealSlots: env.mealSlots,
    weekStart: env.context.weekStart ?? null,
    mealId: env.context.mealId ?? null,
  };
}

/**
 * Interprète une commande (texte ou audio) en actions à confirmer. Sans Gemini (ou s'il
 * échoue) : analyse simplifiée pour un texte, 503 `gemini_unavailable` pour un audio.
 * La commande est journalisée dans voice_logs (statut `proposed`, `failed` en cas d'échec).
 */
export async function interpretVoice(db: Queryable, auth: InterpretAuth, input: InterpretInput, opts: { gemini?: GeminiClient; now?: Date } = {}): Promise<VoiceInterpretation> {
  const gemini = opts.gemini ?? getGemini();
  const now = opts.now ?? new Date();
  const context: VoiceContext = input.context ?? {};
  const text = input.text?.trim() ? input.text.trim().slice(0, LIMITS.textMax) : null;
  if (!text && !input.audio) throw new HttpError(400, 'validation', 'Texte ou enregistrement audio de la commande attendu.');
  const env = await loadEnv(db, auth.householdId, context, now);

  let source: 'gemini' | 'fallback' = 'gemini';
  let transcript = text ?? '';
  let reply = '';
  let actions: VoiceAction[] = [];
  let dropped = 0;

  const runFallback = () => {
    const fb = interpretFallback(text ?? '', fallbackEnv(env));
    source = 'fallback';
    transcript = text ?? '';
    reply = fb.reply;
    actions = fb.actions;
  };

  if (!gemini.configured) {
    if (input.audio) {
      await insertLog(db, auth, 'failed', null, { error: 'gemini_not_configured', context });
      throw geminiUnavailable("L'assistant IA n'est pas configuré (clé GEMINI_API_KEY absente) : la commande vocale n'est pas disponible, écrivez votre demande.");
    }
    runFallback();
  } else {
    try {
      const prompt = await buildVoicePrompt(db, auth.householdId, env);
      const parts: GeminiPart[] = [{ text: `Contexte du foyer :\n${prompt}` }];
      if (input.audio) {
        parts.push({ text: `Voici l'enregistrement audio de la commande, dicté par un membre du foyer. Transcris-le fidèlement dans « transcript », puis remplis les actions.${text ? `\nPrécision écrite : ${text}` : ''}` });
        parts.push(audioPart(input.audio.data, input.audio.mimeType));
      } else {
        parts.push({ text: `Commande tapée au clavier (à recopier telle quelle dans « transcript ») :\n"""\n${text}\n"""` });
      }
      const result = await gemini.generateJson({
        label: 'voice.interpret',
        system: VOICE_SYSTEM,
        parts,
        schema: voiceInterpretationJsonSchema,
        temperature: 0.2,
        validate: (v) => normalizeGeminiOutput(v, env, input.audio ? null : text),
      });
      transcript = result.transcript;
      reply = result.reply;
      actions = result.actions;
      dropped = result.dropped;
    } catch (err) {
      if (err instanceof HttpError && err.code === 'gemini_unavailable') {
        if (!text || input.audio) {
          await insertLog(db, auth, 'failed', null, { error: err.message, context });
          throw err;
        }
        runFallback();
        reply = `Assistant IA indisponible : analyse simplifiée. ${reply}`.trim();
      } else throw err;
    }
  }

  const resolved = await resolveActions(db, auth.householdId, actions, env);
  actions = resolved.actions;
  if (resolved.notes.length) reply = [reply, ...resolved.notes].filter(Boolean).join(' ');
  if (!reply) {
    reply = actions.length ? 'Voici ce que j’ai compris : vérifiez puis confirmez.' : 'Je n’ai pas compris : pouvez-vous reformuler ? Par exemple « Ajoute du lait » ou « Léa n’est pas là jeudi soir ».';
  }
  if (!transcript && input.audio && !actions.length) reply = 'Je n’ai rien entendu : réessayez en parlant près du micro.';

  const voiceLogId = await insertLog(db, auth, 'proposed', transcript || null, { source, reply, actions, context, today: env.today, dropped });
  return { voiceLogId, transcript, reply, actions, source, today: env.today };
}

// =============================================================================
// Confirmation
// =============================================================================

export interface ConfirmInput {
  voiceLogId: Uuid;
  status: 'confirmed' | 'rejected';
  actions?: { type: string }[];
}

/** Journalise la décision de l'utilisateur (et les actions exécutées) ; event `voice_command`. */
export async function confirmVoice(db: Queryable, auth: InterpretAuth, body: ConfirmInput): Promise<void> {
  const log = await db.one<{ status: string; transcript: string | null }>(
    'SELECT status, transcript FROM voice_logs WHERE id = $1 AND household_id = $2',
    [body.voiceLogId, auth.householdId],
    'Commande vocale introuvable.',
  );
  if (log.status !== 'proposed') throw conflict('Cette commande vocale a déjà été traitée.');
  const executed = body.status === 'confirmed' ? (body.actions ?? []) : [];
  await db.exec(
    `UPDATE voice_logs
        SET status = $3,
            interpretation = COALESCE(interpretation, '{}'::jsonb) || jsonb_build_object('executedActions', $4::jsonb, 'decidedAt', now(), 'decidedBy', $5::text)
      WHERE id = $1 AND household_id = $2`,
    [body.voiceLogId, auth.householdId, body.status, JSON.stringify(executed), auth.userId],
  );
  await logEvent(db, {
    householdId: auth.householdId,
    userId: auth.userId,
    type: 'voice_command',
    payload: {
      voiceLogId: body.voiceLogId,
      status: body.status,
      transcript: log.transcript,
      actionTypes: executed.map((a) => a.type),
      actionCount: executed.length,
    },
  });
}
