import type { UnitCode } from '@shared/api-types';

/**
 * Table de référence NUTRITION des ingrédients courants de la cuisine familiale française.
 *
 * Valeurs moyennes pour 100 g de partie comestible, produit tel qu'il entre dans la recette
 * (cru, sec, ou égoutté pour les conserves), arrondies et cohérentes avec les tables de
 * composition usuelles (type Ciqual) : énergie (kcal), protéines, glucides dont sucres,
 * lipides dont acides gras saturés, fibres, sel (g).
 *
 * Correspondance : `aliases` = noms courants, normalisés au chargement comme les clés
 * d'ingrédients (keyOf : minuscules, sans accents ni articles, au singulier) et reconnus en
 * PRÉFIXE de mots de la clé (« lardon » couvre « lardon fume ») ; la correspondance la plus
 * longue gagne (« pomme de terre » avant « pomme », « noix de muscade » avant « noix »).
 * `exact` : reconnus seulement à l'identique (« pate » = pâtes, pas « pâte de curry »).
 * `variants` : précisions lues dans la clé (« lait entier », « crème légère », « bœuf haché 5 % »).
 *
 * Conversions (voir compute.ts) :
 *   - `density` : grammes par millilitre (cuillères, cl…) — défaut 1 ;
 *   - `edible` : part comestible d'une PIÈCE (épluchures, noyau, coquille) ; `edibleAll` :
 *     appliquée aussi aux poids (viandes avec os, moules en coquille) ;
 *   - `unitGrams` : poids d'un conditionnement ou d'un élément (boîte de thon égoutté, tranche) ;
 *   - `retention` : part réellement consommée (gros sel de l'eau de cuisson, huile de friture) ;
 *   - `minor` : quantité négligeable quand elle n'est pas précisée (sel, épices, herbes) ;
 *   - `water` : eau, sans apport, exclue de la couverture ;
 *   - `liquid` : valeurs pour 100 ml quand l'ingrédient est mesuré en volume (bouillon prêt).
 */

/** [kcal, protéines, glucides, dont sucres, lipides, dont saturés, fibres, sel] pour 100 g. */
export type NutrientVector = readonly [number, number, number, number, number, number, number, number];

export interface NutritionEntry {
  id: string;
  label: string;
  n: NutrientVector;
  aliases: readonly string[];
  exact?: readonly string[];
  /** [motif testé sur la clé complète, id de l'entrée à utiliser] — le premier qui correspond l'emporte. */
  variants?: readonly (readonly [RegExp, string])[];
  density?: number;
  edible?: number;
  edibleAll?: boolean;
  unitGrams?: Partial<Record<UnitCode, number>>;
  retention?: number;
  minor?: boolean;
  water?: boolean;
  liquid?: NutrientVector;
  /** Valeur énergétique non déduite des macronutriments (alcool, acide acétique) : contrôle de cohérence ignoré. */
  noEnergyCheck?: boolean;
}

type Opts = Omit<NutritionEntry, 'id' | 'label' | 'n' | 'aliases'>;

function e(id: string, label: string, n: NutrientVector, aliases: readonly string[], opts: Opts = {}): NutritionEntry {
  return { id, label, n, aliases, ...opts };
}

const FRESH = /\bfrai(s|che|ches)\b/;
const COOKED_PULSE = /\b(cuite?s?|conserve|boite|bocal|precuite?s?)\b/;
const DRY_PULSE = /\b(sec|seche|seches|secs)\b/;

