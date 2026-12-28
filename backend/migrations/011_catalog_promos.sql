-- =============================================================================
-- Catalogue : export unifié Leclerc (drive + magasin dans un seul fichier, Excel ou
-- CSV) et promotions par offre.
-- =============================================================================

-- Offres : statut brut de l'export + promotion calculée à l'import (voir modules/catalog/promo.ts).
ALTER TABLE product_offers
  ADD COLUMN statut              smallint,
  -- Mécanique principale : price_cut | instant_discount | loyalty | highlight | other
  ADD COLUMN promo_kind          text CHECK (promo_kind IS NULL OR promo_kind IN ('price_cut', 'instant_discount', 'loyalty', 'highlight', 'other')),
  ADD COLUMN promo_type          text,      -- « BAISSE DE PRIX + REMISE IMMEDIATE » (brut)
  ADD COLUMN promo_label         text,      -- libellé de l'opération
  ADD COLUMN promo_code          text,      -- code de l'opération (« 26G211G »)
  ADD COLUMN promo_start         date,
  ADD COLUMN promo_end           date,
  ADD COLUMN promo_regular_cents int CHECK (promo_regular_cents IS NULL OR promo_regular_cents >= 0),  -- prix habituel
  ADD COLUMN promo_pct           numeric,   -- remise affichée en % (calculée)
  ADD COLUMN promo_price_cents   int,       -- prix unitaire payé avec la remise immédiate
  ADD COLUMN promo_min_qty       smallint,  -- articles à acheter pour la remise (« / 2 UVC »)
  ADD COLUMN promo_ticket_cents  int,       -- montant crédité sur la carte (« TEL: 1.20 Eur. »)
  ADD COLUMN promo_benefit       text;      -- colonne « avantage » brute

-- Promotions des offres disponibles (liste des promos actives, filtre promo=true, statistiques).
CREATE INDEX product_offers_promo_idx ON product_offers (product_id, source, promo_end)
  WHERE promo_kind IS NOT NULL AND available;

-- Imports : source « unified » (export contenant les deux sources) + sources réellement présentes.
ALTER TABLE catalog_imports DROP CONSTRAINT IF EXISTS catalog_imports_source_check;
ALTER TABLE catalog_imports ADD CONSTRAINT catalog_imports_source_check
  CHECK (source IN ('drive', 'magasin', 'unified'));
ALTER TABLE catalog_imports ADD COLUMN sources text[];
UPDATE catalog_imports SET sources = ARRAY[source] WHERE status = 'done' AND sources IS NULL;
