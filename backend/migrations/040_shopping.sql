-- =============================================================================
-- Courses : liste active unique par foyer, régénération depuis le menu (clé de
-- ligne stable, besoin lisible), lien vers les articles récurrents, informations
-- de la dernière génération.
-- =============================================================================

-- Une seule liste active par foyer : les éventuels doublons (données antérieures)
-- sont archivés, la plus récente reste active.
UPDATE shopping_lists l SET status = 'archived', updated_at = now()
 WHERE l.status = 'active'
   AND EXISTS (
     SELECT 1 FROM shopping_lists x
      WHERE x.household_id = l.household_id AND x.status = 'active'
        AND (x.created_at, x.id) > (l.created_at, l.id)
   );
CREATE UNIQUE INDEX IF NOT EXISTS shopping_lists_one_active_uq
  ON shopping_lists (household_id) WHERE status = 'active';

-- Historique des listes : plus récentes d'abord.
CREATE INDEX IF NOT EXISTS shopping_lists_household_created_idx
  ON shopping_lists (household_id, created_at DESC);

-- Dernière génération depuis le menu (ShoppingGenerationInfo, voir shared/api-types.ts).
ALTER TABLE shopping_lists ADD COLUMN IF NOT EXISTS generation_info jsonb;

-- Clé de ligne « menu » (produit ou ingrédient + unité de base) : conserve l'état coché
-- lors d'une régénération.
ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS line_key text;
-- Besoin lisible d'une ligne « menu » (« 750 g nécessaires (250 g au placard) ») ; le
-- nombre de paquets est ajouté à l'affichage (quantityText).
ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS need_text text;
-- Article récurrent à l'origine de la ligne (évite les doublons dans une même liste).
ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS recurring_item_id uuid REFERENCES recurring_items(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS shopping_items_recurring_idx
  ON shopping_items (recurring_item_id) WHERE recurring_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS shopping_items_product_idx
  ON shopping_items (product_id) WHERE product_id IS NOT NULL;
