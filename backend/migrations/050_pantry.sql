-- =============================================================================
-- Placard / DLC : index des recherches par ingrédient (déduction de la liste de
-- courses, recettes qui utilisent ce qui va périmer) et du bilan mensuel.
-- =============================================================================

CREATE INDEX IF NOT EXISTS pantry_items_key_idx
  ON pantry_items (household_id, ingredient_key) WHERE status = 'available';

CREATE INDEX IF NOT EXISTS pantry_items_consumed_idx
  ON pantry_items (household_id, consumed_at) WHERE consumed_at IS NOT NULL;
