-- =============================================================================
-- Valeurs nutritionnelles calculées des recettes (module nutrition).
-- =============================================================================

-- Dernier calcul d'après les ingrédients (Nutrition par portion, table de référence puis
-- valeurs du produit Leclerc associé), sa couverture (part du poids des ingrédients chiffrée,
-- 0–1) et sa date. `nutrition_per_serving` reste la valeur affichée : elle reçoit le calcul
-- quand la couverture suffit (≥ 0,7), sauf si une valeur différente du dernier calcul y a été
-- saisie (à la main ou estimée par Gemini à la création), qui est alors conservée.
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS nutrition_computed jsonb;
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS nutrition_coverage numeric;
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS nutrition_computed_at timestamptz;