export const NUTRITION_ENTRIES: readonly NutritionEntry[] = [
  // ===========================================================================
  // Féculents, céréales, pains, pâtes à tarte (crus / secs)
  // ===========================================================================
  e('pates_seches', 'Pâtes sèches', [357, 12.5, 71, 3.5, 1.5, 0.3, 3, 0.01], [
    'spaghetti', 'penne', 'tagliatelle', 'fusilli', 'farfalle', 'macaroni', 'coquillette', 'linguine', 'rigatoni',
    'torsade', 'conchiglie', 'orecchiette', 'pappardelle', 'papardelle', 'capellini', 'vermicelle', 'cannelloni',
    'lasagne', 'feuille de lasagne', 'plaque de lasagne', 'tortiglioni', 'pate seche', 'pate complete', 'pate courte',
    'pate longue', 'pate alimentaire', 'pate italienne', 'pate au ble complet',
  ], { exact: ['pate'], variants: [[FRESH, 'pates_fraiches']], density: 0.5 }),
  e('pates_fraiches', 'Pâtes fraîches', [280, 11, 53, 2, 2.5, 0.6, 2.3, 0.05], ['pate fraiche', 'tagliatelle fraiche', 'pate fraiche aux oeufs']),
  e('gnocchi', 'Gnocchis', [160, 4, 33, 1, 0.8, 0.2, 2, 1], ['gnocchi']),
  e('ravioli', 'Raviolis frais', [250, 10, 36, 2, 7, 3, 2, 1], ['ravioli', 'tortellini', 'ravioles', 'raviole']),
  e('nouilles', 'Nouilles de blé', [360, 13, 70, 2.5, 2.5, 0.6, 3, 0.2], ['nouille', 'nouille chinoise', 'nouille aux oeufs', 'nouille udon', 'ramen']),
  e('nouilles_riz', 'Nouilles de riz', [360, 6, 80, 0.5, 0.6, 0.2, 1.5, 0.05], ['nouille de riz', 'vermicelle de riz', 'galette de riz']),
  e('riz', 'Riz blanc', [355, 7.5, 78, 0.3, 0.7, 0.2, 1.3, 0.01], ['riz', 'riz long', 'riz basmati', 'riz thai', 'riz rond', 'riz arborio', 'riz a risotto', 'riz carnaroli'], {
    variants: [[/\b(complet|brun|semi-complet|sauvage|rouge|noir)\b/, 'riz_complet']],
    density: 0.85,
  }),
  e('riz_complet', 'Riz complet', [350, 8, 73, 0.7, 2.5, 0.6, 3.5, 0.01], ['riz complet', 'riz brun', 'riz sauvage'], { density: 0.85 }),
  e('semoule', 'Semoule de blé', [360, 12.5, 72, 1.5, 1.5, 0.3, 3.5, 0.01], ['semoule', 'couscous', 'semoule de ble', 'graine de couscous'], { density: 0.75 }),
  e('boulgour', 'Boulgour', [350, 12, 69, 0.5, 1.5, 0.3, 8, 0.02], ['boulgour', 'bulgur', 'ble precuit', 'ebly'], { density: 0.8 }),
  e('quinoa', 'Quinoa', [370, 14, 62, 2, 6, 0.7, 7, 0.01], ['quinoa'], { density: 0.8 }),
  e('polenta', 'Polenta', [360, 8, 76, 1, 1.5, 0.2, 3, 0.01], ['polenta', 'semoule de mais'], { density: 0.75 }),
  e('pomme_de_terre', 'Pomme de terre', [80, 2, 17, 0.8, 0.1, 0, 1.8, 0.01], ['pomme de terre', 'patate', 'pomme de terre grenaille', 'grenaille', 'ratte', 'puree de pomme de terre'], { edible: 0.85 }),
  e('patate_douce', 'Patate douce', [86, 1.6, 18, 5, 0.1, 0, 3, 0.1], ['patate douce'], { edible: 0.85 }),
  e('frites', 'Frites surgelées', [150, 2.5, 24, 0.5, 5, 0.6, 2.5, 0.1], ['frite', 'pomme frite', 'potatoes', 'pomme noisette']),
  e('puree_flocons', 'Purée en flocons', [350, 8, 76, 3, 0.6, 0.2, 6, 0.4], ['flocon de pomme de terre', 'puree en flocon', 'puree mousline'], { density: 0.35 }),
  e('lentilles', 'Lentilles sèches', [335, 24, 50, 2, 1.5, 0.2, 11, 0.02], ['lentille', 'lentille corail', 'lentille verte', 'lentille du puy', 'lentille beluga', 'lentille blonde'], {
    variants: [[COOKED_PULSE, 'lentilles_cuites']],
    density: 0.85,
  }),
  e('lentilles_cuites', 'Lentilles cuites', [115, 9, 16, 0.5, 0.5, 0.1, 4.5, 0.3], ['lentille cuite', 'lentille en conserve'], { unitGrams: { boite: 265 } }),
  e('pois_chiches', 'Pois chiches (conserve, égouttés)', [120, 7, 15, 0.5, 2.5, 0.3, 5, 0.6], ['pois chiche'], {
    variants: [[DRY_PULSE, 'pois_chiches_secs']],
    unitGrams: { boite: 250 },
  }),
  e('pois_chiches_secs', 'Pois chiches secs', [340, 19, 46, 3, 6, 0.6, 15, 0.05], ['pois chiche sec'], { density: 0.8 }),
  e('haricots_rouges', 'Haricots rouges (conserve, égouttés)', [105, 7.5, 13.5, 0.5, 0.5, 0.1, 6.5, 0.5], ['haricot rouge', 'haricot noir', 'haricot kidney'], {
    variants: [[DRY_PULSE, 'haricots_secs']],
    unitGrams: { boite: 250 },
  }),
  e('haricots_blancs', 'Haricots blancs (conserve, égouttés)', [105, 7, 14, 0.5, 0.6, 0.1, 7, 0.5], ['haricot blanc', 'lingot', 'haricot coco', 'haricot tarbais', 'mogette', 'haricot lingot'], {
    variants: [[DRY_PULSE, 'haricots_secs']],
    unitGrams: { boite: 250 },
  }),
  e('haricots_secs', 'Haricots secs', [320, 22, 47, 2.5, 1.2, 0.2, 16, 0.05], ['haricot sec'], { density: 0.8 }),
  e('flageolets', 'Flageolets (conserve, égouttés)', [100, 7, 13, 0.5, 0.6, 0.1, 6.5, 0.5], ['flageolet', 'feve', 'feverole'], { unitGrams: { boite: 250 } }),
  e('pois_casses', 'Pois cassés secs', [335, 22, 50, 3, 1.5, 0.2, 15, 0.05], ['pois casse'], { density: 0.85 }),
  e('farine', 'Farine de blé', [350, 10.5, 73, 1.2, 1.2, 0.2, 3, 0.01], ['farine', 'farine de ble', 'farine t45', 'farine t55', 'farine t65', 'farine fluide', 'farine de mais'], {
    variants: [[/\b(complete|t80|t110|t150|sarrasin|seigle|epeautre|ble noir)\b/, 'farine_complete']],
    density: 0.55,
  }),
  e('farine_complete', 'Farine complète ou de sarrasin', [340, 12, 64, 1, 2, 0.4, 10, 0.01], ['farine complete', 'farine de sarrasin', 'farine de seigle', 'farine de ble noir'], { density: 0.55 }),
  e('fecule', 'Fécule, maïzena', [360, 0.3, 88, 0, 0.1, 0, 1, 0.01], ['maizena', 'fecule', 'fecule de mais', 'fecule de pomme de terre', 'amidon', 'amidon de mais'], { density: 0.6 }),
  e('chapelure', 'Chapelure', [380, 12, 72, 5, 4.5, 1, 4.5, 1.5], ['chapelure', 'panure', 'chapelure panko', 'panko'], { density: 0.45 }),
  e('flocons_avoine', "Flocons d'avoine", [370, 13, 59, 1, 7, 1.3, 10, 0.02], ["flocon d'avoine", 'avoine', 'son d avoine', "son d'avoine"], { density: 0.4 }),
  e('muesli', 'Muesli, granola', [370, 9, 63, 22, 7, 1.5, 7, 0.1], ['muesli', 'granola'], { density: 0.4 }),
  e('corn_flakes', 'Céréales du petit-déjeuner', [380, 7, 84, 8, 0.9, 0.2, 3, 1.1], ['cereale', 'corn flake', 'cornflake', 'petale de mais'], { density: 0.15 }),
  e('pain', 'Pain (baguette, campagne)', [270, 9, 55, 2.5, 1.2, 0.3, 3, 1.3], ['pain', 'baguette', 'pain de campagne', 'pain rassis', 'pain blanc', 'boule de pain', 'flute', 'ficelle', 'pain grille', 'croutons', 'crouton'], {
    variants: [[/\b(complet|cereale|seigle|son)\b/, 'pain_complet']],
    unitGrams: { tranche: 35 },
  }),
  e('pain_mie', 'Pain de mie', [270, 8.5, 48, 5, 4.5, 0.8, 3, 1.2], ['pain de mie', 'pain toast', 'pain sandwich'], { unitGrams: { tranche: 25 } }),
  e('pain_complet', 'Pain complet ou aux céréales', [245, 9, 43, 3, 3, 0.5, 7, 1.1], ['pain complet', 'pain aux cereale', 'pain de seigle', 'pain au son'], { unitGrams: { tranche: 35 } }),
  e('pain_burger', 'Pain à burger, pita', [280, 9, 50, 6, 4.5, 0.8, 2.5, 1.1], ['pain burger', 'pain hamburger', 'pain a hamburger', 'pain pour hamburger', 'bun', 'pain pita', 'pita', 'pain a hot dog', 'pain hot dog', 'pain naan', 'naan']),
  e('tortilla', 'Tortilla, wrap', [310, 8.5, 52, 2.5, 7, 2.5, 3, 1.3], ['tortilla', 'wrap', 'galette de ble', 'galette de mais', 'taco']),
  e('galette_sarrasin', 'Galette de sarrasin', [190, 7, 37, 0.5, 1.2, 0.3, 4, 1.2], ['galette', 'galette de sarrasin', 'galette de ble noir', 'galette bretonne'], { unitGrams: { piece: 60 } }),
  e('pate_brisee', 'Pâte brisée', [410, 5.5, 45, 1.5, 23, 10, 2, 1], ['pate brisee', 'pate a tarte', 'fond de tarte', 'pate a quiche', 'pate pur beurre']),
  e('pate_feuilletee', 'Pâte feuilletée', [400, 5.5, 38, 1.5, 25, 12, 2, 0.9], ['pate feuilletee', 'pate feuillete']),
  e('pate_sablee', 'Pâte sablée', [460, 6, 55, 18, 23, 12, 2, 0.6], ['pate sablee', 'pate sucree']),
  e('pate_pizza', 'Pâte à pizza', [270, 7.5, 45, 2.5, 6, 0.8, 2.5, 1.2], ['pate a pizza', 'pate a pain', 'pate a focaccia']),
  e('feuille_brick', 'Feuille de brick', [300, 7, 63, 1, 2, 0.4, 2, 1.2], ['feuille de brick', 'brick', 'feuille de filo', 'pate filo'], { unitGrams: { piece: 10 } }),
  e('biscotte', 'Biscotte', [410, 11, 73, 6, 7, 1, 4, 1.2], ['biscotte', 'pain suedois', 'cracotte']),
  e('croissant', 'Croissant, viennoiserie', [420, 8, 45, 10, 22, 14, 2, 1], ['croissant', 'pain au chocolat', 'chocolatine', 'viennoiserie']),
  e('brioche', 'Brioche, pain au lait', [360, 8, 50, 13, 13, 7, 2, 0.9], ['brioche', 'pain au lait', 'pain brioche'], { unitGrams: { tranche: 30 } }),
  e('crepe', 'Crêpe (prête)', [215, 6.5, 32, 6, 6.5, 2.5, 1.5, 0.5], ['crepe', 'pancake', 'blini']),
  e('biscuits', 'Biscuits secs', [450, 7, 75, 25, 13, 7, 2.5, 0.9], ['biscuit', 'petit beurre', 'speculoos', 'sable', 'cookie', 'gaufrette', 'biscuit sec']),
  e('boudoir', 'Biscuits à la cuillère', [390, 8, 80, 50, 3, 1, 1, 0.3], ['boudoir', 'biscuit a la cuillere', 'biscuit cuillere']),

  // ===========================================================================
  // Légumes (crus), aromates, conserves de légumes
  // ===========================================================================
  e('carotte', 'Carotte', [36, 0.8, 7, 5, 0.3, 0.1, 2.5, 0.1], ['carotte', 'carotte rapee'], { edible: 0.9 }),
  e('oignon', 'Oignon', [40, 1.2, 7.5, 5, 0.2, 0, 1.8, 0.01], ['oignon', 'oignon jaune', 'oignon rouge', 'oignon blanc', 'oignon nouveau', 'ciboule', 'cebette', 'oignon grelot'], { edible: 0.9 }),
  e('echalote', 'Échalote', [70, 2.5, 14, 7, 0.2, 0, 2.5, 0.02], ['echalote', 'echalion'], { edible: 0.9 }),
  e('ail', 'Ail', [130, 6, 25, 1.5, 0.5, 0.1, 4.5, 0.04], ['ail', "gousse d'ail", 'ail rose', 'ail semoule', 'ail en poudre'], { edible: 0.9, minor: true, density: 0.6 }),
  e('tomate', 'Tomate', [19, 0.8, 3, 2.8, 0.3, 0.1, 1.2, 0.01], ['tomate', 'tomate grappe', 'tomate coeur de boeuf', 'tomate ronde', 'tomate allongee', 'tomate roma'], { edible: 0.95 }),
  e('tomate_cerise', 'Tomate cerise', [23, 0.9, 3.5, 3, 0.3, 0.1, 1.5, 0.01], ['tomate cerise', 'tomate cocktail']),
  e('tomates_conserve', 'Tomates concassées ou pelées (conserve)', [25, 1.2, 4, 3.5, 0.2, 0, 1.2, 0.3], [
    'tomate concassee', 'tomate pelee', 'tomate en conserve', 'tomate en boite', 'pulpe de tomate', 'coulis de tomate', 'passata',
    'puree de tomate', 'tomate en de', 'tomate entiere pelee', 'chair de tomate',
  ], { unitGrams: { boite: 400 } }),
  e('sauce_tomate', 'Sauce tomate cuisinée', [50, 1.5, 7, 5.5, 1.5, 0.2, 1.5, 0.9], ['sauce tomate', 'sauce tomate cuisinee', 'sauce napolitaine', 'sauce bolognaise', 'sauce arrabbiata', 'sauce pour pate'], { unitGrams: { pot: 400 } }),
  e('concentre_tomate', 'Concentré de tomate', [85, 4.5, 14, 11, 0.5, 0.1, 4, 0.3], ['concentre de tomate', 'double concentre de tomate', 'triple concentre de tomate'], { density: 1.1, unitGrams: { boite: 70 } }),
  e('tomate_sechee', 'Tomates séchées', [210, 5, 13, 10, 15, 2, 6, 2], ['tomate sechee', 'tomate confite']),
  e('courgette', 'Courgette', [16, 1.3, 2, 1.8, 0.3, 0.1, 1.2, 0.01], ['courgette', 'courgette jaune', 'courgette ronde'], { edible: 0.95 }),
  e('aubergine', 'Aubergine', [22, 1, 3, 2.5, 0.2, 0, 2.5, 0.01], ['aubergine'], { edible: 0.95 }),
  e('poivron', 'Poivron', [28, 1, 5, 4.5, 0.3, 0, 1.8, 0.01], ['poivron', 'poivron rouge', 'poivron vert', 'poivron jaune', 'poivron grille'], { edible: 0.85 }),
  e('concombre', 'Concombre', [13, 0.6, 2, 1.7, 0.1, 0, 0.7, 0.01], ['concombre', 'mini concombre'], { edible: 0.9 }),
  e('salade', 'Salade verte', [15, 1.3, 1.5, 1, 0.2, 0, 1.3, 0.03], [
    'salade', 'salade verte', 'laitue', 'batavia', 'mache', 'roquette', 'frisee', 'scarole', 'mesclun', 'iceberg', 'feuille de chene',
    'romaine', 'sucrine', 'cresson', 'jeune pousse', 'trevise',
  ], { edible: 0.75 }),
  e('champignon', 'Champignon', [22, 3, 1, 0.5, 0.3, 0.1, 1.5, 0.02], ['champignon', 'champignon de paris', 'cepe', 'girolle', 'pleurote', 'shiitake', 'morille', 'chanterelle', 'trompette de la mort'], { unitGrams: { boite: 230 } }),
  e('poireau', 'Poireau', [30, 1.5, 4.5, 3, 0.3, 0, 2.5, 0.02], ['poireau', 'blanc de poireau'], { edible: 0.7 }),
  e('brocoli', 'Brocoli', [30, 3, 3, 1.5, 0.4, 0.1, 2.5, 0.03], ['brocoli', 'bimi', 'fleurette de brocoli'], { edible: 0.7 }),
  e('chou_fleur', 'Chou-fleur', [25, 2, 3, 2.5, 0.3, 0.1, 2, 0.03], ['chou-fleur', 'chou fleur', 'chou romanesco', 'romanesco', 'fleurette de chou-fleur'], { edible: 0.6 }),
  e('chou', 'Chou', [27, 1.5, 4, 3.5, 0.2, 0, 2.5, 0.03], ['chou', 'chou vert', 'chou blanc', 'chou rouge', 'chou frise', 'chou de milan', 'chou chinois', 'chou pak choi', 'pak choi', 'chou kale', 'kale', 'chou pointu', 'choucroute crue'], { edible: 0.8 }),
  e('chou_bruxelles', 'Chou de Bruxelles', [43, 3.4, 5, 2, 0.3, 0.1, 3.8, 0.02], ['chou de bruxelles']),
  e('epinard', 'Épinard', [22, 2.8, 1, 0.4, 0.4, 0.1, 2.2, 0.15], ['epinard', "pousse d'epinard", 'epinard en branche', 'epinard hache', 'blette', 'bette', 'oseille']),
  e('haricot_vert', 'Haricot vert', [30, 1.9, 4.5, 2.5, 0.2, 0, 3, 0.01], ['haricot vert', 'haricot', 'haricot beurre', 'haricot plat', 'pois gourmand', 'mange-tout', 'mange tout', 'germe de soja', 'pousse de soja', 'haricot mungo']),
  e('petits_pois', 'Petits pois', [75, 5.5, 10, 4, 0.5, 0.1, 5.5, 0.01], ['petit pois', 'pois', 'petit pois carotte', 'edamame'], { unitGrams: { boite: 280 } }),
  e('mais', 'Maïs doux', [85, 2.8, 15, 5, 1.3, 0.2, 2.5, 0.4], ['mais', 'mais doux', 'grain de mais', 'epi de mais'], { unitGrams: { boite: 285 } }),
  e('betterave', 'Betterave cuite', [45, 1.5, 8, 7, 0.1, 0, 2.5, 0.2], ['betterave', 'betterave rouge', 'betterave cuite'], { edible: 0.9 }),
  e('navet', 'Navet, radis noir', [22, 0.8, 4, 3.5, 0.1, 0, 2, 0.1], ['navet', 'radis noir', 'rutabaga', 'chou-rave', 'chou rave'], { edible: 0.85 }),
  e('panais', 'Panais, topinambour', [70, 1.5, 13, 4.8, 0.3, 0.1, 4.5, 0.02], ['panais', 'topinambour', 'persil tubereux', 'crosne'], { edible: 0.85 }),
  e('celeri_rave', 'Céleri-rave', [25, 1.2, 2.5, 2, 0.3, 0.1, 4.5, 0.2], ['celeri-rave', 'celeri rave', 'celeri boule'], { edible: 0.75 }),
  e('celeri', 'Céleri branche', [15, 0.8, 1.5, 1.2, 0.2, 0, 1.6, 0.2], ['celeri', 'celeri branche', 'branche de celeri'], { variants: [[/\brave\b/, 'celeri_rave']] }),
  e('fenouil', 'Fenouil', [20, 1.2, 3, 3, 0.2, 0, 2.2, 0.1], ['fenouil'], { edible: 0.8 }),
  e('endive', 'Endive', [17, 1, 2.5, 1, 0.1, 0, 1.2, 0.02], ['endive', 'chicon'], { edible: 0.9 }),
  e('artichaut', 'Artichaut', [45, 2.8, 5, 1, 0.2, 0, 5, 0.1], ['artichaut', "fond d'artichaut", "coeur d'artichaut"], { edible: 0.4 }),
  e('asperge', 'Asperge', [25, 2.2, 2.5, 1.8, 0.2, 0, 2, 0.01], ['asperge', 'asperge verte', 'asperge blanche'], { edible: 0.75 }),
  e('courge', 'Courge, potiron', [35, 1, 7, 3.5, 0.1, 0, 2, 0.01], ['courge', 'butternut', 'potiron', 'potimarron', 'citrouille', 'courge butternut', 'courge musquee', 'patidou'], { edible: 0.75 }),
  e('radis', 'Radis', [15, 0.9, 2, 2, 0.1, 0, 1.4, 0.05], ['radis', 'radis rose']),
  e('avocat', 'Avocat', [190, 1.7, 1.8, 0.7, 19, 3, 4.5, 0.02], ['avocat'], { edible: 0.7 }),
  e('legumes_melange', 'Mélange de légumes', [45, 2.5, 6, 3, 0.5, 0.1, 3, 0.1], [
    'legume', 'melange de legume', 'legume surgele', 'poelee de legume', 'julienne de legume', 'jardiniere', 'jardiniere de legume',
    'macedoine', 'macedoine de legume', 'legume pour pot-au-feu', 'legume pour couscous', 'legume pour soupe', 'legume du soleil', 'legume grille',
    'brunoise',
  ], { unitGrams: { boite: 265 } }),
  e('ratatouille', 'Ratatouille', [60, 1.2, 5, 4, 3.5, 0.4, 2, 0.7], ['ratatouille', 'piperade', 'caponata']),
  e('gingembre', 'Gingembre frais', [80, 1.8, 15, 1.7, 0.8, 0.2, 2, 0.03], ['gingembre', 'gingembre frais'], { variants: [[/\b(poudre|moulu)\b/, 'epices']], minor: true }),
  e('olive_noire', 'Olive noire', [180, 1.2, 2, 0, 18, 2.5, 3.5, 3], ['olive', 'olive noire', 'olive de nice', 'olive kalamata'], { variants: [[/\bverte?s?\b/, 'olive_verte']] }),
  e('olive_verte', 'Olive verte', [145, 1.2, 1, 0, 15, 2, 3, 3.5], ['olive verte']),
  e('cornichon', 'Cornichon', [15, 0.9, 2, 1.5, 0.2, 0, 1.2, 2], ['cornichon', 'pickles', 'oignon au vinaigre']),
  e('capres', 'Câpres', [25, 2, 2, 0.4, 0.6, 0.1, 3, 6], ['capre']),
  e('herbes_fraiches', 'Herbes fraîches', [40, 3, 4, 0.8, 0.6, 0.1, 3.5, 0.05], [
    'persil', 'persil plat', 'ciboulette', 'coriandre', 'coriandre fraiche', 'basilic', 'aneth', 'menthe', 'estragon', 'cerfeuil',
    'fines herbe', 'herbe fraiche', 'herbe aromatique', 'mesclun d herbe',
  ], { variants: [[/\b(seche|sechee|seches|sechees|lyophilise|lyophilisee|poudre|moulue?|graine)\b/, 'epices']], minor: true, density: 0.2 }),
  e('herbes_sechees', 'Herbes séchées', [280, 7, 30, 1.7, 7, 2.5, 37, 0.1], [
    'thym', 'romarin', 'laurier', 'feuille de laurier', 'origan', 'sauge', 'sarriette', 'herbe de provence', 'bouquet garni', 'marjolaine',
    'herbe sechee', 'aneth seche', 'persil seche', 'ciboulette sechee',
  ], { minor: true, density: 0.25 }),

  // ===========================================================================
  // Épices, sel, condiments, sauces, aides culinaires
  // ===========================================================================
  e('epices', 'Épices en poudre', [350, 12, 40, 3, 12, 2, 25, 0.2], [
    'epice', 'cumin', 'cumin en poudre', 'curry', 'curry en poudre', 'paprika', 'paprika fume', 'curcuma', 'cannelle', 'noix de muscade', 'muscade',
    'piment', "piment d'espelette", 'piment de cayenne', 'cayenne', 'chili', 'piment en poudre', 'gingembre en poudre', 'quatre epice', '4 epice',
    'ras el hanout', 'garam masala', 'cardamome', 'clou de girofle', 'coriandre en poudre', 'graine de coriandre', 'graine de cumin',
    'graine de fenouil', 'graine de moutarde', 'fenugrec', 'safran', 'badiane', 'anis', 'anis etoile', 'vanille', 'gousse de vanille',
    'extrait de vanille', 'arome', 'colombo', 'melange d epice', "melange d'epice", 'epice a couscous', 'epice tandoori', 'tandoori',
    'cinq epice', 'piment doux', 'baie rose', 'genievre', 'baie de genievre', 'sumac', 'zaatar', 'mélange quatre épices',
  ], { minor: true, density: 0.45 }),
  e('poivre', 'Poivre', [270, 10, 40, 0.6, 3.3, 1.4, 25, 0.05], ['poivre', 'poivre noir', 'poivre blanc', 'poivre du moulin', 'mignonnette', 'poivre vert', 'poivre de sichuan'], { minor: true, density: 0.5 }),
  e('sel', 'Sel', [0, 0, 0, 0, 0, 0, 0, 99.5], ['sel', 'sel fin', 'fleur de sel', 'sel de guerande', 'sel de mer', 'sel iode', 'sel de celeri'], { minor: true, density: 1.2 }),
  e('gros_sel', 'Gros sel (eau de cuisson)', [0, 0, 0, 0, 0, 0, 0, 99.5], ['gros sel', 'sel gros', 'sel pour eau de cuisson'], { minor: true, density: 1.1, retention: 0.2 }),
  e('bouillon', 'Bouillon (cube ou en poudre)', [250, 10, 15, 5, 15, 8, 1, 55], [
    'bouillon', 'cube de bouillon', 'bouillon cube', 'tablette de bouillon', 'bouillon de legume', 'bouillon de volaille', 'bouillon de boeuf',
    'bouillon de poule', 'bouillon kub', 'bouillon de poulet', 'bouillon de pot-au-feu', 'bouillon deshydrate', 'cube de bouillon de legume',
  ], { liquid: [5, 0.4, 0.5, 0.2, 0.2, 0.1, 0, 0.9], unitGrams: { piece: 10, sachet: 10 }, density: 0.6 }),
  e('fond', 'Fond de veau, de volaille, fumet', [330, 10, 55, 5, 7, 3, 1, 20], ['fond de veau', 'fond de volaille', 'fond brun', 'fumet de poisson', 'fumet', 'fond blanc'], {
    liquid: [5, 0.3, 0.8, 0.1, 0.1, 0.05, 0, 0.3],
    density: 0.6,
  }),
  e('moutarde', 'Moutarde', [150, 7, 4, 2.5, 11, 0.7, 3, 5.5], ['moutarde', 'moutarde de dijon', "moutarde a l'ancienne", 'moutarde forte', 'moutarde douce'], { density: 1.05 }),
  e('vinaigre', 'Vinaigre', [20, 0, 0.5, 0.5, 0, 0, 0, 0.02], ['vinaigre', 'vinaigre de vin', 'vinaigre de cidre', 'vinaigre blanc', 'vinaigre de xeres', 'vinaigre de riz', 'vinaigre d alcool'], {
    variants: [[/\bbalsamique\b/, 'balsamique']],
    minor: true,
    noEnergyCheck: true,
  }),
  e('balsamique', 'Vinaigre balsamique', [100, 0.5, 17, 15, 0, 0, 0, 0.05], ['vinaigre balsamique', 'creme de balsamique', 'balsamique'], { density: 1.1, noEnergyCheck: true }),
  e('sauce_soja', 'Sauce soja', [60, 8, 6, 1, 0.1, 0, 0.5, 15], ['sauce soja', 'sauce de soja', 'sauce soja salee', 'sauce soja sucree', 'tamari', 'shoyu', 'sauce teriyaki', 'nuoc mam', "sauce d'huitre", 'sauce worcestershire'], { density: 1.15 }),
  e('ketchup', 'Ketchup, sauce barbecue', [105, 1.2, 24, 22, 0.2, 0, 0.6, 1.8], ['ketchup', 'sauce barbecue', 'sauce bbq', 'sauce aigre-douce', 'sauce sweet chili'], { density: 1.1 }),
  e('mayonnaise', 'Mayonnaise', [700, 1.3, 1.5, 1, 77, 6, 0, 1.2], ['mayonnaise', 'mayo', 'aioli', 'sauce tartare', 'sauce burger', 'sauce samourai', 'sauce andalouse'], { density: 0.95 }),
  e('vinaigrette', 'Vinaigrette', [450, 0.5, 5, 4, 47, 5, 0.3, 2.5], ['vinaigrette', 'sauce salade', 'sauce vinaigrette'], { density: 0.95 }),
  e('pesto', 'Pesto', [450, 5, 6, 2, 45, 7, 2, 2.5], ['pesto', 'pesto vert', 'pesto rouge', 'pesto alla genovese'], { density: 1 }),
  e('tapenade', 'Tapenade', [300, 2, 3, 1, 30, 4, 4, 4], ['tapenade']),
  e('guacamole', 'Guacamole', [150, 1.6, 6, 1.5, 13, 2, 4, 0.8], ['guacamole']),
  e('bechamel', 'Sauce béchamel (prête)', [110, 3.5, 8, 4, 7, 4, 0.3, 0.7], ['bechamel', 'sauce bechamel', 'sauce blanche', 'sauce mornay']),
  e('sucre', 'Sucre', [400, 0, 100, 100, 0, 0, 0, 0], [
    'sucre', 'sucre en poudre', 'sucre semoule', 'sucre roux', 'sucre de canne', 'cassonade', 'vergeoise', 'sucre blond', 'sucre complet',
    'sucre vanille', 'sucre vanillin', 'rapadura', 'sucre de coco', 'sucre perle', 'sucre en morceau',
  ], { variants: [[/\bglace\b/, 'sucre_glace']], density: 0.85, unitGrams: { sachet: 7.5, piece: 5 } }),
  e('sucre_glace', 'Sucre glace', [400, 0, 100, 100, 0, 0, 0, 0], ['sucre glace'], { density: 0.55 }),
  e('miel', 'Miel', [320, 0.4, 80, 80, 0, 0, 0, 0.02], ['miel', 'miel liquide', 'miel de fleur', 'miel d acacia'], { density: 1.4 }),
  e('sirop', 'Sirop d’érable, d’agave', [260, 0, 67, 60, 0, 0, 0, 0.02], ["sirop d'erable", "sirop d'agave", 'sirop de riz', 'sirop', 'sirop de grenadine', 'sirop de menthe', 'caramel liquide', 'caramel'], { density: 1.3 }),
  e('confiture', 'Confiture', [250, 0.4, 60, 58, 0.1, 0, 1, 0.02], ['confiture', 'gelee de groseille', 'gelee de fruit', 'marmelade', 'confiture de lait', 'creme de marron'], { density: 1.3 }),
  e('chocolat_noir', 'Chocolat noir', [550, 7, 42, 33, 37, 22, 9, 0.02], ['chocolat', 'chocolat noir', 'chocolat patissier', 'chocolat a cuire', 'chocolat dessert', 'pepite de chocolat', 'chocolat en pepite', 'palet de chocolat'], {
    variants: [
      [/\b(lait|blanc)\b/, 'chocolat_lait'],
      [/\bpoudre\b/, 'chocolat_poudre'],
    ],
  }),
  e('chocolat_carre', 'Carré de chocolat', [550, 7, 42, 33, 37, 22, 9, 0.02], ['carre de chocolat', 'carre de chocolat noir'], { unitGrams: { piece: 5 } }),
  e('chocolat_lait', 'Chocolat au lait ou blanc', [540, 7.5, 55, 52, 31, 19, 2, 0.2], ['chocolat au lait', 'chocolat blanc']),
  e('pate_tartiner', 'Pâte à tartiner', [540, 6, 57, 56, 31, 10, 3, 0.1], ['pate a tartiner', 'nutella', 'pate a tartiner chocolat noisette']),
  e('cacao', 'Cacao en poudre non sucré', [380, 20, 13, 1, 22, 13, 33, 0.1], ['cacao', 'cacao en poudre', 'poudre de cacao', 'cacao amer', 'cacao non sucre'], {
    variants: [[/(?<!non )\bsucre\b/, 'chocolat_poudre']],
    density: 0.5,
  }),
  e('chocolat_poudre', 'Chocolat en poudre sucré', [380, 5, 80, 75, 3, 2, 6, 0.1], ['chocolat en poudre', 'poudre chocolatee', 'cacao sucre', 'nesquik', 'banania'], { density: 0.5 }),
  e('levure', 'Levure, bicarbonate', [110, 0, 28, 0, 0, 0, 0, 18], ['levure', 'levure chimique', 'poudre a lever', 'levure de boulanger', 'levure boulangere', 'bicarbonate', 'bicarbonate de soude', 'levure seche'], { minor: true, density: 0.8, unitGrams: { sachet: 11 } }),
  e('gelatine', 'Gélatine, agar-agar', [340, 85, 0, 0, 0, 0, 0, 0.5], ['gelatine', 'feuille de gelatine', 'agar-agar', 'agar agar', 'agar'], { minor: true }),

  // ===========================================================================
  // Fruits, fruits secs et oléagineux
  // ===========================================================================
  e('pomme', 'Pomme', [54, 0.3, 11.5, 10, 0.2, 0, 2, 0], ['pomme', 'pomme golden', 'pomme reinette', 'pomme granny', 'pomme gala', 'pomme pink lady', 'pomme canada', 'pomme boskoop'], { edible: 0.85 }),
  e('poire', 'Poire', [55, 0.4, 11, 9.5, 0.2, 0, 3, 0], ['poire', 'poire williams', 'poire conference', 'coing'], { edible: 0.85 }),
  e('banane', 'Banane', [90, 1.1, 20, 15, 0.3, 0.1, 2.5, 0], ['banane', 'banane plantain', 'plantain'], { edible: 0.65 }),
  e('orange', 'Orange, pamplemousse', [45, 0.9, 9, 8.5, 0.2, 0, 2, 0], ['orange', 'orange sanguine', 'pamplemousse', 'pomelo'], { edible: 0.7 }),
  e('clementine', 'Clémentine, mandarine', [47, 0.8, 10, 9, 0.2, 0, 1.6, 0], ['clementine', 'mandarine', 'satsuma'], { edible: 0.75 }),
  e('citron', 'Citron (jus, pulpe)', [28, 0.6, 3.5, 2.5, 0.3, 0, 1, 0], ['citron', 'citron vert', 'citron jaune', 'lime', 'citron bio', 'jus de citron', 'zeste de citron'], { edible: 0.4, minor: true }),
  e('fraise', 'Fraise', [33, 0.7, 6, 5.5, 0.3, 0, 1.8, 0], ['fraise', 'fraise des bois', 'gariguette', 'mara des bois']),
  e('fruits_rouges', 'Framboise, fruits rouges', [50, 1.2, 6, 4.5, 0.6, 0, 6.5, 0], ['framboise', 'mure', 'groseille', 'cassis', 'fruit rouge', 'fruit des bois', 'melange de fruit rouge', 'airelle', 'canneberge']),
  e('myrtille', 'Myrtille', [55, 0.7, 11, 10, 0.3, 0, 2.5, 0], ['myrtille', 'bleuet']),
  e('kiwi', 'Kiwi', [58, 1.1, 11, 9, 0.5, 0, 2.5, 0], ['kiwi', 'kiwi gold'], { edible: 0.85 }),
  e('abricot', 'Abricot', [48, 0.9, 9.5, 9, 0.1, 0, 2, 0], ['abricot'], { edible: 0.9, variants: [[DRY_PULSE, 'fruits_secs']] }),
  e('peche', 'Pêche, nectarine', [40, 0.8, 9, 8, 0.2, 0, 1.5, 0], ['peche', 'nectarine', 'brugnon', 'peche plate'], { edible: 0.9 }),
  e('ananas', 'Ananas', [52, 0.5, 11.5, 10, 0.2, 0, 1.4, 0], ['ananas'], { edible: 0.55 }),
  e('mangue', 'Mangue', [65, 0.6, 14, 13, 0.3, 0, 1.8, 0], ['mangue', 'papaye', 'fruit de la passion', 'litchi'], { edible: 0.7 }),
  e('melon', 'Melon', [35, 0.8, 7, 7, 0.2, 0, 0.9, 0.02], ['melon'], { edible: 0.55 }),
  e('pasteque', 'Pastèque', [30, 0.6, 7, 6.5, 0.2, 0, 0.4, 0], ['pasteque'], { edible: 0.6 }),
  e('raisin', 'Raisin, figue', [70, 0.7, 16, 16, 0.2, 0, 1, 0], ['raisin', 'raisin blanc', 'raisin noir', 'figue', 'figue fraiche', 'grenade'], { variants: [[DRY_PULSE, 'raisins_secs']] }),
  e('cerise', 'Cerise', [60, 1, 13, 12, 0.3, 0, 1.5, 0], ['cerise', 'griotte']),
  e('prune', 'Prune, mirabelle', [50, 0.7, 11, 9.5, 0.3, 0, 1.6, 0], ['prune', 'mirabelle', 'quetsche', 'reine-claude', 'reine claude'], { edible: 0.9 }),
  e('raisins_secs', 'Raisins secs', [300, 3, 68, 65, 0.5, 0.1, 5, 0.05], ['raisin sec', 'raisin de corinthe', 'cranberry sechee']),
  e('fruits_secs', 'Pruneaux, abricots secs, dattes', [245, 2.6, 55, 45, 0.4, 0, 7, 0.02], ['pruneau', 'abricot sec', 'datte', 'figue seche', 'fruit sec', 'fruit seche']),
  e('noix', 'Noix', [700, 15, 7, 2.5, 65, 6, 6.5, 0.01], ['noix', 'cerneau de noix', 'noix de grenoble', 'noix de pecan', 'pecan'], { density: 0.45 }),
  e('amande', 'Amande', [610, 22, 7, 4.5, 52, 4, 12, 0.01], ['amande', 'poudre d amande', "poudre d'amande", 'amande effilee', 'amande en poudre', 'amande entiere', 'amande hachee', 'puree d amande', "puree d'amande"], { density: 0.45 }),
  e('noisette', 'Noisette', [650, 15, 7, 4, 61, 4.5, 9.5, 0.01], ['noisette', 'poudre de noisette', 'noisette concassee', 'praline'], { density: 0.45 }),
  e('cacahuete', 'Cacahuète', [600, 26, 12, 4, 49, 7, 8.5, 0.02], ['cacahuete', 'arachide', 'cacahuete grillee'], { density: 0.55 }),
  e('beurre_cacahuete', 'Beurre de cacahuète', [600, 25, 15, 8, 50, 10, 6, 1], ['beurre de cacahuete', "beurre d'arachide", 'puree de cacahuete', 'beurre de cacahouete']),
  e('pignon', 'Pignon de pin', [680, 14, 4, 3.5, 68, 5, 4, 0.01], ['pignon', 'pignon de pin'], { density: 0.55 }),
  e('cajou', 'Noix de cajou, pistache', [590, 18, 27, 6, 46, 9, 3.3, 0.03], ['noix de cajou', 'cajou', 'pistache', 'noix de macadamia', 'noix du bresil'], { density: 0.55 }),
  e('coco_rapee', 'Noix de coco râpée', [650, 6.5, 7, 6, 62, 55, 15, 0.05], ['noix de coco', 'coco rape', 'noix de coco rapee', 'noix de coco rape', 'coco'], { density: 0.35 }),
  e('graines', 'Graines (sésame, courge, lin…)', [580, 21, 12, 1, 50, 6, 12, 0.03], ['graine', 'sesame', 'graine de sesame', 'graine de courge', 'graine de lin', 'graine de chia', 'graine de tournesol', 'graine de pavot', 'tahini', 'tahin', 'puree de sesame'], { density: 0.6 }),
  e('compote', 'Compote', [65, 0.3, 15, 14, 0.2, 0, 1.5, 0], ['compote', 'compote de pomme', 'puree de pomme', 'puree de fruit', 'compote sans sucre ajoute']),
  e('fruits_sirop', 'Fruits au sirop', [70, 0.4, 17, 16, 0.1, 0, 1, 0.01], ['fruit au sirop', 'peche au sirop', 'ananas au sirop', 'poire au sirop', 'cocktail de fruit', 'salade de fruit']),
  e('jus_fruit', 'Jus de fruits', [45, 0.7, 10, 9, 0.1, 0, 0.2, 0], ["jus d'orange", 'jus de pomme', 'jus de raisin', "jus d'ananas", 'jus de fruit', 'nectar', 'jus de pamplemousse', 'jus multifruit'], { density: 1.04 }),
  e('lait_coco', 'Lait de coco', [180, 1.8, 3, 2.5, 18, 16, 0.5, 0.05], ['lait de coco', 'boisson coco'], { unitGrams: { boite: 400 } }),
  e('creme_coco', 'Crème de coco', [280, 2.5, 4, 3, 28, 25, 1, 0.05], ['creme de coco']),

  // ===========================================================================
  // Viandes et charcuteries (crues)
  // ===========================================================================
  e('boeuf_hache_15', 'Bœuf haché 15 %', [210, 18, 0, 0, 15, 6.5, 0, 0.17], [
    'boeuf hache', 'viande hachee', 'steak hache', 'hache de boeuf', 'viande de boeuf hachee', 'boeuf hache 15', 'hachis de boeuf', 'viande hachee de boeuf',
    'steack hache', 'hache',
  ], {
    variants: [
      [/\b(5|5mg|5 mg)\b/, 'boeuf_hache_5'],
      [/\b(20|25|20mg|20 mg)\b/, 'boeuf_hache_20'],
      [/\b(porc|veau|agneau)\b/, 'chair_saucisse'],
    ],
  }),
  e('boeuf_hache_5', 'Bœuf haché 5 %', [125, 21, 0, 0, 4.5, 2, 0, 0.17], ['boeuf hache 5', 'steak hache 5', 'viande hachee 5']),
  e('boeuf_hache_20', 'Bœuf haché 20 %', [250, 17, 0, 0, 20, 8.5, 0, 0.17], ['boeuf hache 20', 'steak hache 20']),
  e('boeuf_braiser', 'Bœuf à braiser', [160, 20, 0, 0, 9, 3.8, 0, 0.15], [
    'boeuf', 'boeuf a braiser', 'boeuf bourguignon', 'boeuf a bourguignon', 'paleron', 'macreuse', 'gite', 'joue de boeuf', 'plat de cote',
    'jarret de boeuf', 'pot-au-feu', 'viande a pot-au-feu', 'queue de boeuf', 'collier de boeuf', 'boeuf en cube', 'boeuf en morceau', 'daube', 'viande de boeuf',
  ]),
  e('boeuf_steak', 'Bœuf à griller (steak, rumsteck)', [150, 21, 0, 0, 7, 3, 0, 0.15], [
    'steak', 'bavette', 'rumsteck', 'rumsteak', 'pave de boeuf', 'faux-filet', 'faux filet', 'onglet', 'hampe', 'roti de boeuf', 'filet de boeuf',
    'tournedos', 'emince de boeuf', 'boeuf emince', 'boeuf hache a la main', 'tartare de boeuf', 'carpaccio', 'aiguillette de boeuf', 'boeuf a fondue',
    'boeuf a griller', 'rosbif', 'steak de boeuf',
  ]),
  e('entrecote', 'Entrecôte, côte de bœuf', [190, 19, 0, 0, 12.5, 5.5, 0, 0.15], ['entrecote', 'cote de boeuf', 'basse cote', 'basse-cote']),
  e('veau', 'Veau (blanquette, rôti)', [140, 20, 0, 0, 6.5, 2.5, 0, 0.2], ['veau', 'blanquette de veau', 'tendron', 'tendron de veau', 'epaule de veau', 'roti de veau', 'jarret de veau', 'osso buco', 'saute de veau', 'veau a blanquette'], {
    variants: [[/\bescalope\b/, 'escalope_veau']],
  }),
  e('escalope_veau', 'Escalope de veau', [110, 22, 0, 0, 2.2, 0.8, 0, 0.2], ['escalope de veau', 'noix de veau', 'grenadin de veau']),
  e('porc', 'Porc (sauté, épaule)', [180, 19, 0, 0, 11.5, 4, 0, 0.15], ['porc', 'saute de porc', 'epaule de porc', 'palette de porc', 'porc en morceau', 'emince de porc', 'travers de porc', 'jarret de porc', 'viande de porc']),
  e('echine', 'Échine de porc', [220, 17, 0, 0, 17, 6.5, 0, 0.15], ['echine', 'echine de porc', 'cote d echine', "cote d'echine"]),
  e('filet_mignon', 'Filet mignon, escalope de porc', [120, 21, 0, 0, 4, 1.4, 0, 0.15], ['filet mignon', 'filet mignon de porc', 'filet de porc', 'escalope de porc', 'medaillon de porc']),
  e('roti_porc', 'Rôti de porc (longe)', [150, 21, 0, 0, 7, 2.5, 0, 0.15], ['roti de porc', 'longe de porc', 'carre de porc', 'roti de porc dans le filet']),
  e('cote_porc', 'Côte de porc', [190, 19, 0, 0, 12.5, 4.5, 0, 0.15], ['cote de porc', 'cotelette de porc', 'cote de porc premiere'], { edible: 0.85, edibleAll: true }),
  e('lardons', 'Lardons', [270, 15, 0.5, 0.5, 23, 8.5, 0, 2.5], ['lardon', 'lardon fume', 'lardon nature', 'allumette', 'allumette de bacon', 'allumette fumee', 'des de lardon'], { unitGrams: { boite: 200, sachet: 200 } }),
  e('bacon', 'Bacon (tranches fines)', [130, 20, 0.5, 0.5, 5.5, 2, 0, 2.7], ['bacon', 'bacon fume', 'tranche de bacon'], { unitGrams: { tranche: 12, piece: 12 } }),
  e('poitrine', 'Poitrine de porc fumée', [300, 14, 0.5, 0.5, 27, 10, 0, 2], ['poitrine fumee', 'poitrine de porc', 'poitrine', 'ventreche', 'pancetta', 'lard', 'lard fume', 'petit sale'], { unitGrams: { tranche: 20 } }),
  e('jambon_blanc', 'Jambon blanc', [115, 20, 1, 0.8, 3.5, 1.3, 0, 1.9], ['jambon', 'jambon blanc', 'jambon cuit', 'jambon de paris', "jambon a l'os", 'jambon superieur', 'des de jambon', 'jambon braise', 'epaule cuite'], {
    variants: [[/\b(cru|sec|bayonne|parme|serrano|pays|speck|savoie|italien|fume|iberique|forets?)\b/, 'jambon_cru']],
    unitGrams: { tranche: 45 },
  }),
  e('jambon_cru', 'Jambon cru', [240, 27, 0.5, 0.5, 14.5, 5, 0, 5.5], ['jambon cru', 'jambon de bayonne', 'jambon de parme', 'jambon serrano', 'prosciutto', 'coppa', 'jambon sec', 'jambon de pays', 'speck', 'viande des grisons', 'bresaola'], {
    unitGrams: { tranche: 15, piece: 15 },
  }),
  e('saucisse', 'Saucisse de Toulouse', [280, 15, 1, 0.5, 24, 9, 0, 1.8], ['saucisse', 'saucisse de toulouse', 'saucisse fraiche', 'saucisse de porc', 'saucisse aux herbes', 'diot', 'saucisse de campagne', 'andouillette'], {
    variants: [
      [/\b(strasbourg|francfort|knack|cocktail|viennoise|hot.?dog|knacki)\b/, 'knack'],
      [/\b(morteau|montbeliard|fumee)\b/, 'saucisse_fumee'],
      [/\b(volaille|poulet|dinde)\b/, 'saucisse_volaille'],
    ],
  }),
  e('saucisse_volaille', 'Saucisse de volaille', [200, 16, 2, 1, 14.5, 4.5, 0, 1.8], ['saucisse de volaille', 'saucisse de poulet', 'chipolata de volaille']),
  e('merguez', 'Merguez', [290, 15, 1, 0.5, 25, 10, 0, 2.2], ['merguez']),
  e('chipolata', 'Chipolata', [260, 14, 1, 0.5, 22.5, 8.5, 0, 1.8], ['chipolata']),
  e('knack', 'Saucisse de Strasbourg', [270, 12, 1, 0.5, 24, 9, 0, 2.2], ['knack', 'knacki', 'saucisse de strasbourg', 'saucisse de francfort', 'saucisse cocktail', 'saucisse knack']),
  e('saucisse_fumee', 'Saucisse fumée (Morteau)', [300, 15, 1, 0.5, 26.5, 10, 0, 2.3], ['saucisse de morteau', 'saucisse de montbeliard', 'saucisse fumee', 'morteau', 'montbeliard']),
  e('chair_saucisse', 'Chair à saucisse', [300, 14, 1, 0.5, 27, 10, 0, 1.6], ['chair a saucisse', 'farce', 'porc hache', 'viande hachee de porc', 'hache de porc', 'farce a legume']),
  e('chorizo', 'Chorizo', [450, 24, 2, 1, 39, 15, 0, 4], ['chorizo', 'chorizo fort', 'chorizo doux', 'sobrasada'], { unitGrams: { tranche: 5 } }),
  e('saucisson', 'Saucisson sec', [420, 26, 2, 1, 34.5, 13, 0, 4.5], ['saucisson', 'saucisson sec', 'rosette', 'salami', 'fuet'], { unitGrams: { tranche: 5 } }),
  e('pate_campagne', 'Pâté, rillettes', [300, 15, 2, 0.5, 26, 9.5, 0, 1.8], ['pate de campagne', 'pate de foie', 'pate en croute', 'terrine', 'rillette', 'mousse de canard', 'pate de lapin']),
  e('poulet_entier', 'Poulet entier (avec os)', [170, 19, 0, 0, 10.5, 3, 0, 0.2], ['poulet', 'poulet fermier', 'poulet entier', 'poulet roti', 'poulet label rouge', 'poulet jaune', 'coquelet', 'pintade', 'chapon', 'poularde', 'poule'], {
    edible: 0.65,
    edibleAll: true,
    variants: [
      [/\b(emince|eminces|filet|filets|blanc|blancs|escalope|aiguillette|lanieres?|cubes?|supreme|morceau sans os|nugget)\b/, 'blanc_poulet'],
      [/\b(cuisse|cuisses|pilon|pilons|haut de cuisse|aile|ailes|manchon)\b/, 'cuisse_poulet'],
    ],
  }),
  e('blanc_poulet', 'Blanc de poulet', [110, 23, 0, 0, 2, 0.6, 0, 0.15], [
    'blanc de poulet', 'filet de poulet', 'escalope de poulet', 'aiguillette de poulet', 'emince de poulet', 'supreme de poulet', 'escalope',
    'poulet emince', 'blanc de volaille', 'filet de volaille', 'escalope de volaille', 'lanieres de poulet', 'poulet en des',
  ]),
  e('cuisse_poulet', 'Cuisse de poulet (avec os)', [175, 18, 0, 0, 11.5, 3.2, 0, 0.2], ['cuisse de poulet', 'haut de cuisse', 'haut de cuisse de poulet', 'pilon', 'pilon de poulet', 'aile de poulet', 'manchon de poulet', 'cuisse de volaille'], {
    edible: 0.7,
    edibleAll: true,
  }),
  e('dinde', 'Dinde (escalope, filet)', [105, 23, 0, 0, 1.2, 0.4, 0, 0.15], ['dinde', 'escalope de dinde', 'filet de dinde', 'roti de dinde', 'emince de dinde', 'aiguillette de dinde', 'cuisse de dinde', 'saute de dinde']),
  e('blanc_dinde', 'Blanc de dinde ou de poulet (tranches)', [105, 21, 1, 0.8, 1.8, 0.6, 0, 1.8], ['blanc de dinde', 'blanc de poulet en tranche', 'filet de dinde fume', 'tranche de dinde'], { unitGrams: { tranche: 30 } }),
  e('magret', 'Magret de canard', [210, 19.5, 0, 0, 14.5, 4.5, 0, 0.2], ['canard', 'magret', 'magret de canard', 'aiguillette de canard', 'filet de canard'], {
    variants: [[/\b(cuisse|confit|confite)\b/, 'confit_canard']],
  }),
  e('confit_canard', 'Cuisse de canard, confit', [280, 18, 0, 0, 23, 7, 0, 1], ['cuisse de canard', 'confit de canard', 'cuisse de canard confite', 'manchon de canard'], { edible: 0.75, edibleAll: true }),
  e('lapin', 'Lapin', [135, 21, 0, 0, 5.5, 2, 0, 0.15], ['lapin', 'rable de lapin', 'cuisse de lapin', 'lapin en morceau'], { edible: 0.7, edibleAll: true }),
  e('agneau', 'Agneau (épaule, sauté)', [210, 18, 0, 0, 15, 7, 0, 0.18], ['agneau', "epaule d'agneau", "saute d'agneau", 'mouton', "collier d'agneau", "agneau en morceau", "navarin d'agneau"]),
  e('gigot', "Gigot d'agneau (avec os)", [180, 19, 0, 0, 11.5, 5.5, 0, 0.18], ['gigot', "gigot d'agneau", "souris d'agneau", 'souris'], { edible: 0.8, edibleAll: true }),
  e('cotelette_agneau', "Côtelette d'agneau", [210, 18, 0, 0, 15, 7, 0, 0.18], ['cotelette', "cotelette d'agneau", "cote d'agneau", "carre d'agneau"], { edible: 0.7, edibleAll: true }),
  e('foie_volaille', 'Foie de volaille', [120, 18, 1, 0, 4.5, 1.5, 0, 0.2], ['foie de volaille', 'foie de poulet', 'foie', 'foie de veau', 'gesier', 'gesier confit']),
  e('cordon_bleu', 'Cordon bleu, escalope panée', [230, 14, 15, 1.5, 13, 3, 0.5, 1.3], ['cordon bleu', 'escalope panee', 'schnitzel', 'escalope milanaise']),
  e('nuggets', 'Nuggets, aiguillettes panées', [250, 14, 18, 1, 13.5, 2, 1, 1.2], ['nugget', 'aiguillette panee', 'tender', 'croquette de poulet', 'poulet pane']),
  e('boulettes', 'Boulettes de viande', [230, 16, 6, 1.5, 16, 6.5, 0.5, 1.3], ['boulette', 'boulette de boeuf', 'boulette de viande', 'kefta', 'polpette'], {
    variants: [[/\b(vegetale?s?|soja|veggie)\b/, 'steak_vegetal']],
    unitGrams: { piece: 25 },
  }),
  e('paupiette', 'Paupiette', [210, 16, 3, 1, 15, 5.5, 0.2, 1.2], ['paupiette', 'paupiette de veau', 'paupiette de dinde', 'paupiette de porc'], { unitGrams: { piece: 120 } }),

  // ===========================================================================
  // Poissons, fruits de mer
  // ===========================================================================
  e('saumon', 'Saumon', [190, 20, 0, 0, 12.5, 2.4, 0, 0.15], ['saumon', 'pave de saumon', 'filet de saumon', 'dos de saumon', 'saumon frais', 'pave de saumon frais', 'saumon atlantique', 'longe de saumon'], {
    variants: [[/\bfume\b/, 'saumon_fume']],
  }),
  e('saumon_fume', 'Saumon ou truite fumé', [180, 22, 0, 0, 10, 2, 0, 3], ['saumon fume', 'truite fumee', 'tranche de saumon fume'], { unitGrams: { tranche: 25, piece: 25 } }),
  e('thon_naturel', 'Thon au naturel (égoutté)', [115, 26, 0, 0, 1, 0.3, 0, 0.9], ['thon', 'thon au naturel', 'thon en boite', 'miette de thon', 'thon albacore', 'thon listao', 'thon entier'], {
    variants: [
      [/\bhuile\b/, 'thon_huile'],
      [/\b(frais|steak|pave|longe|mi-cuit|tataki)\b/, 'thon_frais'],
    ],
    unitGrams: { boite: 110 },
  }),
  e('thon_huile', "Thon à l'huile (égoutté)", [190, 26, 0, 0, 9.5, 1.5, 0, 0.9], ["thon a l'huile", "thon a l'huile d'olive"], { unitGrams: { boite: 110 } }),
  e('thon_frais', 'Thon frais', [130, 24, 0, 0, 4, 1.2, 0, 0.1], ['thon frais', 'steak de thon', 'pave de thon', 'longe de thon']),
  e('poisson_blanc', 'Poisson blanc (cabillaud, colin…)', [80, 18, 0, 0, 0.7, 0.1, 0, 0.25], [
    'cabillaud', 'colin', 'lieu', 'lieu noir', 'lieu jaune', 'merlu', 'eglefin', 'haddock', 'dorade', 'daurade', 'bar', 'loup', 'sole', 'lotte', 'limande',
    'julienne', 'tilapia', 'panga', 'merlan', 'poisson blanc', 'poisson', 'filet de poisson', 'filet de poisson blanc', 'dos de cabillaud', 'morue',
    'brandade', 'rouget', 'turbot', 'flétan', 'fletan', 'carrelet', 'perche', 'sandre', 'brochet', 'hoki', 'saint-pierre',
  ]),
  e('truite', 'Truite', [140, 20, 0, 0, 6.5, 1.5, 0, 0.1], ['truite', 'filet de truite', 'truite saumonee', 'omble'], { variants: [[/\bfumee?\b/, 'saumon_fume']] }),
  e('sardine', 'Sardines à l’huile (égouttées)', [210, 24, 0, 0, 12.5, 2.8, 0, 1.2], ['sardine', "sardine a l'huile", 'sardine en boite', 'hareng', 'filet de hareng'], { unitGrams: { boite: 90 } }),
  e('maquereau', 'Maquereau', [200, 19, 0, 0, 14, 3.5, 0, 0.3], ['maquereau', 'filet de maquereau', 'maquereau au vin blanc', 'maquereau a la moutarde'], { unitGrams: { boite: 120 } }),
  e('crevette', 'Crevettes', [90, 20, 0, 0, 1, 0.3, 0, 1.2], ['crevette', 'gambas', 'crevette rose', 'crevette decortiquee', 'crevette cuite', 'scampi', 'langoustine', 'ecrevisse', 'queue de crevette']),
  e('moules', 'Moules (en coquille)', [85, 12, 3.5, 0, 2.2, 0.5, 0, 0.7], ['moule', 'moule de bouchot', 'moule de corde', 'coque', 'palourde'], {
    edible: 0.3,
    edibleAll: true,
    variants: [[/\b(decortiquee?s?|decoquillee?s?|sans coquille|cuite?s? decortiquee?s?)\b/, 'moules_decortiquees']],
  }),
  e('moules_decortiquees', 'Moules décortiquées', [85, 12, 3.5, 0, 2.2, 0.5, 0, 0.7], ['moule decortiquee', 'moule decoquillee', 'fruits de mer', 'fruit de mer', 'cocktail de fruit de mer']),
  e('surimi', 'Surimi', [105, 8, 14, 5, 2, 0.3, 0, 1.6], ['surimi', 'baton de surimi', 'miette de surimi']),
  e('anchois', 'Anchois (filets à l’huile)', [200, 26, 0, 0, 10.5, 2.3, 0, 9], ['anchois', "filet d'anchois", 'anchois a l huile', 'anchois marine', 'pate d anchois']),
  e('poisson_pane', 'Poisson pané', [200, 13, 17, 1, 9, 1, 1, 0.9], ['poisson pane', 'pane de poisson', 'filet pane', 'baton de poisson', 'fish stick', 'croquette de poisson']),
  e('calamar', 'Calamar, encornet', [80, 16, 1.5, 0, 1.2, 0.3, 0, 0.5], ['calamar', 'calmar', 'encornet', 'seiche', 'poulpe', 'anneau de calamar', 'chipiron']),
  e('saint_jacques', 'Noix de Saint-Jacques', [85, 17, 3, 0, 0.6, 0.2, 0, 0.5], ['saint-jacques', 'saint jacques', 'noix de saint-jacques', 'noix de saint jacques', 'coquille saint-jacques', 'petoncle']),

  // ===========================================================================
  // Œufs, lait, crèmes, matières grasses, fromages
  // ===========================================================================
  e('oeuf', 'Œuf', [140, 12.5, 0.7, 0.4, 9.8, 2.8, 0, 0.35], ['oeuf', 'oeuf entier', 'oeuf frais', 'oeuf dur', 'oeuf plein air', 'oeuf de poule', 'oeuf moyen', 'gros oeuf', 'oeuf battu'], { edible: 0.88 }),
  e('jaune_oeuf', "Jaune d'œuf", [330, 16, 0.5, 0.2, 29, 8.5, 0, 0.13], ["jaune d'oeuf", 'jaune', "jaune d oeuf"], { unitGrams: { piece: 20 } }),
  e('blanc_oeuf', "Blanc d'œuf", [47, 10.5, 0.7, 0.7, 0.2, 0, 0, 0.45], ["blanc d'oeuf", 'blanc', "blanc d oeuf", "blanc en neige"], { unitGrams: { piece: 35 } }),
  e('lait_demi', 'Lait demi-écrémé', [46, 3.3, 4.8, 4.8, 1.6, 1, 0, 0.1], ['lait', 'lait demi-ecreme', 'lait demi ecreme', 'lait 1 2 ecreme', 'lait de vache', 'lait uht', 'lait frais', 'lait tiede', 'lait chaud', 'lait froid'], {
    variants: [
      [/\bentier\b/, 'lait_entier'],
      [/\b(demi|1 2)\b/, 'lait_demi'],
      [/\becreme\b/, 'lait_ecreme'],
      [/\b(amande|avoine|soja|riz|vegetal|noisette|epeautre)\b/, 'boisson_vegetale'],
    ],
    density: 1.03,
  }),
  e('lait_entier', 'Lait entier', [65, 3.3, 4.7, 4.7, 3.6, 2.3, 0, 0.1], ['lait entier', 'lait cru'], { density: 1.03 }),
  e('lait_ecreme', 'Lait écrémé', [34, 3.4, 4.9, 4.9, 0.1, 0.1, 0, 0.1], ['lait ecreme', 'lait en poudre ecreme'], { density: 1.03 }),
  e('boisson_vegetale', 'Boisson végétale', [40, 1.8, 5, 3, 1.5, 0.2, 0.4, 0.1], ["lait d'amande", "lait d'avoine", 'lait de soja', 'lait de riz', 'boisson vegetale', "boisson a l'avoine", 'boisson au soja', "boisson a l'amande", 'boisson soja', 'boisson avoine', 'creme de soja', "creme d'avoine", 'creme vegetale'], {
    density: 1.03,
  }),
  e('creme_30', 'Crème fraîche ou liquide entière (30 %)', [290, 2.4, 3, 3, 30, 20, 0, 0.08], [
    'creme', 'creme fraiche', 'creme fraiche epaisse', 'creme epaisse', 'creme liquide', 'creme liquide entiere', 'creme entiere', 'creme fleurette',
    'creme semi-epaisse', 'creme fraiche liquide', 'creme epaisse entiere', 'creme fraiche entiere', 'creme double', 'creme crue', 'creme d isigny', 'creme fouettee', 'chantilly', 'creme chantilly',
  ], {
    variants: [[/\b(legere|allegee|light|15|12|8|5|4|3)\b/, 'creme_15']],
    unitGrams: { pot: 200, boite: 200 },
  }),
  e('creme_15', 'Crème légère (15 %)', [160, 2.8, 4, 4, 15, 10, 0, 0.08], ['creme legere', 'creme fraiche legere', 'creme allegee', 'creme liquide legere', 'creme fraiche allegee', 'creme epaisse legere', 'creme 15', 'creme fraiche 15'], {
    unitGrams: { pot: 200, boite: 200 },
  }),
  e('beurre', 'Beurre', [745, 0.7, 0.6, 0.6, 82, 54, 0, 0.05], ['beurre', 'beurre doux', 'beurre mou', 'beurre fondu', 'beurre pommade', 'beurre froid', 'beurre clarifie', 'ghee', 'beurre extra-fin', 'beurre de baratte', 'beurre en des'], {
    variants: [[/\b(demi.?sel|sale)\b/, 'beurre_demi_sel']],
    density: 0.95,
  }),
  e('beurre_demi_sel', 'Beurre demi-sel', [740, 0.7, 0.6, 0.6, 81, 53, 0, 2], ['beurre demi-sel', 'beurre demi sel', 'beurre sale'], { density: 0.95 }),
  e('margarine', 'Margarine', [540, 0.2, 0.5, 0.5, 60, 20, 0, 1], ['margarine', 'matiere grasse vegetale', 'matiere grasse', 'st hubert', 'saint hubert', 'beurre vegetal'], { density: 0.95 }),
  e('huile_olive', "Huile d'olive", [900, 0, 0, 0, 100, 14, 0, 0], ["huile d'olive", 'huile olive', "huile d'olive vierge extra", "huile d'olive extra vierge"], {
    variants: [[/\bfriture\b/, 'huile_friture']],
    density: 0.92,
  }),
  e('huile', 'Huile végétale', [900, 0, 0, 0, 100, 10, 0, 0], [
    'huile', 'huile de tournesol', 'huile de colza', 'huile neutre', 'huile vegetale', "huile d'arachide", 'huile de pepin de raisin', 'huile de sesame',
    'huile de noix', 'huile de coco', 'huile de cuisson', 'filet d huile', "filet d'huile",
  ], { variants: [[/\b(friture|frire|bain)\b/, 'huile_friture']], density: 0.92 }),
  e('huile_friture', 'Huile de friture (part absorbée)', [900, 0, 0, 0, 100, 10, 0, 0], ['huile de friture', 'huile pour friture', 'bain de friture', 'huile pour frire'], { density: 0.92, retention: 0.12 }),
  e('yaourt', 'Yaourt nature', [62, 4.3, 5, 5, 3, 2, 0, 0.13], ['yaourt', 'yaourt nature', 'yoghourt', 'yogourt', 'yaourt au lait entier', 'yaourt brasse', 'lait fermente'], {
    variants: [
      [/\bgrec(que)?\b/, 'yaourt_grec'],
      [/\b(sucre|fruit|fruits|aromatise|vanille|chocolat|fraise|framboise|abricot|citron)\b/, 'yaourt_sucre'],
    ],
    density: 1.05,
    unitGrams: { pot: 125, piece: 125 },
  }),
  e('yaourt_grec', 'Yaourt à la grecque', [115, 6, 4, 4, 8.5, 5.8, 0, 0.1], ['yaourt grec', 'yaourt a la grecque', 'yaourt grecque'], { density: 1.05, unitGrams: { pot: 150, piece: 150 } }),
  e('yaourt_sucre', 'Yaourt sucré ou aux fruits', [95, 3.5, 14, 13, 2.5, 1.6, 0.2, 0.1], ['yaourt sucre', 'yaourt aux fruit', 'yaourt a la vanille', 'yaourt aromatise', 'creme dessert', 'liegeois', 'flan', 'riz au lait', 'semoule au lait'], {
    density: 1.05,
    unitGrams: { pot: 125, piece: 125 },
  }),
  e('fromage_blanc', 'Fromage blanc, faisselle', [75, 7, 4, 4, 3.2, 2.1, 0, 0.08], ['fromage blanc', 'faisselle', 'fromage blanc nature', 'fromage frais battu', 'quark'], {
    variants: [[/\b(0|0 mg|maigre)\b/, 'fromage_blanc_0']],
    density: 1.05,
    unitGrams: { pot: 100 },
  }),
  e('fromage_blanc_0', 'Fromage blanc 0 %, skyr', [52, 9, 4, 4, 0.1, 0.1, 0, 0.08], ['fromage blanc 0', 'skyr', 'fromage blanc maigre', 'fromage blanc 0 mg'], { density: 1.05 }),
  e('petit_suisse', 'Petit-suisse', [130, 8.5, 3.5, 3.5, 9, 6, 0, 0.08], ['petit suisse', 'petit-suisse'], { unitGrams: { pot: 60, piece: 60 } }),
  e('emmental', 'Emmental', [380, 28, 0.5, 0.1, 29.5, 19, 0, 0.7], ['emmental', 'emmenthal', 'emmental rape', 'fromage rape', 'gruyere rape emmental', 'mozzarella rapee', 'fromage a gratiner', 'jarlsberg', 'leerdammer'], {
    density: 0.35,
    unitGrams: { tranche: 20 },
  }),
  e('gruyere', 'Gruyère, comté, beaufort', [410, 28, 0.4, 0.1, 33, 20.5, 0, 0.9], ['gruyere', 'gruyere rape', 'comte', 'comte rape', 'beaufort', 'abondance', 'gruyere suisse', 'appenzeller'], { density: 0.35, unitGrams: { tranche: 20 } }),
  e('parmesan', 'Parmesan', [400, 34, 0, 0, 29, 19, 0, 1.6], ['parmesan', 'parmigiano', 'parmigiano reggiano', 'grana padano', 'pecorino', 'parmesan rape', 'copeau de parmesan'], { density: 0.4 }),
  e('mozzarella', 'Mozzarella', [240, 18, 1, 1, 18, 12, 0, 0.5], ['mozzarella', 'mozzarella di bufala', 'mini mozzarella', 'billes de mozzarella', 'scamorza'], { unitGrams: { piece: 125, sachet: 125 } }),
  e('burrata', 'Burrata', [260, 15, 1.5, 1.5, 22, 15, 0, 0.5], ['burrata', 'stracciatella'], { unitGrams: { piece: 125 } }),
  e('chevre', 'Chèvre (bûche, crottin)', [300, 19, 1, 1, 24.5, 17, 0, 1.3], ['chevre', 'buche de chevre', 'crottin', 'crottin de chavignol', 'fromage de chevre', 'sainte-maure', 'picodon', 'rocamadour', 'chevre sec'], {
    variants: [[/\b(frais|fraiche)\b/, 'chevre_frais']],
  }),
  e('chevre_frais', 'Chèvre frais', [190, 11, 3, 3, 15, 10.5, 0, 0.9], ['chevre frais', 'fromage de chevre frais', 'petit chevre frais']),
  e('feta', 'Feta', [265, 15, 1, 1, 22, 15, 0, 2.7], ['feta', 'fromage de brebis frais', 'fromage grec', 'halloumi']),
  e('camembert', 'Camembert, brie', [270, 20, 0.5, 0.5, 21, 14, 0, 1.5], ['camembert', 'brie', 'coulommiers', 'brie de meaux', 'chaource', 'carre de l est', 'neufchatel', 'saint-marcellin', 'saint marcellin'], { unitGrams: { piece: 250 } }),
  e('reblochon', 'Reblochon, munster', [330, 20, 0, 0, 27.5, 19, 0, 1.3], ['reblochon', 'munster', 'maroilles', 'mont d or', "mont d'or", 'vacherin', 'epoisses', 'livarot', 'pont-l eveque'], { unitGrams: { piece: 450 } }),
  e('raclette', 'Fromage à raclette', [340, 23, 0.5, 0.5, 27, 18, 0, 1.7], ['raclette', 'fromage a raclette', 'morbier', 'tome', 'tomme', 'tomme de savoie', 'fromage a fondue', 'fondue'], { unitGrams: { tranche: 30 } }),
  e('fromage', 'Fromage à pâte pressée', [370, 24, 0.5, 0.5, 30, 20, 0, 1.6], ['fromage', 'cantal', 'mimolette', 'edam', 'gouda', 'cheddar', 'saint-nectaire', 'saint nectaire', 'ossau-iraty', 'brebis', 'fromage de brebis', 'manchego', 'salers', 'laguiole', 'tomme de brebis'], {
    unitGrams: { tranche: 20 },
  }),
  e('bleu', 'Bleu, roquefort', [360, 20, 0.5, 0.5, 31, 21, 0, 3.5], ['bleu', 'roquefort', 'gorgonzola', "fourme d'ambert", 'fourme d ambert', "bleu d'auvergne", 'bleu de bresse', 'stilton']),
  e('mascarpone', 'Mascarpone', [420, 4.5, 3.5, 3.5, 43, 29, 0, 0.1], ['mascarpone'], { unitGrams: { pot: 250, boite: 250 } }),
  e('ricotta', 'Ricotta, brousse', [140, 9, 3.5, 3.5, 10, 6.5, 0, 0.25], ['ricotta', 'brousse', 'brocciu', 'cottage cheese'], { unitGrams: { pot: 250, boite: 250 } }),
  e('fromage_frais', 'Fromage frais à tartiner', [250, 6, 3.5, 3.5, 23.5, 16, 0, 0.8], ['fromage frais', 'boursin', 'saint moret', 'st moret', 'philadelphia', 'cream cheese', 'fromage a tartiner', 'carre frais', 'madame loik', 'tartare'], {
    unitGrams: { boite: 150, pot: 150 },
  }),
  e('fromage_fondu', 'Fromage fondu', [250, 11, 6, 5, 20, 13, 0, 1.9], ['fromage fondu', 'vache qui rit', 'kiri', 'cancoillotte', 'portion de fromage fondu', 'fromage pour burger', 'cheddar en tranche'], { unitGrams: { piece: 18, tranche: 20 } }),
  e('glace', 'Glace, crème glacée', [200, 3.5, 24, 21, 10, 7, 0.2, 0.15], ['glace', 'creme glacee', 'glace vanille', 'sorbet', 'boule de glace'], { density: 0.55 }),

  // ===========================================================================
  // Protéines végétales
  // ===========================================================================
  e('tofu', 'Tofu', [125, 13, 2, 0.7, 7.5, 1.2, 1, 0.02], ['tofu', 'tofu ferme', 'tofu soyeux', 'tofu fume', 'tempeh', 'seitan']),
  e('steak_vegetal', 'Steak ou galette végétale', [200, 15, 10, 2, 11, 1.5, 5, 1.3], ['steak vegetal', 'galette vegetale', 'galette de legume', 'falafel', 'boulette vegetale', 'nugget vegetal', 'haché vegetal', 'hache vegetal', 'proteine de soja', 'pps', 'steak de soja', 'galette de soja']),
  e('houmous', 'Houmous', [300, 7, 13, 0.5, 24, 2.5, 5, 1.1], ['houmous', 'hoummous', 'humus', 'houmos', 'caviar d aubergine', "caviar d'aubergine"]),

  // ===========================================================================
  // Boissons, eau
  // ===========================================================================
  e('eau', 'Eau', [0, 0, 0, 0, 0, 0, 0, 0], [
    'eau', 'eau froide', 'eau chaude', 'eau tiede', 'eau bouillante', 'eau du robinet', 'eau gazeuse', 'eau petillante', 'eau minerale',
    'eau salee', 'glacon', 'eau de cuisson', "eau de fleur d'oranger", 'fleur d oranger', 'eau de rose',
  ], { water: true, minor: true }),
  e('cafe_the', 'Café, thé, infusion', [2, 0.1, 0, 0, 0, 0, 0, 0], ['cafe', 'expresso', 'cafe fort', 'the', 'the vert', 'infusion', 'tisane', 'chicoree'], { minor: true }),
  e('vin', 'Vin (cuisine)', [70, 0.1, 1.5, 1, 0, 0, 0, 0.01], ['vin', 'vin blanc', 'vin rouge', 'vin rose', 'vin blanc sec', 'vin de cuisine', 'vin cuit', 'champagne', 'cremant', 'marsala', 'vermouth', 'saké', 'sake', 'mirin'], {
    noEnergyCheck: true,
  }),
  e('biere', 'Bière, cidre', [42, 0.4, 3.3, 1, 0, 0, 0, 0.01], ['biere', 'biere blonde', 'biere brune', 'biere ambree', 'biere sans alcool', 'cidre', 'cidre brut', 'cidre doux'], {
    noEnergyCheck: true,
  }),
  e('alcool_fort', 'Alcool fort (cuisine)', [230, 0, 1, 1, 0, 0, 0, 0], ['porto', 'madere', 'cognac', 'rhum', 'calvados', 'whisky', 'armagnac', 'kirsch', 'alcool', 'grand marnier', 'cointreau', 'pastis', 'vodka', 'liqueur', 'amaretto', 'eau de vie'], {
    noEnergyCheck: true,
  }),
];
