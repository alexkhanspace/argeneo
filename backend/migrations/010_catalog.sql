-- =============================================================================
-- Catalogue : produits personnels du foyer, offres manuelles, suivi des imports.
-- =============================================================================

-- Produits personnels : household_id NULL = catalogue Leclerc (partagé),
-- sinon visible uniquement par ce foyer (EAN synthétique « perso-<uuid> »).
ALTER TABLE products ADD COLUMN household_id uuid REFERENCES households(id) ON DELETE CASCADE;
-- Clé stable d'un produit créé par un pack (ex. « fresh:oignon_jaune »), unique par foyer.
ALTER TABLE products ADD COLUMN custom_key text;
-- Rayon corrigé à la main : un ré-import ne l'écrase pas.
ALTER TABLE products ADD COLUMN rayon_manual boolean NOT NULL DEFAULT false;

CREATE INDEX products_household_idx ON products (household_id) WHERE household_id IS NOT NULL;
-- Libellé de tri et de classement : normalisé (f_norm), sans les préfixes techniques
-- des exports (« #AGD », « #DC », « > », « MR, », ponctuation de tête).
ALTER TABLE products ADD COLUMN sort_label text
  GENERATED ALWAYS AS (regexp_replace(f_norm(label), '^((#[a-z0-9]+|mr,|[^a-z0-9]+)[ .,]*)+', '')) STORED;
-- Parcours alphabétique du catalogue (sans mots-clés) sans trier 200 000 lignes.
CREATE INDEX products_sort_label_idx ON products (sort_label, id);
CREATE UNIQUE INDEX products_custom_key_uq ON products (household_id, custom_key) WHERE custom_key IS NOT NULL;

-- Offres : source « manual » (prix saisi par le foyer pour un produit personnel).
ALTER TABLE product_offers DROP CONSTRAINT IF EXISTS product_offers_source_check;
ALTER TABLE product_offers ADD CONSTRAINT product_offers_source_check
  CHECK (source IN ('drive', 'magasin', 'manual'));
-- Prix indicatif (pack de produits frais) à ajuster par le foyer.
ALTER TABLE product_offers ADD COLUMN price_is_estimate boolean NOT NULL DEFAULT false;
-- Dernier import ayant vu cette offre : les offres absentes d'un nouvel import passent indisponibles.
ALTER TABLE product_offers ADD COLUMN last_import_id uuid;
CREATE INDEX product_offers_source_import_idx ON product_offers (source, last_import_id);

-- Imports : compteurs complémentaires + battement de cœur (détection d'un import interrompu).
ALTER TABLE catalog_imports
  ADD COLUMN new_products     int NOT NULL DEFAULT 0,
  ADD COLUMN retired_offers   int NOT NULL DEFAULT 0,
  ADD COLUMN unavailable_rows int NOT NULL DEFAULT 0,
  ADD COLUMN heartbeat_at     timestamptz NOT NULL DEFAULT now();
-- Un seul import en cours à la fois.
CREATE UNIQUE INDEX catalog_imports_one_running ON catalog_imports ((status)) WHERE status = 'running';
CREATE INDEX catalog_imports_started_idx ON catalog_imports (started_at DESC);
