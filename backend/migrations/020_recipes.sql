-- =============================================================================
-- Recettes : recherche par ingrédient, rapprochements ingrédient -> produit.
-- =============================================================================

-- Recherche des recettes par nom d'ingrédient (GET /api/recipes?q=…).
CREATE INDEX IF NOT EXISTS recipe_ingredients_name_trgm ON recipe_ingredients USING gin (f_norm(name) gin_trgm_ops);

-- Contrôle des doublons de titre (pack de démarrage) et tri alphabétique.
CREATE INDEX IF NOT EXISTS recipes_household_title_idx ON recipes (household_id, f_norm(title));

-- Statistiques « cuisinée N fois » : repas cuisinés d'une recette.
CREATE INDEX IF NOT EXISTS meals_recipe_cooked_idx ON meals (recipe_id, date) WHERE status = 'cooked';

-- Ingrédients sans produit correspondant dans le catalogue (recherche déjà faite) :
-- évite de relancer la recherche à chaque affichage. Une entrée est ignorée dès
-- qu'un import du catalogue ou un produit personnel du foyer est plus récent.
CREATE TABLE IF NOT EXISTS ingredient_match_misses (
  household_id    uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  ingredient_key  text NOT NULL,
  checked_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, ingredient_key)
);
