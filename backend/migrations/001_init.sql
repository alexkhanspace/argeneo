-- =============================================================================
-- Kourses — schéma initial
-- Conventions : snake_case, uuid (gen_random_uuid) pour les données du foyer,
-- bigserial pour le catalogue. Montants en CENTIMES (int). Dates de menu en
-- `date` (jour local Europe/Paris), horodatages en timestamptz.
-- Toute donnée de foyer porte `household_id` : TOUJOURS filtrer dessus.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- unaccent() n'est pas IMMUTABLE : wrapper pour pouvoir l'indexer.
CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

-- Normalisation de recherche : minuscules + sans accents.
CREATE OR REPLACE FUNCTION f_norm(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT lower(f_unaccent($1)) $$;

-- -----------------------------------------------------------------------------
-- Foyer, comptes, personnes
-- -----------------------------------------------------------------------------
CREATE TABLE households (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text NOT NULL,
  invite_code        text NOT NULL UNIQUE,
  weekly_budget_cents int CHECK (weekly_budget_cents IS NULL OR weekly_budget_cents >= 0),
  price_source       text NOT NULL DEFAULT 'drive' CHECK (price_source IN ('drive','magasin')),
  meal_slots         text[] NOT NULL DEFAULT ARRAY['lunch','dinner'],
  -- HouseholdSettings (voir shared/api-types.ts)
  settings           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id   uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  email          text NOT NULL,
  display_name   text NOT NULL,
  password_hash  text NOT NULL,
  role           text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  token_version  int  NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at  timestamptz
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE INDEX users_household_idx ON users (household_id);

CREATE TABLE persons (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id    uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name            text NOT NULL,
  avatar          text,                 -- emoji
  color           text,                 -- couleur d'accent (hex)
  birth_year      int  CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100),
  sex             text CHECK (sex IS NULL OR sex IN ('f','m','x')),
  weight_kg       numeric(5,1) CHECK (weight_kg IS NULL OR weight_kg > 0),
  height_cm       int  CHECK (height_cm IS NULL OR height_cm > 0),
  activity_level  text NOT NULL DEFAULT 'moderate'
                  CHECK (activity_level IN ('sedentary','light','moderate','active','very_active')),
  sport_notes     text,
  goal            text NOT NULL DEFAULT 'maintain' CHECK (goal IN ('maintain','lose','gain')),
  allergens       text[] NOT NULL DEFAULT '{}',   -- codes AllergenCode
  diets           text[] NOT NULL DEFAULT '{}',   -- codes DietCode
  dislikes        text[] NOT NULL DEFAULT '{}',
  likes           text[] NOT NULL DEFAULT '{}',
  notes           text,
  is_active       boolean NOT NULL DEFAULT true,
  sort_order      int NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX persons_household_idx ON persons (household_id);

-- -----------------------------------------------------------------------------
-- Catalogue Leclerc (global, partagé par tous les foyers)
-- -----------------------------------------------------------------------------
CREATE TABLE products (
  id               bigserial PRIMARY KEY,
  ean              text NOT NULL UNIQUE,
  label            text NOT NULL,
  label_long       text,
  codelec          text,
  family_code      text,                  -- 2 premiers chiffres du codelec
  rayon            text NOT NULL DEFAULT 'autre',  -- RayonCode
  is_food          boolean NOT NULL DEFAULT true,
  pack_qty         numeric,               -- quantité totale en unité de base
  pack_unit        text CHECK (pack_unit IS NULL OR pack_unit IN ('g','ml','piece')),
  pack_count       int,                   -- nombre d'éléments (ex. 6 pour 6X25CL)
  pack_source      text CHECK (pack_source IS NULL OR pack_source IN ('parsed','manual','gemini','off')),
  image_url        text,
  off_image_url    text,
  nutrition        jsonb,                 -- Nutrition pour 100 g/ml
  nutrition_source text CHECK (nutrition_source IS NULL OR nutrition_source IN ('catalog','off')),
  allergens        text[] NOT NULL DEFAULT '{}',
  nutriscore       text,
  off_checked_at   timestamptz,
  search_norm      text GENERATED ALWAYS AS (f_norm(label || ' ' || coalesce(label_long, ''))) STORED,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_search_trgm ON products USING gin (search_norm gin_trgm_ops);
CREATE INDEX products_rayon_idx ON products (rayon);

CREATE TABLE product_offers (
  product_id   bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  source       text NOT NULL CHECK (source IN ('drive','magasin')),
  noart        text,
  price_cents  int NOT NULL CHECK (price_cents >= 0),
  nivactif     smallint,
  available    boolean NOT NULL,          -- nivactif IN (1,2,3) et prix > 0
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, source)
);
CREATE INDEX product_offers_available_idx ON product_offers (source, available);

CREATE TABLE price_history (
  id           bigserial PRIMARY KEY,
  product_id   bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  source       text NOT NULL,
  price_cents  int NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX price_history_product_idx ON price_history (product_id, source, recorded_at);

CREATE TABLE catalog_imports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source         text NOT NULL CHECK (source IN ('drive','magasin')),
  filename       text,
  status         text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','failed')),
  rows_total     int NOT NULL DEFAULT 0,
  rows_imported  int NOT NULL DEFAULT 0,
  rows_skipped   int NOT NULL DEFAULT 0,
  price_changes  int NOT NULL DEFAULT 0,
  error          text,
  imported_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz
);

-- -----------------------------------------------------------------------------
-- Recettes
-- -----------------------------------------------------------------------------
CREATE TABLE recipes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id      uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title             text NOT NULL,
  description       text,
  emoji             text,                       -- visuel de repli
  image_path        text,                       -- relatif à MEDIA_DIR (ex. recipes/<uuid>.png)
  image_source      text CHECK (image_source IS NULL OR image_source IN ('generated','upload')),
  servings          int NOT NULL DEFAULT 4 CHECK (servings > 0),
  prep_minutes      int CHECK (prep_minutes IS NULL OR prep_minutes >= 0),
  cook_minutes      int CHECK (cook_minutes IS NULL OR cook_minutes >= 0),
  difficulty        smallint CHECK (difficulty IS NULL OR difficulty BETWEEN 1 AND 3),
  course            text NOT NULL DEFAULT 'main'
                    CHECK (course IN ('main','starter','dessert','side','breakfast','snack','soup','salad')),
  meal_slots        text[] NOT NULL DEFAULT ARRAY['lunch','dinner'],
  tags              text[] NOT NULL DEFAULT '{}',
  cuisine           text,
  steps             jsonb NOT NULL DEFAULT '[]'::jsonb,   -- RecipeStep[]
  allergens         text[] NOT NULL DEFAULT '{}',          -- AllergenCode[]
  diet_flags        text[] NOT NULL DEFAULT '{}',          -- DietFlag[] (contient porc, viande…)
  origin            text NOT NULL DEFAULT 'family' CHECK (origin IN ('family','gemini','import')),
  source_note       text,
  frequency         text CHECK (frequency IS NULL OR frequency IN ('often','sometimes','rarely')),
  is_favorite       boolean NOT NULL DEFAULT false,
  nutrition_per_serving jsonb,                             -- Nutrition (estimée)
  cost_cents        int,                                   -- coût estimé pour `servings` (cache)
  cost_computed_at  timestamptz,
  archived          boolean NOT NULL DEFAULT false,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recipes_household_idx ON recipes (household_id) WHERE NOT archived;
CREATE INDEX recipes_title_trgm ON recipes USING gin (f_norm(title) gin_trgm_ops);

CREATE TABLE recipe_ingredients (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id        uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  position         int NOT NULL DEFAULT 0,
  name             text NOT NULL,          -- nom normalisé de l'ingrédient (« penne »)
  ingredient_key   text NOT NULL,          -- clé de correspondance (f_norm du nom, singulier)
  display          text,                   -- libellé d'origine (« 200 g de penne »)
  quantity         numeric,
  unit             text,                   -- UnitCode (g, kg, ml, cl, l, piece, cas, cac, …)
  quantity_base    numeric,                -- quantité convertie en base_unit
  base_unit        text CHECK (base_unit IS NULL OR base_unit IN ('g','ml','piece')),
  grams_per_piece  numeric,                -- estimation pour convertir pièce <-> g
  optional         boolean NOT NULL DEFAULT false,
  pantry_staple    boolean NOT NULL DEFAULT false,  -- sel, poivre, huile… (pas ajouté d'office)
  rayon_hint       text,
  note             text
);
CREATE INDEX recipe_ingredients_recipe_idx ON recipe_ingredients (recipe_id);
CREATE INDEX recipe_ingredients_key_idx ON recipe_ingredients (ingredient_key);

-- Mémoire des correspondances ingrédient -> produit Leclerc, par foyer.
CREATE TABLE ingredient_product_links (
  household_id    uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  ingredient_key  text NOT NULL,
  product_id      bigint NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  confirmed       boolean NOT NULL DEFAULT false,
  source          text NOT NULL DEFAULT 'auto' CHECK (source IN ('auto','gemini','user')),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, ingredient_key)
);

-- -----------------------------------------------------------------------------
-- Planning de la semaine
-- -----------------------------------------------------------------------------
CREATE TABLE weeks (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id      uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  start_date        date NOT NULL,          -- toujours un lundi
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','validated','archived')),
  budget_cents      int,
  notes             text,
  generated_by      text CHECK (generated_by IS NULL OR generated_by IN ('gemini','heuristic','manual')),
  generation_notes  text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (household_id, start_date),
  CHECK (extract(isodow FROM start_date) = 1)
);

CREATE TABLE meals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_id           uuid NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  household_id      uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  date              date NOT NULL,
  slot              text NOT NULL CHECK (slot IN ('breakfast','lunch','dinner')),
  kind              text NOT NULL DEFAULT 'recipe' CHECK (kind IN ('recipe','leftovers','out','free')),
  recipe_id         uuid REFERENCES recipes(id) ON DELETE SET NULL,
  title_override    text,
  guests            int NOT NULL DEFAULT 0 CHECK (guests >= 0),
  servings          numeric,                -- portions calculées (présents × facteur + invités)
  servings_override numeric,
  status            text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','cooked','skipped')),
  skipped_reason    text,
  skipped_action    text CHECK (skipped_action IS NULL OR skipped_action IN ('postponed','cancelled')),
  cooked_at         timestamptz,
  locked            boolean NOT NULL DEFAULT false,
  note              text,
  estimated_cost_cents int,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (week_id, date, slot)
);
CREATE INDEX meals_household_date_idx ON meals (household_id, date);
CREATE INDEX meals_recipe_idx ON meals (recipe_id);

-- Absences : une personne n'est pas là sur une période (tous les repas ou certains).
CREATE TABLE absences (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  person_id     uuid NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  slots         text[] NOT NULL DEFAULT ARRAY['breakfast','lunch','dinner'],
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX absences_household_idx ON absences (household_id, start_date, end_date);

-- Avis après un repas.
CREATE TABLE feedback (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  meal_id       uuid REFERENCES meals(id) ON DELETE SET NULL,
  recipe_id     uuid REFERENCES recipes(id) ON DELETE CASCADE,
  person_id     uuid REFERENCES persons(id) ON DELETE SET NULL,
  user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  rating        smallint NOT NULL CHECK (rating BETWEEN 1 AND 4), -- 1 👎 2 😐 3 👍 4 😍
  comment       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX feedback_recipe_idx ON feedback (recipe_id);

-- -----------------------------------------------------------------------------
-- Mémoire du foyer et historique
-- -----------------------------------------------------------------------------
CREATE TABLE memory_facts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  person_id     uuid REFERENCES persons(id) ON DELETE CASCADE,
  category      text NOT NULL DEFAULT 'preference'
                CHECK (category IN ('preference','habit','constraint','health','kitchen','other')),
  text          text NOT NULL,
  source        text NOT NULL DEFAULT 'user' CHECK (source IN ('user','voice','feedback','gemini','system')),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX memory_facts_household_idx ON memory_facts (household_id) WHERE active;

-- Journal d'activité (historique, statistiques, apprentissage).
CREATE TABLE events (
  id            bigserial PRIMARY KEY,
  household_id  uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  type          text NOT NULL,            -- EventType
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_household_idx ON events (household_id, created_at DESC);

-- Dépenses réelles (ticket de caisse).
CREATE TABLE expenses (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  week_id       uuid REFERENCES weeks(id) ON DELETE SET NULL,
  list_id       uuid,
  date          date NOT NULL,
  amount_cents  int NOT NULL CHECK (amount_cents >= 0),
  store         text NOT NULL DEFAULT 'Leclerc',
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX expenses_household_idx ON expenses (household_id, date);

-- -----------------------------------------------------------------------------
-- Courses
-- -----------------------------------------------------------------------------
CREATE TABLE shopping_lists (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id     uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  week_id          uuid REFERENCES weeks(id) ON DELETE SET NULL,
  title            text NOT NULL,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','archived')),
  generated_at     timestamptz,
  completed_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shopping_lists_household_idx ON shopping_lists (household_id, status);

CREATE TABLE shopping_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  list_id          uuid NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
  household_id     uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  product_id       bigint REFERENCES products(id) ON DELETE SET NULL,
  label            text NOT NULL,
  ingredient_key   text,
  needed_qty       numeric,                 -- besoin total en base_unit (menu)
  base_unit        text CHECK (base_unit IS NULL OR base_unit IN ('g','ml','piece')),
  quantity_text    text,                    -- affichage libre (« 2 boîtes », « 500 g »)
  packages         int NOT NULL DEFAULT 1 CHECK (packages >= 0),
  price_cents      int,                     -- prix d'un conditionnement
  estimated_cents  int,                     -- packages × price_cents
  rayon            text NOT NULL DEFAULT 'autre',
  is_food          boolean NOT NULL DEFAULT true,
  source           text NOT NULL DEFAULT 'manual'
                   CHECK (source IN ('menu','manual','recurring','missing','voice')),
  meal_ids         uuid[] NOT NULL DEFAULT '{}',
  checked          boolean NOT NULL DEFAULT false,
  checked_at       timestamptz,
  note             text,
  position         int NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shopping_items_list_idx ON shopping_items (list_id);

CREATE TABLE recurring_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id     uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  product_id       bigint REFERENCES products(id) ON DELETE SET NULL,
  label            text NOT NULL,
  packages         int NOT NULL DEFAULT 1 CHECK (packages > 0),
  every_n_weeks    int NOT NULL DEFAULT 1 CHECK (every_n_weeks > 0),
  last_added_week  date,
  rayon            text NOT NULL DEFAULT 'autre',
  is_food          boolean NOT NULL DEFAULT false,
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recurring_items_household_idx ON recurring_items (household_id);

-- Placard / frigo / congélateur, avec DLC.
CREATE TABLE pantry_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id     uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  product_id       bigint REFERENCES products(id) ON DELETE SET NULL,
  ingredient_key   text,
  label            text NOT NULL,
  quantity         numeric,
  unit             text,
  quantity_base    numeric,
  base_unit        text CHECK (base_unit IS NULL OR base_unit IN ('g','ml','piece')),
  location         text NOT NULL DEFAULT 'frigo' CHECK (location IN ('frigo','congelateur','placard')),
  expiry_date      date,
  expiry_kind      text CHECK (expiry_kind IS NULL OR expiry_kind IN ('dlc','ddm')),
  added_via        text NOT NULL DEFAULT 'manual'
                   CHECK (added_via IN ('manual','voice','skipped_meal','shopping')),
  status           text NOT NULL DEFAULT 'available' CHECK (status IN ('available','used','thrown')),
  consumed_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pantry_items_household_idx ON pantry_items (household_id, status, expiry_date);

-- Commandes vocales (traçabilité / historique).
CREATE TABLE voice_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id  uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  transcript    text,
  interpretation jsonb,
  status        text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','confirmed','rejected','failed')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX voice_logs_household_idx ON voice_logs (household_id, created_at DESC);
