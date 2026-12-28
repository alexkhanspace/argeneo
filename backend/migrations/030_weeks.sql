-- =============================================================================
-- Semaine : repas « restes » rattachés au repas cuisiné en plus grande quantité,
-- index de lecture du planning (avis, absences, dépenses d'une semaine).
-- =============================================================================

-- Repas de restes (kind = 'leftovers') : repas d'origine dont on cuisine davantage
-- (ses portions sont augmentées d'autant). NULL = restes sans repas d'origine connu.
ALTER TABLE meals ADD COLUMN IF NOT EXISTS leftovers_of_meal_id uuid REFERENCES meals(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS meals_leftovers_of_idx ON meals (leftovers_of_meal_id) WHERE leftovers_of_meal_id IS NOT NULL;

-- Taux de repas non cuisinés par jour de semaine (planificateur) : repas passés du foyer.
CREATE INDEX IF NOT EXISTS meals_household_status_idx ON meals (household_id, status, date);

-- Avis d'un repas (fiche semaine).
CREATE INDEX IF NOT EXISTS feedback_meal_idx ON feedback (meal_id) WHERE meal_id IS NOT NULL;

-- Absences d'une personne (suppression, contrôle).
CREATE INDEX IF NOT EXISTS absences_person_idx ON absences (person_id);

-- Dépenses rattachées à une semaine de menu (coût réel).
CREATE INDEX IF NOT EXISTS expenses_week_idx ON expenses (week_id) WHERE week_id IS NOT NULL;
