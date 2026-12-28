-- =============================================================================
-- Courses : prix de caisse réaliste, promotions équivalentes, ajouts idempotents.
-- =============================================================================

-- Informations d'achat d'une ligne « menu » (PurchaseInfo, modules/shopping/purchase.ts) :
-- produits équivalents, produit lié (portion), lien confirmé, poids d'une pièce, besoin compté
-- en pièces. Les alternatives en promotion et les restes sont recalculés à la lecture.
ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS purchase_info jsonb;

-- Ajouts hors ligne rejoués (file de synchronisation du front) : un même identifiant
-- d'opération n'ajoute qu'une fois à une liste. L'article créé ou complété est retrouvé
-- par item_id (NULL s'il a été supprimé depuis).
CREATE TABLE IF NOT EXISTS shopping_item_ops (
  list_id       uuid NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
  client_op_id  text NOT NULL,
  household_id  uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  item_id       uuid REFERENCES shopping_items(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (list_id, client_op_id)
);
