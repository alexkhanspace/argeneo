import type { ExpenseDto, IsoDate, IsoDateTime, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { mondayOf, todayParis } from '../../lib/dates';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import type { ExpenseInputParsed } from './schemas';

/**
 * Dépenses réelles (tickets de caisse) : GET/POST/DELETE /api/expenses.
 *
 * Une dépense est comptée dans sa semaine de menu (`week_id`) si elle y est rattachée,
 * sinon dans la semaine (lundi) de la date du ticket — même règle que le budget conseillé
 * (modules/household/service.ts) et les statistiques.
 *
 * Réutilisable (ex. fin de liste de courses avec montant du ticket) :
 *   createExpense(db, { householdId, userId }, { date, amountCents, listId, weekStart })
 */

interface ExpenseRow {
  id: Uuid;
  date: IsoDate;
  amount_cents: number;
  store: string;
  note: string | null;
  list_id: Uuid | null;
  week_start: IsoDate | null;
  counted_week_start: IsoDate;
  created_by_name: string | null;
  created_at: IsoDateTime;
}

export function mapExpense(r: ExpenseRow): ExpenseDto {
  return {
    id: r.id,
    date: r.date,
    amountCents: Number(r.amount_cents),
    store: r.store,
    note: r.note,
    weekStart: r.week_start,
    createdAt: r.created_at,
    listId: r.list_id,
    countedWeekStart: r.counted_week_start,
    createdByName: r.created_by_name,
  };
}

const EXPENSE_SELECT = `
  SELECT e.id, e.date, e.amount_cents, e.store, e.note, e.list_id, e.created_at,
         w.start_date AS week_start,
         coalesce(w.start_date, e.date - (extract(isodow FROM e.date)::int - 1)) AS counted_week_start,
         u.display_name AS created_by_name
    FROM expenses e
    LEFT JOIN weeks w ON w.id = e.week_id AND w.household_id = e.household_id
    LEFT JOIN users u ON u.id = e.created_by AND u.household_id = e.household_id`;

export async function listExpenses(db: Queryable, householdId: Uuid, q: { from?: IsoDate; to?: IsoDate; limit: number }): Promise<ExpenseDto[]> {
  const where = ['e.household_id = $1'];
  const params: unknown[] = [householdId];
  if (q.from) {
    params.push(q.from);
    where.push(`e.date >= $${params.length}::date`);
  }
  if (q.to) {
    params.push(q.to);
    where.push(`e.date <= $${params.length}::date`);
  }
  params.push(q.limit);
  const rows = await db.many<ExpenseRow>(
    `${EXPENSE_SELECT} WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.created_at DESC, e.id LIMIT $${params.length}`,
    params,
  );
  return rows.map(mapExpense);
}

export async function getExpense(db: Queryable, householdId: Uuid, id: Uuid): Promise<ExpenseDto> {
  const row = await db.maybeOne<ExpenseRow>(`${EXPENSE_SELECT} WHERE e.id = $1 AND e.household_id = $2`, [id, householdId]);
  if (!row) throw notFound('Dépense introuvable.');
  return mapExpense(row);
}

/**
 * Enregistre une dépense et journalise `expense_added`.
 * - `weekStart` est ramené au lundi ; la dépense est rattachée à cette semaine de menu si elle existe.
 * - `listId` doit être une liste du foyer ; sans `weekStart`, la semaine de la liste est reprise.
 *   Une seule dépense par liste (`409` sinon).
 * - La date du ticket ne peut pas être dans le futur.
 */
export async function createExpense(
  db: Queryable,
  who: { householdId: Uuid; userId: Uuid | null },
  input: ExpenseInputParsed,
  opts: { today?: IsoDate } = {},
): Promise<ExpenseDto> {
  const today = opts.today ?? todayParis();
  if (input.date > today) throw badRequest('Données invalides (date : la date du ticket ne peut pas être dans le futur).');

  let weekId: Uuid | null = null;
  const listId = input.listId ?? null;
  if (listId) {
    const list = await db.maybeOne<{ week_id: Uuid | null }>('SELECT week_id FROM shopping_lists WHERE id = $1 AND household_id = $2', [listId, who.householdId]);
    if (!list) throw badRequest('Données invalides (listId : liste de courses inconnue dans ce foyer).');
    const existing = await db.maybeOne<{ id: Uuid }>('SELECT id FROM expenses WHERE household_id = $1 AND list_id = $2 LIMIT 1', [who.householdId, listId]);
    if (existing) throw conflict('Une dépense est déjà enregistrée pour cette liste de courses.');
    weekId = list.week_id;
  }
  if (input.weekStart) {
    const week = await db.maybeOne<{ id: Uuid }>('SELECT id FROM weeks WHERE household_id = $1 AND start_date = $2', [who.householdId, mondayOf(input.weekStart)]);
    weekId = week?.id ?? null;
  }

  const row = await db.one<{ id: Uuid }>(
    `INSERT INTO expenses (household_id, week_id, list_id, date, amount_cents, store, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [who.householdId, weekId, listId, input.date, input.amountCents, input.store ?? 'Leclerc', input.note ?? null, who.userId],
  );
  const dto = await getExpense(db, who.householdId, row.id);
  await logEvent(db, {
    householdId: who.householdId,
    userId: who.userId,
    type: 'expense_added',
    payload: {
      expenseId: dto.id,
      amountCents: dto.amountCents,
      store: dto.store,
      date: dto.date,
      weekStart: dto.weekStart,
      listId: dto.listId ?? null,
      note: dto.note,
    },
  });
  return dto;
}

export async function deleteExpense(db: Queryable, householdId: Uuid, id: Uuid): Promise<void> {
  const n = await db.exec('DELETE FROM expenses WHERE id = $1 AND household_id = $2', [id, householdId]);
  if (!n) throw notFound('Dépense introuvable.');
}
