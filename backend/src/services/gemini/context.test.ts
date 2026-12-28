import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestClient, type TestContext } from '../../test/helpers';
import { buildHouseholdContext, contextToPrompt, type HouseholdPromptContext } from './context';

describe('contextToPrompt', () => {
  const base: HouseholdPromptContext = {
    today: '2026-12-31',
    persons: [
      {
        personId: '11111111-1111-4111-8111-111111111111',
        firstName: 'Léa',
        age: 34,
        sex: 'f',
        activity: 'light',
        goal: 'lose',
        allergens: ['Arachides'],
        diets: ['Végétarien'],
        likes: ['gratins'],
        dislikes: ['céleri'],
        notes: null,
      },
      {
        personId: '22222222-2222-4222-8222-222222222222',
        firstName: 'Tom',
        age: null,
        sex: null,
        activity: 'moderate',
        goal: 'maintain',
        allergens: [],
        diets: [],
        likes: [],
        dislikes: [],
        notes: 'mange à la cantine',
      },
    ],
    facts: [{ text: 'Pas de poisson le lundi', person: null, category: 'habit' }],
    settings: { weekdayMaxMinutes: 30, plannedLeftovers: true },
    weeklyBudgetCents: 12000,
    mealSlots: ['lunch', 'dinner'],
  };

  it('rend un contexte français lisible (jour de la semaine, libellés, budget)', () => {
    const text = contextToPrompt(base);
    expect(text).toContain('Date du jour : 2026-12-31.');
    expect(text).toContain('Nous sommes le jeudi 31 décembre 2026.');
    expect(text).toContain('Foyer de 2 personne(s) :');
    expect(text).toContain(
      "- Léa (id 11111111-1111-4111-8111-111111111111) : 34 ans ; femme ; activité : peu actif ; objectif : perdre du poids ; ALLERGIES : Arachides ; régime : Végétarien ; aime : gratins ; n'aime pas : céleri",
    );
    expect(text).toContain('- Tom (id 22222222-2222-4222-8222-222222222222) : activité : actif ; note : mange à la cantine');
    expect(text).toContain('- Pas de poisson le lundi');
    expect(text).toContain('Préférences : en semaine, 30 min max ; aime prévoir des restes.');
    expect(text).toContain('Budget courses hebdomadaire : 120.00 €.');
  });
});

describe('buildHouseholdContext', () => {
  let ctx: TestContext;
  let owner: TestClient;
  beforeAll(async () => {
    ctx = await createTestContext();
    owner = await ctx.signupOwner();
  });
  afterAll(async () => {
    await ctx.close();
  });

  it('ne garde que les prénoms des personnes actives du foyer (et pas celles des autres foyers)', async () => {
    const hid = owner.me.household.id;
    const other = await ctx.db.one<{ id: string }>(`INSERT INTO households (name, invite_code) VALUES ('Voisins', 'VOISIN01') RETURNING id`);
    await ctx.db.exec(`INSERT INTO persons (household_id, name) VALUES ($1, 'Voisine Dupont')`, [other.id]);
    await ctx.db.exec(
      `INSERT INTO persons (household_id, name, birth_year, sex, activity_level, goal, allergens, diets, sort_order, is_active)
       VALUES ($1, 'Léa Martin', 1992, 'f', 'active', 'gain', '{lait}', '{vegetarien}', 0, true),
              ($1, 'Paul Martin', 1990, 'm', 'sedentary', 'maintain', '{}', '{}', 1, false)`,
      [hid],
    );
    const lea = await ctx.db.one<{ id: string }>("SELECT id FROM persons WHERE household_id = $1 AND name = 'Léa Martin'", [hid]);
    await ctx.db.exec(`INSERT INTO memory_facts (household_id, person_id, category, text) VALUES ($1, $2, 'preference', 'Adore les lasagnes')`, [
      hid,
      lea.id,
    ]);

    const c = await buildHouseholdContext(ctx.db, hid);
    expect(c.persons).toHaveLength(1);
    expect(c.persons[0]).toMatchObject({ personId: lea.id, firstName: 'Léa', sex: 'f', allergens: ['Lait'], diets: ['Végétarien'] });
    expect(c.facts).toEqual([{ text: 'Adore les lasagnes', person: 'Léa', category: 'preference' }]);
    const prompt = contextToPrompt(c);
    expect(prompt).not.toContain('Martin');
    expect(prompt).not.toContain('@');
    expect(prompt).toContain('activité : sportif ; objectif : prendre du muscle');
    expect(prompt).not.toContain('Voisine');
  });
});
