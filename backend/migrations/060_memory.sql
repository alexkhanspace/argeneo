-- =============================================================================
-- Mémoire du foyer, historique, statistiques, dépenses.
-- =============================================================================

-- Historique : pagination par id décroissant (GET /api/history?before=…), éventuellement
-- filtrée par type d'événement.
CREATE INDEX IF NOT EXISTS events_household_id_idx ON events (household_id, id DESC);
CREATE INDEX IF NOT EXISTS events_household_type_idx ON events (household_id, type, id DESC);

-- Faits : liste complète du foyer (actifs et désactivés), plus récents d'abord.
CREATE INDEX IF NOT EXISTS memory_facts_household_created_idx ON memory_facts (household_id, created_at DESC);

-- Propositions de faits écartées par le foyer (refusées ou faits supprimés) : elles ne
-- sont plus reproposées par POST /api/memory/suggest. `text_norm` = texte normalisé
-- (minuscules, sans accents ni ponctuation).
CREATE TABLE IF NOT EXISTS memory_suggestion_dismissals (
  household_id  uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  text_norm     text NOT NULL,
  text          text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, text_norm)
);

-- Dépenses : auteur de la saisie, rattachement à une semaine de menu (statistiques)
-- et à une liste terminée (une dépense par liste, contrôlé par createExpense).
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS expenses_list_idx ON expenses (household_id, list_id) WHERE list_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS expenses_week_idx ON expenses (week_id) WHERE week_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS expenses_household_created_idx ON expenses (household_id, created_at DESC);

-- Statistiques : articles cochés des listes terminées, placard utilisé / jeté.
CREATE INDEX IF NOT EXISTS shopping_lists_household_completed_idx
  ON shopping_lists (household_id, completed_at) WHERE status = 'done';
CREATE INDEX IF NOT EXISTS pantry_items_household_consumed_idx
  ON pantry_items (household_id, consumed_at) WHERE status IN ('used', 'thrown');
