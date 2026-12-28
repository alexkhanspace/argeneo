import type { MemoryCategory, MemoryFactDto, MemoryFactSource, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import { normalizeTextFr } from './format';
import type { FactInputParsed, FactPatchParsed } from './schemas';

/**
 * Mémoire du foyer : faits appris et modifiables (« Léa ne mange pas de champignons »,
 * « le vendredi c'est pizza maison »), réinjectés dans chaque demande à Gemini
 * (voir services/gemini/context.ts, qui lit les faits actifs).
 *
 * Réutilisable par les autres modules :
 *   listFacts(db, householdId, filters?)               -> MemoryFactDto[]
 *   createFact(db, { householdId, userId }, input)     -> MemoryFactDto (journalise memory_added)
 *   guessCategory(text)                                -> MemoryCategory
 */

interface FactRow {
  id: Uuid;
  household_id: Uuid;
  person_id: Uuid | null;
  category: MemoryCategory;
  text: string;
  source: MemoryFactSource;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export function mapFact(r: FactRow): MemoryFactDto {
  return {
    id: r.id,
    text: r.text,
    personId: r.person_id,
    category: r.category,
    source: r.source,
    active: r.active,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const FACT_COLUMNS = 'id, household_id, person_id, category, text, source, active, created_at, updated_at';

// -----------------------------------------------------------------------------
// Catégorie devinée
// -----------------------------------------------------------------------------

const CATEGORY_RULES: { category: MemoryCategory; re: RegExp }[] = [
  {
    category: 'health',
    re: /\b(allerg\w*|intoleran\w*|coeliaqu\w*|celiaqu\w*|diabet\w*|cholesterol|hypertension|tension|enceinte|grossesse|allaite\w*|medecin|sante|sans sel|sans gluten|sans lactose|lactose|gluten|regime|calories?|cardiaque|reflux|epipen|anaphyla\w*)\b/,
  },
  {
    category: 'kitchen',
    re: /\b(four|micro ondes?|robot|thermomix|cookeo|monsieur cuisine|plaques?|airfryer|air fryer|friteuse|barbecue|bbq|congelateur|frigo|refrigerateur|cocotte|ustensiles?|mixeur|blender|induction|gaz|autocuiseur|poele|casseroles?|wok|plancha|appareil a raclette|lave vaisselle|cuisine equipee)\b/,
  },
  {
    category: 'constraint',
    re: /\b(pas le temps|peu de temps|pas trop de temps|vite fait|rapide\w*|minutes?|min max|budget|pas plus de|pas cher|economi\w*|tard|horaires?|cantine|travail|boulot|reunion|garde alternee|astreinte|decale\w*)\b/,
  },
  {
    category: 'habit',
    re: /\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end|weekend|tous les|toutes les|chaque|souvent|d habitude|habitude|toujours|jamais le|courses|on fait|on mange|le midi|le soir|le matin|en semaine|apero|brunch|gouter|restes?)\b/,
  },
];

/** Catégorie devinée d'après le texte d'un fait (défaut « preference »). */
export function guessCategory(text: string): MemoryCategory {
  const n = normalizeTextFr(text);
  for (const rule of CATEGORY_RULES) if (rule.re.test(n)) return rule.category;
  return 'preference';
}

// -----------------------------------------------------------------------------
// Lecture
// -----------------------------------------------------------------------------

export async function listFacts(
  db: Queryable,
  householdId: Uuid,
  filters: { active?: boolean; personId?: Uuid; category?: MemoryCategory } = {},
): Promise<MemoryFactDto[]> {
  const where = ['household_id = $1'];
  const params: unknown[] = [householdId];
  if (filters.active !== undefined) {
    params.push(filters.active);
    where.push(`active = $${params.length}`);
  }
  if (filters.personId) {
    params.push(filters.personId);
    where.push(`person_id = $${params.length}`);
  }
  if (filters.category) {
    params.push(filters.category);
    where.push(`category = $${params.length}`);
  }
  const rows = await db.many<FactRow>(
    `SELECT ${FACT_COLUMNS} FROM memory_facts WHERE ${where.join(' AND ')} ORDER BY active DESC, created_at DESC, id`,
    params,
  );
  return rows.map(mapFact);
}

export async function getFact(db: Queryable, householdId: Uuid, id: Uuid): Promise<MemoryFactDto> {
  const row = await db.maybeOne<FactRow>(`SELECT ${FACT_COLUMNS} FROM memory_facts WHERE id = $1 AND household_id = $2`, [id, householdId]);
  if (!row) throw notFound('Fait introuvable.');
  return mapFact(row);
}

// -----------------------------------------------------------------------------
// Écriture
// -----------------------------------------------------------------------------

async function assertPerson(db: Queryable, householdId: Uuid, personId: Uuid | null | undefined): Promise<string | null> {
  if (!personId) return null;
  const p = await db.maybeOne<{ name: string }>('SELECT name FROM persons WHERE id = $1 AND household_id = $2', [personId, householdId]);
  if (!p) throw badRequest('Données invalides (personId : personne inconnue dans ce foyer).');
  return p.name;
}

/** Fait identique (texte normalisé, même personne) déjà présent ? */
async function findDuplicate(
  db: Queryable,
  householdId: Uuid,
  text: string,
  personId: Uuid | null,
  excludeId?: Uuid,
): Promise<{ id: Uuid; active: boolean } | null> {
  // Comparaison sans casse, accents ni ponctuation parmi les faits de la même personne
  // (quelques dizaines de faits par foyer : comparaison en mémoire).
  const norm = normalizeTextFr(text);
  const candidates = await db.many<{ id: Uuid; text: string; active: boolean }>(
    `SELECT id, text, active FROM memory_facts
      WHERE household_id = $1 AND person_id IS NOT DISTINCT FROM $2 AND ($3::uuid IS NULL OR id <> $3)`,
    [householdId, personId, excludeId ?? null],
  );
  return candidates.find((c) => normalizeTextFr(c.text) === norm) ?? null;
}

function duplicateError(dup: { active: boolean }) {
  return conflict(dup.active ? 'Ce fait est déjà enregistré.' : 'Ce fait existe déjà (désactivé) : réactivez-le plutôt.');
}

/** POST /memory/facts : crée un fait et journalise `memory_added`. */
export async function createFact(
  db: Queryable,
  who: { householdId: Uuid; userId: Uuid | null },
  input: FactInputParsed,
): Promise<MemoryFactDto> {
  const personId = input.personId ?? null;
  const personName = await assertPerson(db, who.householdId, personId);
  const dup = await findDuplicate(db, who.householdId, input.text, personId);
  if (dup) throw duplicateError(dup);
  const category = input.category ?? guessCategory(input.text);
  const source = input.source ?? 'user';
  const row = await db.one<FactRow>(
    `INSERT INTO memory_facts (household_id, person_id, category, text, source, active)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${FACT_COLUMNS}`,
    [who.householdId, personId, category, input.text, source, input.active ?? true],
  );
  // Un fait accepté ne doit plus apparaître parmi les propositions écartées.
  await db.exec('DELETE FROM memory_suggestion_dismissals WHERE household_id = $1 AND text_norm = $2', [who.householdId, normalizeTextFr(input.text)]);
  await logEvent(db, {
    householdId: who.householdId,
    userId: who.userId,
    type: 'memory_added',
    payload: { factId: row.id, text: row.text, personId, personName, category, source },
  });
  return mapFact(row);
}

/** PATCH /memory/facts/:id : mise à jour partielle (corps vide = inchangé). */
export async function updateFact(db: Queryable, householdId: Uuid, id: Uuid, patch: FactPatchParsed): Promise<MemoryFactDto> {
  const current = await getFact(db, householdId, id);
  if (patch.personId !== undefined) await assertPerson(db, householdId, patch.personId);
  const nextText = patch.text ?? current.text;
  const nextPerson = patch.personId !== undefined ? patch.personId : current.personId;
  if (patch.text !== undefined || patch.personId !== undefined) {
    const dup = await findDuplicate(db, householdId, nextText, nextPerson, id);
    if (dup) throw duplicateError(dup);
  }
  const sets: string[] = [];
  const params: unknown[] = [id, householdId];
  const set = (col: string, v: unknown) => {
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.text !== undefined) set('text', patch.text);
  if (patch.personId !== undefined) set('person_id', patch.personId);
  if (patch.category !== undefined) set('category', patch.category);
  if (patch.active !== undefined) set('active', patch.active);
  if (patch.source !== undefined) set('source', patch.source);
  if (!sets.length) return current;
  const row = await db.one<FactRow>(
    `UPDATE memory_facts SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND household_id = $2 RETURNING ${FACT_COLUMNS}`,
    params,
    'Fait introuvable.',
  );
  return mapFact(row);
}

/**
 * DELETE /memory/facts/:id : suppression définitive. Le texte est ajouté aux propositions
 * écartées pour que POST /memory/suggest ne le repropose pas.
 */
export async function deleteFact(db: Queryable, householdId: Uuid, id: Uuid): Promise<void> {
  const row = await db.maybeOne<{ text: string }>('DELETE FROM memory_facts WHERE id = $1 AND household_id = $2 RETURNING text', [id, householdId]);
  if (!row) throw notFound('Fait introuvable.');
  await dismissSuggestions(db, householdId, [row.text]);
}

/** Propositions refusées : elles ne seront plus reproposées. */
export async function dismissSuggestions(db: Queryable, householdId: Uuid, texts: string[]): Promise<void> {
  const seen = new Set<string>();
  for (const text of texts) {
    const norm = normalizeTextFr(text);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    await db.exec(
      `INSERT INTO memory_suggestion_dismissals (household_id, text_norm, text) VALUES ($1, $2, $3)
       ON CONFLICT (household_id, text_norm) DO UPDATE SET created_at = now()`,
      [householdId, norm, text],
    );
  }
}

/** Textes normalisés écartés par le foyer. */
export async function dismissedTexts(db: Queryable, householdId: Uuid): Promise<{ norm: string; text: string }[]> {
  const rows = await db.many<{ text_norm: string; text: string }>(
    'SELECT text_norm, text FROM memory_suggestion_dismissals WHERE household_id = $1 ORDER BY created_at DESC LIMIT 200',
    [householdId],
  );
  return rows.map((r) => ({ norm: r.text_norm, text: r.text }));
}
