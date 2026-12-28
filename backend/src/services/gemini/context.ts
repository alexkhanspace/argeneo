import type { HouseholdSettings, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { ACTIVITY_LEVELS, ALLERGENS, DIETS, GOALS } from '../../domain/reference';
import { todayParis } from '../../lib/dates';

/**
 * Contexte du foyer pour les prompts Gemini (planning, suggestions, voix).
 * Prénoms uniquement — jamais de nom de famille, e-mail ni identifiant de compte.
 * Les `personId` sont inclus pour que Gemini puisse les renvoyer dans ses actions.
 */
export interface HouseholdPromptContext {
  today: string;
  persons: {
    personId: Uuid;
    firstName: string;
    age: number | null;
    sex: string | null;
    activity: string;
    goal: string;
    allergens: string[];
    diets: string[];
    likes: string[];
    dislikes: string[];
    notes: string | null;
  }[];
  facts: { text: string; person: string | null; category: string }[];
  settings: HouseholdSettings;
  weeklyBudgetCents: number | null;
  mealSlots: string[];
}

export async function buildHouseholdContext(db: Queryable, householdId: Uuid): Promise<HouseholdPromptContext> {
  const h = await db.one<{ settings: HouseholdSettings; weekly_budget_cents: number | null; meal_slots: string[] }>(
    'SELECT settings, weekly_budget_cents, meal_slots FROM households WHERE id = $1',
    [householdId],
  );
  const persons = await db.many<any>(
    `SELECT id, name, birth_year, sex, activity_level, goal, allergens, diets, likes, dislikes, notes
       FROM persons WHERE household_id = $1 AND is_active ORDER BY sort_order, created_at`,
    [householdId],
  );
  const facts = await db.many<any>(
    `SELECT f.text, f.category, p.name AS person
       FROM memory_facts f LEFT JOIN persons p ON p.id = f.person_id
      WHERE f.household_id = $1 AND f.active ORDER BY f.created_at DESC LIMIT 60`,
    [householdId],
  );
  const year = Number(todayParis().slice(0, 4));
  const allergenLabel = new Map(ALLERGENS.map((a) => [a.code, a.label]));
  const dietLabel = new Map(DIETS.map((d) => [d.code, d.label]));
  return {
    today: todayParis(),
    persons: persons.map((p) => ({
      personId: p.id,
      firstName: String(p.name).split(/\s+/)[0],
      age: p.birth_year ? year - p.birth_year : null,
      sex: p.sex,
      activity: p.activity_level,
      goal: p.goal,
      allergens: (p.allergens ?? []).map((a: string) => allergenLabel.get(a as any) ?? a),
      diets: (p.diets ?? []).map((d: string) => dietLabel.get(d as any) ?? d),
      likes: p.likes ?? [],
      dislikes: p.dislikes ?? [],
      notes: p.notes,
    })),
    facts: facts.map((f) => ({ text: f.text, person: f.person ? String(f.person).split(/\s+/)[0] : null, category: f.category })),
    settings: h.settings ?? {},
    weeklyBudgetCents: h.weekly_budget_cents,
    mealSlots: h.meal_slots,
  };
}

const activityLabel = new Map<string, string>(ACTIVITY_LEVELS.map((a) => [a.code, a.label.toLowerCase()]));
const goalLabel = new Map<string, string>(GOALS.map((g) => [g.code, g.label.toLowerCase()]));

/** « lundi 28 décembre 2026 » pour une date AAAA-MM-JJ (aide Gemini à résoudre « jeudi », « demain »…). */
function longFrenchDate(iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])),
  );
}

/** Rendu texte compact (français) à insérer dans un prompt. */
export function contextToPrompt(ctx: HouseholdPromptContext): string {
  const lines: string[] = [];
  lines.push(`Date du jour : ${ctx.today}.`);
  const longDate = longFrenchDate(ctx.today);
  if (longDate) lines.push(`Nous sommes le ${longDate}.`);
  lines.push(`Foyer de ${ctx.persons.length} personne(s) :`);
  for (const p of ctx.persons) {
    const bits = [
      p.age != null ? `${p.age} ans` : null,
      p.sex === 'f' ? 'femme' : p.sex === 'm' ? 'homme' : null,
      `activité : ${activityLabel.get(p.activity) ?? p.activity}`,
      p.goal !== 'maintain' ? `objectif : ${goalLabel.get(p.goal) ?? p.goal}` : null,
      p.allergens.length ? `ALLERGIES : ${p.allergens.join(', ')}` : null,
      p.diets.length ? `régime : ${p.diets.join(', ')}` : null,
      p.likes.length ? `aime : ${p.likes.join(', ')}` : null,
      p.dislikes.length ? `n'aime pas : ${p.dislikes.join(', ')}` : null,
      p.notes ? `note : ${p.notes}` : null,
    ].filter(Boolean);
    lines.push(`- ${p.firstName} (id ${p.personId}) : ${bits.join(' ; ')}`);
  }
  if (ctx.facts.length) {
    lines.push('Ce que l’on sait du foyer :');
    for (const f of ctx.facts) lines.push(`- ${f.person ? f.person + ' : ' : ''}${f.text}`);
  }
  const s = ctx.settings;
  const prefs = [
    s.weekdayMaxMinutes ? `en semaine, ${s.weekdayMaxMinutes} min max` : null,
    s.weekendMaxMinutes ? `le week-end, ${s.weekendMaxMinutes} min max` : null,
    s.plannedLeftovers ? 'aime prévoir des restes' : null,
    s.plannerInstructions ? `consignes : ${s.plannerInstructions}` : null,
  ].filter(Boolean);
  if (prefs.length) lines.push(`Préférences : ${prefs.join(' ; ')}.`);
  if (ctx.weeklyBudgetCents) lines.push(`Budget courses hebdomadaire : ${(ctx.weeklyBudgetCents / 100).toFixed(2)} €.`);
  return lines.join('\n');
}
