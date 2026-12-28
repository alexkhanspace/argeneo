import type { AbsenceDto, IsoDate, MealSlot, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { addDays, todayParis } from '../../lib/dates';
import { badRequest, notFound } from '../../lib/errors';
import { logEvent } from '../../lib/events';
import type { AbsenceInputParsed } from './schemas';

/**
 * Absences : une personne n'est pas là sur une période (tous les repas ou certains
 * créneaux). Les portions et les présents des repas en tiennent compte à la lecture.
 */

const ALL_SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner'];
const SLOT_ORDER: Record<MealSlot, number> = { breakfast: 0, lunch: 1, dinner: 2 };

interface AbsenceRow {
  id: Uuid;
  person_id: Uuid;
  start_date: IsoDate;
  end_date: IsoDate;
  slots: MealSlot[];
  note: string | null;
  person_name: string;
}

function mapAbsence(r: AbsenceRow): AbsenceDto {
  return {
    id: r.id,
    personId: r.person_id,
    startDate: r.start_date,
    endDate: r.end_date,
    slots: [...r.slots].sort((a, b) => SLOT_ORDER[a] - SLOT_ORDER[b]),
    note: r.note,
    personName: r.person_name,
  };
}

const SELECT = `SELECT a.id, a.person_id, a.start_date, a.end_date, a.slots, a.note, p.name AS person_name
  FROM absences a JOIN persons p ON p.id = a.person_id AND p.household_id = a.household_id`;

/**
 * GET /absences : absences qui chevauchent [from, to]. Sans bornes : celles qui se
 * terminent au plus tôt il y a 30 jours.
 */
export async function listAbsences(db: Queryable, householdId: Uuid, q: { from?: IsoDate; to?: IsoDate }): Promise<AbsenceDto[]> {
  const from = q.from ?? addDays(todayParis(), -30);
  const params: unknown[] = [householdId, from];
  let where = 'a.household_id = $1 AND a.end_date >= $2';
  if (q.to) {
    if (q.to < from) throw badRequest('Données invalides (to : la date de fin doit être postérieure à la date de début).');
    params.push(q.to);
    where += ' AND a.start_date <= $3';
  }
  const rows = await db.many<AbsenceRow>(`${SELECT} WHERE ${where} ORDER BY a.start_date, a.end_date, p.sort_order, a.created_at`, params);
  return rows.map(mapAbsence);
}

/** POST /absences : une absence par personne (personnes du foyer uniquement). */
export async function createAbsences(db: Queryable, householdId: Uuid, userId: Uuid | null, input: AbsenceInputParsed): Promise<AbsenceDto[]> {
  const persons = await db.many<{ id: Uuid; name: string }>('SELECT id, name FROM persons WHERE household_id = $1 AND id = ANY($2::uuid[])', [
    householdId,
    input.personIds,
  ]);
  if (persons.length !== input.personIds.length) throw notFound('Personne introuvable.');
  const slots = [...(input.slots ?? ALL_SLOTS)].sort((a, b) => SLOT_ORDER[a] - SLOT_ORDER[b]);
  const ids = await db.many<{ id: Uuid }>(
    `INSERT INTO absences (household_id, person_id, start_date, end_date, slots, note)
     SELECT $1, p, $3, $4, $5, $6 FROM unnest($2::uuid[]) AS p
     RETURNING id`,
    [householdId, input.personIds, input.startDate, input.endDate, slots, input.note ?? null],
  );
  const rows = await db.many<AbsenceRow>(`${SELECT} WHERE a.household_id = $1 AND a.id = ANY($2::uuid[]) ORDER BY p.sort_order, a.created_at`, [
    householdId,
    ids.map((r) => r.id),
  ]);
  const byId = new Map(persons.map((p) => [p.id, p.name]));
  await logEvent(db, {
    householdId,
    userId,
    type: 'absence_added',
    payload: {
      absenceIds: rows.map((r) => r.id),
      personIds: input.personIds,
      personNames: input.personIds.map((id) => byId.get(id) ?? ''),
      startDate: input.startDate,
      endDate: input.endDate,
      slots,
      note: input.note ?? null,
    },
  });
  return rows.map(mapAbsence);
}

/** DELETE /absences/:id (404 si l'absence n'appartient pas au foyer). */
export async function deleteAbsence(db: Queryable, householdId: Uuid, id: Uuid): Promise<void> {
  const n = await db.exec('DELETE FROM absences WHERE id = $1 AND household_id = $2', [id, householdId]);
  if (!n) throw notFound('Absence introuvable.');
}
