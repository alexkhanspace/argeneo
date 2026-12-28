import type { EventDto, EventType, IsoDate, IsoDateTime, MealSlot, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import type { HistoryQueryParsed } from './schemas';
import { firstNameOf } from './format';
import { emptyLookups, referencedIds, summarizeEvent, type SummaryLookups } from './summaries';

/**
 * Historique du foyer (GET /api/history) : journal `events` avec une phrase française
 * lisible par événement, le nom de l'utilisateur et une pagination par id (`before`).
 *
 * Réutilisable :
 *   listHistory(db, householdId, query)            -> EventDto[]
 *   toEventDtos(db, householdId, rows, opts?)      -> EventDto[] (rows de la table events)
 *   loadSummaryLookups(db, householdId, payloads)  -> SummaryLookups
 */

export interface EventRow {
  id: number;
  type: string;
  payload: Record<string, unknown> | null;
  user_id: Uuid | null;
  user_name: string | null;
  created_at: IsoDateTime;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuids(values: Iterable<string>): string[] {
  return [...new Set([...values].filter((v) => UUID_RE.test(v)))];
}

const KIND_TITLES: Record<string, string> = {
  leftovers: 'Restes',
  out: "Repas à l'extérieur",
  free: 'Repas libre',
};

/**
 * Charge en lot les entités référencées par les charges utiles (repas, recettes,
 * personnes, listes, semaines), toujours filtrées sur le foyer.
 */
export async function loadSummaryLookups(
  db: Queryable,
  householdId: Uuid,
  payloads: (Record<string, unknown> | null | undefined)[],
  opts: { firstNamesOnly?: boolean } = {},
): Promise<SummaryLookups> {
  const lk = emptyLookups();
  lk.firstNamesOnly = opts.firstNamesOnly === true;
  const ids = { meals: new Set<string>(), recipes: new Set<string>(), persons: new Set<string>(), lists: new Set<string>(), weeks: new Set<string>() };
  for (const p of payloads) {
    const r = referencedIds(p);
    for (const k of Object.keys(ids) as (keyof typeof ids)[]) for (const id of r[k]) ids[k].add(id);
  }
  const mealIds = uuids(ids.meals);
  const recipeIds = uuids(ids.recipes);
  const personIds = uuids(ids.persons);
  const listIds = uuids(ids.lists);
  const weekIds = uuids(ids.weeks);

  const [meals, recipes, persons, lists, weeks] = await Promise.all([
    mealIds.length
      ? db.many<{
          id: Uuid;
          date: IsoDate;
          slot: MealSlot;
          kind: string;
          title_override: string | null;
          recipe_title: string | null;
          skipped_reason: string | null;
          skipped_action: 'postponed' | 'cancelled' | null;
        }>(
          `SELECT m.id, m.date, m.slot, m.kind, m.title_override, r.title AS recipe_title, m.skipped_reason, m.skipped_action
             FROM meals m LEFT JOIN recipes r ON r.id = m.recipe_id AND r.household_id = m.household_id
            WHERE m.household_id = $1 AND m.id = ANY($2::uuid[])`,
          [householdId, mealIds],
        )
      : [],
    recipeIds.length
      ? db.many<{ id: Uuid; title: string }>('SELECT id, title FROM recipes WHERE household_id = $1 AND id = ANY($2::uuid[])', [householdId, recipeIds])
      : [],
    personIds.length
      ? db.many<{ id: Uuid; name: string }>('SELECT id, name FROM persons WHERE household_id = $1 AND id = ANY($2::uuid[])', [householdId, personIds])
      : [],
    listIds.length
      ? db.many<{ id: Uuid; title: string; week_start: IsoDate | null; item_count: number; checked_count: number; estimated: number | null }>(
          `SELECT l.id, l.title, w.start_date AS week_start,
                  count(i.id)::int AS item_count,
                  count(i.id) FILTER (WHERE i.checked)::int AS checked_count,
                  coalesce(sum(i.estimated_cents), 0)::bigint AS estimated
             FROM shopping_lists l
             LEFT JOIN weeks w ON w.id = l.week_id AND w.household_id = l.household_id
             LEFT JOIN shopping_items i ON i.list_id = l.id AND i.household_id = l.household_id
            WHERE l.household_id = $1 AND l.id = ANY($2::uuid[])
            GROUP BY l.id, l.title, w.start_date`,
          [householdId, listIds],
        )
      : [],
    weekIds.length
      ? db.many<{ id: Uuid; start_date: IsoDate }>('SELECT id, start_date FROM weeks WHERE household_id = $1 AND id = ANY($2::uuid[])', [householdId, weekIds])
      : [],
  ]);

  for (const m of meals) {
    lk.meals.set(m.id, {
      date: m.date,
      slot: m.slot,
      title: m.title_override ?? m.recipe_title ?? KIND_TITLES[m.kind] ?? null,
      skippedReason: m.skipped_reason,
      skippedAction: m.skipped_action,
    });
  }
  for (const r of recipes) lk.recipes.set(r.id, r.title);
  for (const p of persons) lk.persons.set(p.id, opts.firstNamesOnly ? firstNameOf(p.name) : p.name);
  for (const l of lists) {
    lk.lists.set(l.id, {
      title: l.title,
      weekStart: l.week_start,
      estimatedCents: Number(l.estimated) || 0,
      itemCount: l.item_count,
      checkedCount: l.checked_count,
    });
  }
  for (const w of weeks) lk.weeks.set(w.id, w.start_date);
  return lk;
}

/** Lignes `events` -> EventDto (phrases françaises comprises). */
export async function toEventDtos(db: Queryable, householdId: Uuid, rows: EventRow[], opts: { firstNamesOnly?: boolean } = {}): Promise<EventDto[]> {
  const lk = await loadSummaryLookups(
    db,
    householdId,
    rows.map((r) => r.payload),
    opts,
  );
  return rows.map((r) => {
    const payload = r.payload && typeof r.payload === 'object' && !Array.isArray(r.payload) ? r.payload : {};
    return {
      id: Number(r.id),
      type: r.type as EventType,
      payload,
      userId: r.user_id,
      userName: r.user_name,
      summary: summarizeEvent({ type: r.type, payload, createdAt: r.created_at }, lk),
      createdAt: r.created_at,
    };
  });
}

/** Événements du foyer, plus récents d'abord. */
export async function fetchEventRows(
  db: Queryable,
  householdId: Uuid,
  q: { from?: IsoDate; to?: IsoDate; types?: string[]; before?: number; limit: number },
): Promise<EventRow[]> {
  const where = ['e.household_id = $1'];
  const params: unknown[] = [householdId];
  if (q.before) {
    params.push(q.before);
    where.push(`e.id < $${params.length}`);
  }
  if (q.types?.length) {
    params.push(q.types);
    where.push(`e.type = ANY($${params.length}::text[])`);
  }
  // Bornes de jour en heure de Paris (index sur created_at utilisable).
  if (q.from) {
    params.push(q.from);
    where.push(`e.created_at >= ($${params.length}::date)::timestamp AT TIME ZONE 'Europe/Paris'`);
  }
  if (q.to) {
    params.push(q.to);
    where.push(`e.created_at < ($${params.length}::date + 1)::timestamp AT TIME ZONE 'Europe/Paris'`);
  }
  params.push(q.limit);
  return db.many<EventRow>(
    `SELECT e.id, e.type, e.payload, e.user_id, u.display_name AS user_name, e.created_at
       FROM events e
       LEFT JOIN users u ON u.id = e.user_id AND u.household_id = e.household_id
      WHERE ${where.join(' AND ')}
      ORDER BY e.id DESC
      LIMIT $${params.length}`,
    params,
  );
}

/** GET /history. */
export async function listHistory(db: Queryable, householdId: Uuid, q: HistoryQueryParsed): Promise<EventDto[]> {
  const rows = await fetchEventRows(db, householdId, { from: q.from, to: q.to, types: q.type, before: q.before, limit: q.limit });
  return toEventDtos(db, householdId, rows);
}
