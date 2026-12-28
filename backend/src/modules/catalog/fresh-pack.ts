import type { BaseUnit, RayonCode } from '@shared/api-types';

/**
 * Produits frais courants, absents ou rares dans les exports Leclerc (vrac, coupe),
 * créés comme produits personnels du foyer par POST /api/catalog/fresh-pack.
 * Prix INDICATIFS (ordre de grandeur d'un hypermarché fin 2026), marqués « à ajuster ».
 * La clé est stable : relancer le pack ne recrée pas un produit déjà présent.
 */
export interface FreshPackItem {
  key: string;
  label: string;
  rayon: RayonCode;
  priceCents: number;
  packQty: number;
  packUnit: BaseUnit;
  packCount?: number;
}

const fl = (key: string, label: string, priceCents: number, packQty: number, packUnit: BaseUnit, packCount?: number): FreshPackItem => ({
  key,
  label,
  rayon: 'fruits_legumes',
  priceCents,
  packQty,
  packUnit,
  packCount,
});

export const FRESH_PACK: FreshPackItem[] = [
  // --- Fruits & légumes ---------------------------------------------------------
  fl('oignon_jaune', 'Oignons jaunes (filet 1 kg)', 199, 1000, 'g'),
  fl('oignon_rouge', 'Oignons rouges (500 g)', 179, 500, 'g'),
  fl('carotte', 'Carottes (sachet 1 kg)', 149, 1000, 'g'),
  fl('pomme_de_terre', 'Pommes de terre (sac 2,5 kg)', 349, 2500, 'g'),
  fl('tomate', 'Tomates rondes (1 kg)', 299, 1000, 'g'),
  fl('tomate_cerise', 'Tomates cerises (barquette 250 g)', 199, 250, 'g'),
  fl('courgette', 'Courgettes (1 kg)', 249, 1000, 'g'),
  fl('aubergine', 'Aubergines (1 kg)', 299, 1000, 'g'),
  fl('poivron', 'Poivrons rouges (lot de 2)', 229, 2, 'piece', 2),
  fl('concombre', 'Concombre (pièce)', 99, 1, 'piece'),
  fl('salade', 'Salade laitue (pièce)', 119, 1, 'piece'),
  fl('brocoli', 'Brocoli (pièce)', 199, 1, 'piece'),
  fl('chou_fleur', 'Chou-fleur (pièce)', 249, 1, 'piece'),
  fl('poireau', 'Poireaux (botte 1 kg)', 249, 1000, 'g'),
  fl('champignon', 'Champignons de Paris (barquette 500 g)', 249, 500, 'g'),
  fl('epinard', 'Épinards frais (sachet 500 g)', 299, 500, 'g'),
  fl('patate_douce', 'Patates douces (1 kg)', 299, 1000, 'g'),
  fl('ail', 'Ail (3 têtes, 150 g)', 199, 150, 'g'),
  fl('echalote', 'Échalotes (filet 500 g)', 249, 500, 'g'),
  fl('citron', 'Citrons jaunes (filet de 4)', 199, 4, 'piece', 4),
  fl('citron_vert', 'Citrons verts (lot de 3)', 169, 3, 'piece', 3),
  fl('avocat', 'Avocats (lot de 2)', 249, 2, 'piece', 2),
  fl('persil', 'Persil frais (bouquet)', 99, 1, 'piece'),
  fl('basilic', 'Basilic frais (pot)', 199, 1, 'piece'),
  fl('pomme', 'Pommes (sachet 1 kg)', 249, 1000, 'g'),
  fl('banane', 'Bananes (1 kg)', 189, 1000, 'g'),
  fl('orange', 'Oranges à jus (filet 2 kg)', 349, 2000, 'g'),
  fl('clementine', 'Clémentines (1 kg)', 299, 1000, 'g'),
  fl('poire', 'Poires (1 kg)', 299, 1000, 'g'),
  // --- Crèmerie ------------------------------------------------------------------
  { key: 'lait_demi_ecreme', label: 'Lait demi-écrémé (1 L)', rayon: 'cremerie', priceCents: 99, packQty: 1000, packUnit: 'ml' },
  { key: 'oeufs_6', label: 'Œufs frais (boîte de 6)', rayon: 'cremerie', priceCents: 179, packQty: 6, packUnit: 'piece', packCount: 6 },
  { key: 'oeufs_12', label: 'Œufs frais (boîte de 12)', rayon: 'cremerie', priceCents: 329, packQty: 12, packUnit: 'piece', packCount: 12 },
  { key: 'beurre_doux', label: 'Beurre doux (plaquette 250 g)', rayon: 'cremerie', priceCents: 249, packQty: 250, packUnit: 'g' },
  { key: 'creme_fraiche', label: 'Crème fraîche épaisse (20 cl)', rayon: 'cremerie', priceCents: 129, packQty: 200, packUnit: 'ml' },
  { key: 'creme_liquide', label: 'Crème liquide entière (20 cl)', rayon: 'cremerie', priceCents: 119, packQty: 200, packUnit: 'ml' },
  { key: 'yaourt_nature', label: 'Yaourts nature (8 × 125 g)', rayon: 'cremerie', priceCents: 159, packQty: 1000, packUnit: 'g', packCount: 8 },
  { key: 'fromage_blanc', label: 'Fromage blanc nature (500 g)', rayon: 'cremerie', priceCents: 159, packQty: 500, packUnit: 'g' },
  // --- Fromages ------------------------------------------------------------------
  { key: 'emmental_rape', label: 'Emmental râpé (200 g)', rayon: 'fromage', priceCents: 199, packQty: 200, packUnit: 'g' },
  { key: 'mozzarella', label: 'Mozzarella (boule 125 g)', rayon: 'fromage', priceCents: 99, packQty: 125, packUnit: 'g' },
  { key: 'parmesan', label: 'Parmesan râpé (100 g)', rayon: 'fromage', priceCents: 249, packQty: 100, packUnit: 'g' },
  { key: 'comte', label: 'Comté (200 g)', rayon: 'fromage', priceCents: 349, packQty: 200, packUnit: 'g' },
  { key: 'chevre_buche', label: 'Bûche de chèvre (180 g)', rayon: 'fromage', priceCents: 229, packQty: 180, packUnit: 'g' },
  // --- Boucherie, volaille ------------------------------------------------------
  { key: 'blanc_poulet', label: 'Blancs de poulet (1 kg)', rayon: 'boucherie', priceCents: 1190, packQty: 1000, packUnit: 'g' },
  { key: 'cuisse_poulet', label: 'Cuisses de poulet (1 kg)', rayon: 'boucherie', priceCents: 549, packQty: 1000, packUnit: 'g' },
  { key: 'poulet_entier', label: 'Poulet entier prêt à cuire (1,3 kg)', rayon: 'boucherie', priceCents: 799, packQty: 1300, packUnit: 'g' },
  { key: 'steak_hache', label: 'Steaks hachés 5 % MG (4 × 100 g)', rayon: 'boucherie', priceCents: 499, packQty: 400, packUnit: 'g', packCount: 4 },
  { key: 'viande_hachee', label: 'Viande hachée de bœuf 5 % MG (500 g)', rayon: 'boucherie', priceCents: 599, packQty: 500, packUnit: 'g' },
  { key: 'boeuf_bourguignon', label: 'Bœuf à bourguignon (1 kg)', rayon: 'boucherie', priceCents: 1290, packQty: 1000, packUnit: 'g' },
  { key: 'cote_porc', label: 'Côtes de porc échine (1 kg)', rayon: 'boucherie', priceCents: 699, packQty: 1000, packUnit: 'g' },
  { key: 'roti_porc', label: 'Rôti de porc (1 kg)', rayon: 'boucherie', priceCents: 899, packQty: 1000, packUnit: 'g' },
  { key: 'saucisse_toulouse', label: 'Saucisses de Toulouse (4 × 100 g)', rayon: 'boucherie', priceCents: 349, packQty: 400, packUnit: 'g', packCount: 4 },
  // --- Poissonnerie --------------------------------------------------------------
  { key: 'saumon_pave', label: 'Pavés de saumon (2 × 125 g)', rayon: 'poissonnerie', priceCents: 549, packQty: 250, packUnit: 'g', packCount: 2 },
  { key: 'cabillaud', label: 'Dos de cabillaud (2 × 125 g)', rayon: 'poissonnerie', priceCents: 699, packQty: 250, packUnit: 'g', packCount: 2 },
  // --- Charcuterie ---------------------------------------------------------------
  { key: 'jambon_blanc', label: 'Jambon blanc (4 tranches, 160 g)', rayon: 'charcuterie_traiteur', priceCents: 229, packQty: 160, packUnit: 'g', packCount: 4 },
  { key: 'lardons', label: 'Lardons fumés (2 × 100 g)', rayon: 'charcuterie_traiteur', priceCents: 189, packQty: 200, packUnit: 'g', packCount: 2 },
  { key: 'pate_feuilletee', label: 'Pâte feuilletée (230 g)', rayon: 'charcuterie_traiteur', priceCents: 129, packQty: 230, packUnit: 'g' },
  // --- Boulangerie ---------------------------------------------------------------
  { key: 'baguette', label: 'Baguette (pièce)', rayon: 'boulangerie', priceCents: 99, packQty: 1, packUnit: 'piece' },
  { key: 'pain_de_mie', label: 'Pain de mie (500 g)', rayon: 'boulangerie', priceCents: 159, packQty: 500, packUnit: 'g' },
];
