/**
 * Outils de test du module mémoire : données construites directement en base
 * (semaines, repas, recettes, listes, placard, événements) sans dépendre des modules
 * qui les produisent normalement.
 */
import type { LightMyRequestResponse } from 'fastify';
import type { MealSlot, Uuid } from '@shared/api-types';
import type { Db } from '../../db/pool';
import type { TestContext } from '../../test/helpers';
import { newInviteCode } from '../household/service';
import { mondayOf } from '../../lib/dates';

export interface OtherHousehold {
  householdId: Uuid;
  userId: Uuid;
  get(url: string): Promise<LightMyRequestResponse>;
  post(url: string, body: unknown): Promise<LightMyRequestResponse>;
  patch(url: string, body: unknown): Promise<LightMyRequestResponse>;
  del(url: string): Promise<LightMyRequestResponse>;
}

/** Second foyer indépendant (création directe en base + jeton de session). */
export async function createOtherHousehold(c: TestContext, email = 'voisin@test.local'): Promise<OtherHousehold> {
  const h = await c.db.one<{ id: Uuid }>('INSERT INTO households (name, invite_code) VALUES ($1, $2) RETURNING id', ['Les Voisins', newInviteCode()]);
  const u = await c.db.one<{ id: Uuid }>(
    `INSERT INTO users (household_id, email, display_name, password_hash, role) VALUES ($1, $2, 'Zoé', 'x', 'owner') RETURNING id`,
    [h.id, email],
  );
  const cookie = `kourses_session=${c.app.jwt.sign({ sub: u.id, hid: h.id, role: 'owner', tv: 0 })}`;
  const inject = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    c.app.inject({ method, url, payload: payload as any, headers: { cookie } });
  return {
    householdId: h.id,
    userId: u.id,
    get: (url) => inject('GET', url),
    post: (url, body) => inject('POST', url, body),
    patch: (url, body) => inject('PATCH', url, body),
    del: (url) => inject('DELETE', url),
  };
}

export async function seedPerson(db: Db, householdId: Uuid, name: string): Promise<Uuid> {
  return (await db.one<{ id: Uuid }>('INSERT INTO persons (household_id, name) VALUES ($1, $2) RETURNING id', [householdId, name])).id;
}

export async function seedRecipe(db: Db, householdId: Uuid, title: string, opts: { servings?: number; emoji?: string } = {}): Promise<Uuid> {
  return (
    await db.one<{ id: Uuid }>('INSERT INTO recipes (household_id, title, servings, emoji) VALUES ($1, $2, $3, $4) RETURNING id', [
      householdId,
      title,
      opts.servings ?? 4,
      opts.emoji ?? null,
    ])
  ).id;
}

/** Semaine (lundi) du foyer, créée si besoin. */
export async function seedWeek(db: Db, householdId: Uuid, anyDay: string, budgetCents: number | null = null): Promise<Uuid> {
  const monday = mondayOf(anyDay);
  const row = await db.one<{ id: Uuid }>(
    `INSERT INTO weeks (household_id, start_date, budget_cents) VALUES ($1, $2, $3)
     ON CONFLICT (household_id, start_date) DO UPDATE SET budget_cents = coalesce(EXCLUDED.budget_cents, weeks.budget_cents)
     RETURNING id`,
    [householdId, monday, budgetCents],
  );
  return row.id;
}

export interface SeedMeal {
  date: string;
  slot: MealSlot;
  recipeId?: Uuid | null;
  kind?: 'recipe' | 'leftovers' | 'out' | 'free';
  status?: 'planned' | 'cooked' | 'skipped';
  skippedReason?: string | null;
  skippedAction?: 'postponed' | 'cancelled' | null;
  estimatedCents?: number | null;
  servings?: number | null;
  titleOverride?: string | null;
}

export async function seedMeal(db: Db, householdId: Uuid, m: SeedMeal): Promise<Uuid> {
  const weekId = await seedWeek(db, householdId, m.date);
  return (
    await db.one<{ id: Uuid }>(
      `INSERT INTO meals (week_id, household_id, date, slot, kind, recipe_id, title_override, status, skipped_reason, skipped_action,
                          estimated_cost_cents, servings, cooked_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $8 = 'cooked' THEN now() END)
       RETURNING id`,
      [
        weekId,
        householdId,
        m.date,
        m.slot,
        m.kind ?? 'recipe',
        m.recipeId ?? null,
        m.titleOverride ?? null,
        m.status ?? 'planned',
        m.skippedReason ?? null,
        m.skippedAction ?? null,
        m.estimatedCents ?? null,
        m.servings ?? 4,
      ],
    )
  ).id;
}

export async function seedEvent(
  db: Db,
  householdId: Uuid,
  e: { type: string; payload?: Record<string, unknown>; userId?: Uuid | null; createdAt?: string },
): Promise<number> {
  return (
    await db.one<{ id: number }>(
      `INSERT INTO events (household_id, user_id, type, payload, created_at) VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now())) RETURNING id`,
      [householdId, e.userId ?? null, e.type, JSON.stringify(e.payload ?? {}), e.createdAt ?? null],
    )
  ).id;
}

export async function seedFeedback(
  db: Db,
  householdId: Uuid,
  f: { recipeId: Uuid; rating: 1 | 2 | 3 | 4; personId?: Uuid | null; comment?: string | null; createdAt?: string },
): Promise<void> {
  await db.exec(
    `INSERT INTO feedback (household_id, recipe_id, person_id, rating, comment, created_at) VALUES ($1, $2, $3, $4, $5, coalesce($6::timestamptz, now()))`,
    [householdId, f.recipeId, f.personId ?? null, f.rating, f.comment ?? null, f.createdAt ?? null],
  );
}

/** Liste de courses (terminée par défaut) avec ses articles. */
export async function seedList(
  db: Db,
  householdId: Uuid,
  l: {
    weekId?: Uuid | null;
    status?: 'active' | 'done' | 'archived';
    completedAt?: string | null;
    items: { label: string; rayon: string; estimatedCents: number | null; checked: boolean }[];
  },
): Promise<Uuid> {
  const status = l.status ?? 'done';
  const list = await db.one<{ id: Uuid }>(
    `INSERT INTO shopping_lists (household_id, week_id, title, status, completed_at) VALUES ($1, $2, 'Courses', $3, $4::timestamptz) RETURNING id`,
    [householdId, l.weekId ?? null, status, l.completedAt ?? (status === 'active' ? null : new Date().toISOString())],
  );
  for (const [i, it] of l.items.entries()) {
    await db.exec(
      `INSERT INTO shopping_items (list_id, household_id, label, rayon, estimated_cents, checked, position) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [list.id, householdId, it.label, it.rayon, it.estimatedCents, it.checked, i],
    );
  }
  return list.id;
}

export async function seedPantry(db: Db, householdId: Uuid, label: string, status: 'available' | 'used' | 'thrown', consumedAt?: string): Promise<void> {
  await db.exec(`INSERT INTO pantry_items (household_id, label, status, consumed_at) VALUES ($1, $2, $3, $4::timestamptz)`, [
    householdId,
    label,
    status,
    status === 'available' ? null : (consumedAt ?? new Date().toISOString()),
  ]);
}

export async function seedAbsence(db: Db, householdId: Uuid, personId: Uuid, start: string, end: string, slots: MealSlot[] = ['breakfast', 'lunch', 'dinner']): Promise<void> {
  await db.exec('INSERT INTO absences (household_id, person_id, start_date, end_date, slots) VALUES ($1, $2, $3, $4, $5)', [householdId, personId, start, end, slots]);
}
