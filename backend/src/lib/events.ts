import type { EventType, Uuid } from '@shared/api-types';
import type { Queryable } from '../db/pool';

/**
 * Journal d'activité du foyer (historique, statistiques, apprentissage).
 * À appeler après chaque action métier significative. Ne lève jamais : un échec
 * de journalisation ne doit pas faire échouer l'action.
 */
export async function logEvent(
  db: Queryable,
  e: { householdId: Uuid; userId?: Uuid | null; type: EventType; payload?: Record<string, unknown> },
): Promise<void> {
  try {
    await db.exec('INSERT INTO events (household_id, user_id, type, payload) VALUES ($1, $2, $3, $4)', [
      e.householdId,
      e.userId ?? null,
      e.type,
      JSON.stringify(e.payload ?? {}),
    ]);
  } catch (err) {
    console.error('[events] échec de journalisation', (err as Error).message);
  }
}
