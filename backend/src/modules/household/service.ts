import crypto from 'node:crypto';
import type { HouseholdDto, HouseholdSettings, MealSlot, PriceSource, UserDto, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';

/** Code d'invitation lisible (sans 0/O/1/I). */
export function newInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export interface HouseholdRow {
  id: Uuid;
  name: string;
  invite_code: string;
  weekly_budget_cents: number | null;
  price_source: PriceSource;
  meal_slots: MealSlot[];
  settings: HouseholdSettings;
}

export function mapUser(r: { id: Uuid; email: string; display_name: string; role: 'owner' | 'member' }): UserDto {
  return { id: r.id, email: r.email, displayName: r.display_name, role: r.role };
}

/** HouseholdDto complet (membres inclus). Le code d'invitation n'est visible que du owner. */
export async function getHouseholdDto(db: Queryable, householdId: Uuid, viewerRole: 'owner' | 'member'): Promise<HouseholdDto> {
  const h = await db.one<HouseholdRow>('SELECT * FROM households WHERE id = $1', [householdId], 'Foyer introuvable.');
  const members = await db.many<{ id: Uuid; email: string; display_name: string; role: 'owner' | 'member' }>(
    'SELECT id, email, display_name, role FROM users WHERE household_id = $1 ORDER BY created_at',
    [householdId],
  );
  return {
    id: h.id,
    name: h.name,
    inviteCode: viewerRole === 'owner' ? h.invite_code : null,
    weeklyBudgetCents: h.weekly_budget_cents,
    priceSource: h.price_source,
    mealSlots: h.meal_slots,
    settings: h.settings ?? {},
    members: members.map(mapUser),
  };
}

/** Ligne brute du foyer (réglages pour les services : planificateur, budget…). */
export async function getHouseholdRow(db: Queryable, householdId: Uuid): Promise<HouseholdRow> {
  return db.one<HouseholdRow>('SELECT * FROM households WHERE id = $1', [householdId], 'Foyer introuvable.');
}
