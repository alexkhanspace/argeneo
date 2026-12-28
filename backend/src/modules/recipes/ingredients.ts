import type { AllergenCode, DietFlag, RecipeCourse, UnitCode } from '@shared/api-types';
import { ALLERGEN_CODES, DIET_FLAG_CODES, DIETS } from '../../domain/reference';
import { defaultGramsPerPiece, ingredientKey, normalizeUnit, normText, parseFrNumber } from '../../domain/units';

/**
 * Ingrédients de recette — fonctions PURES (testées dans ingredients.test.ts) :
 * clé de correspondance, lecture d'une ligne libre (« 200 g de penne »), libellé
 * d'affichage, produits de base (sel, poivre…), allergènes et marqueurs de régime
 * déduits des ingrédients, emoji et type de plat devinés.
 */

// =============================================================================
// Clé, unités
// =============================================================================

/** Remplace les ligatures (œ, æ) que la décomposition Unicode ne sépare pas. */
export function unligature(s: string): string {
  return s.replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/æ/g, 'ae').replace(/Æ/g, 'AE');
}

/** Clé de correspondance d'un ingrédient (« Œufs » -> « oeuf », « Pommes de terre » -> « pomme de terre »). */
export function keyOf(name: string): string {
  return ingredientKey(unligature(name));
}

/** Texte normalisé pour les comparaisons : minuscules, sans accents ni ligatures. */
export function normName(s: string): string {
  return normText(unligature(s));
}

/** Unités courantes absentes du référentiel, ramenées à un code connu. */
const EXTRA_UNIT_ALIASES: [RegExp, UnitCode][] = [
  [/^(brique|briques|briquette|briquettes|barquette|barquettes|bocal|bocaux|bouteille|bouteilles|canette|canettes|conserve|conserves|boite de conserve)$/, 'boite'],
  [/^(paquet|paquets|sachets?|enveloppe|enveloppes)$/, 'sachet'],
  [/^(cube|cubes|tablette|tablettes|plaquette|plaquettes|rouleau|rouleaux|morceau|morceaux|unite|unites|pieces?|tete|tetes)$/, 'piece'],
  [/^(cuillere|cuilleres|cuilleree|cuillerees|cuil|cuill|c\.)$/, 'cas'],
  [/^(cuillere a dessert|cuilleres a dessert|c\.? a dessert)$/, 'cac'],
  [/^(tasse|tasses|mug|mugs)$/, 'verre'],
  [/^(branche|branches|tige|tiges)$/, 'brin'],
  [/^(bouquet|bouquets)$/, 'botte'],
  [/^(litre|litres|lt|ltr)$/, 'l'],
];

/** normalizeUnit (domain/units) + quelques alias supplémentaires (« brique », « paquet », « cube »…). */
export function normalizeUnitLoose(raw: string | null | undefined): UnitCode | null {
  if (!raw) return null;
  const direct = normalizeUnit(raw);
  if (direct) return direct;
  const s = normName(raw).replace(/\.$/, '').trim();
  for (const [re, code] of EXTRA_UNIT_ALIASES) if (re.test(s)) return code;
  return null;
}

/** Unités de conditionnement : une « pièce » = un emballage du produit (boîte, pot, sachet). */
export function isPackagingUnit(unit: UnitCode | null | undefined): boolean {
  return unit === 'boite' || unit === 'pot' || unit === 'sachet';
}

/** Unités comptées (affichage arrondi à la demi-unité). */
const COUNT_UNITS = new Set<UnitCode>(['piece', 'gousse', 'tranche', 'botte', 'sachet', 'boite', 'pot', 'brin', 'feuille', 'noix', 'cas', 'cac', 'pincee', 'verre', 'bol', 'filet', 'poignee']);

// --- Poids à la pièce complémentaires (domain/units.ts couvre les plus courants) ---
const EXTRA_GRAMS_PER_PIECE: [RegExp, number][] = [
  [/^jaune d'oeuf/, 20],
  [/^blanc d'oeuf/, 35],
  [/^(cube de )?bouillon/, 10],
  [/^pate (brisee|feuilletee|sablee|a pizza)/, 230],
  [/^poulet( fermier| entier| roti| label rouge| jaune)*$/, 1500],
  [/^(pintade|canard)( entier| fermier)*$/, 1400],
  [/^sucre vanille/, 7.5],
  [/^levure (chimique|de boulanger|boulangere)/, 11],
  [/^(feuille de )?gelatine/, 2],
  [/^(aneth|persil|coriandre|ciboulette|estragon|menthe|basilic|romarin|sauge|cerfeuil)/, 1],
  [/^cornichon/, 8],
  [/^olive/, 4],
  [/^crevette/, 15],
  [/^gambas/, 35],
  [/^noix$/, 5],
  [/^(cote|cotelette|cote de porc)/, 200],
  [/^merguez/, 60],
  [/^chipolata/, 50],
  [/^(knack|saucisse de strasbourg|saucisse de francfort)/, 35],
  [/^saucisse de (toulouse|morteau|montbeliard)/, 150],
  [/^(pain (burger|hamburger|pita)|pita|bun)/, 70],
  [/^(galette de sarrasin|galette de ble noir)/, 60],
  [/^crepe/, 50],
  [/^(pave de boeuf|steak)( |$)/, 150],
  [/^filet de (cabillaud|colin|lieu|merlu|poisson|lotte|dorade|bar)/, 140],
  [/^(oignon nouveau|oignon blanc|cebette)/, 30],
  [/^gousse de vanille/, 3],
  [/^clou de girofle/, 0.1],
  [/^petit suisse/, 60],
  [/^croissant/, 60],
  [/^radis/, 10],
  [/^fraise/, 15],
  [/^figue/, 50],
  [/^(peche|nectarine|brugnon)/, 150],
  [/^abricot/, 45],
  [/^prune/, 40],
  [/^(clementine|mandarine)/, 80],
  [/^pamplemousse/, 350],
  [/^ananas/, 1500],
  [/^melon/, 1000],
  [/^chou( vert| blanc| rouge| frise| de milan)?$/, 1000],
  [/^(butternut|courge)/, 1200],
  [/^(potiron|potimarron)/, 1500],
  [/^celeri.?rave/, 700],
  [/^endive/, 120],
  [/^artichaut/, 300],
  [/^asperge/, 25],
  [/^(mozzarella|burrata)/, 125],
  [/^camembert/, 250],
  [/^reblochon/, 450],
  [/^(buche de chevre|crottin)/, 60],
  [/^lime$/, 60],
  [/^piment/, 10],
  [/^(pain|boule de pain)$/, 400],
];

/** Poids moyen d'une pièce pour une clé d'ingrédient (null si inconnu). */
export function gramsPerPieceFor(key: string): number | null {
  return defaultGramsPerPiece(key) ?? EXTRA_GRAMS_PER_PIECE.find(([re]) => re.test(key))?.[1] ?? null;
}

// =============================================================================
// Produits de base, ingrédients gratuits
// =============================================================================

const STAPLE_PATTERNS: RegExp[] = [
  /^(gros |fin )?sel( |$)/,
  /^fleur de sel/,
  /^poivre( |$)/,
  /^huile( |$)/,
  /^vinaigre( |$)/,
  /^(epice|quatre epice|4 epice|herbe de provence|herbes de provence|ras el hanout|curcuma|cumin|paprika|piment d'espelette|piment de cayenne|cannelle|muscade|noix de muscade|clou de girofle|gingembre en poudre|origan|laurier|feuille de laurier|thym|romarin|sauge|sarriette|bouquet garni|levure chimique|bicarbonate|sucre vanille|extrait de vanille|arome de vanille|maizena|fecule|curry en poudre|curry$|coriandre en poudre|graine de cumin|mélange d'epice|melange d'epice)/,
];

/** Produit de base qu'on a toujours (sel, poivre, huile, épices…) : chiffré, mais pas ajouté aux courses par défaut. */
export function isPantryStapleKey(key: string): boolean {
  return STAPLE_PATTERNS.some((re) => re.test(key));
}

/** Ingrédient qui ne s'achète pas (eau du robinet, glaçons) : coût nul, jamais dans la liste de courses. */
export function isNotPurchasedKey(key: string): boolean {
  return /^(eau( (froide|chaude|tiede|bouillante|salee|du robinet|fraiche|glacee|frai))?|glacon)$/.test(key);
}

// =============================================================================
// Allergènes et marqueurs de régime déduits des ingrédients
// =============================================================================

interface MarkerRule {
  /** Mots ou expressions (clé normalisée) ; mot entier, pluriel toléré. */
  words: string[];
  /** Exceptions : sous-chaînes de la clé qui annulent la règle. */
  not?: string[];
  allergens?: AllergenCode[];
  flags?: DietFlag[];
}

const VEGETAL = ['vegetal', 'vegetale', 'vegan', 'soja', 'tofu'];

const MARKER_RULES: MarkerRule[] = [
  // --- Porc ---------------------------------------------------------------------
  {
    words: ['porc', 'lardon', 'bacon', 'chorizo', 'saucisson', 'pancetta', 'coppa', 'guanciale', 'prosciutto', 'rillette', 'andouille', 'andouillette', 'boudin', 'chipolata', 'knack', 'cervelas', 'speck', 'lard', 'jambonneau', 'echine', 'travers', 'gelatine', 'mortadelle', 'rosette', 'chair a saucisse', 'filet mignon', 'pate de campagne', 'pate en croute', 'serrano', 'jambon cru', 'poitrine fumee', 'poitrine salee'],
    not: [...VEGETAL, 'de dinde', 'de poulet', 'de volaille', 'de veau', 'gelatine de poisson', 'agar'],
    flags: ['porc', 'viande'],
  },
  { words: ['jambon'], not: [...VEGETAL, 'dinde', 'poulet', 'volaille'], flags: ['porc', 'viande'] },
  { words: ['saucisse'], not: [...VEGETAL, 'volaille', 'poulet', 'dinde', 'veau'], flags: ['porc', 'viande'] },
  // --- Bœuf, veau ------------------------------------------------------------------
  {
    words: ['boeuf', 'steak', 'bavette', 'entrecote', 'faux-filet', 'faux filet', 'rumsteck', 'rumsteak', 'paleron', 'macreuse', 'veau', 'carpaccio', 'tournedos', 'onglet', 'basse cote', 'plat de cote', 'pot-au-feu', 'pot au feu', 'bourguignon', 'viande hachee', 'boulette de viande', 'bresaola', 'viande des grisons', 'pastrami', 'corned beef'],
    not: [...VEGETAL, 'steak de thon', 'steak de saumon', 'steak de chou', 'tomate coeur de boeuf', 'coeur de boeuf'],
    flags: ['boeuf', 'viande'],
  },
  // --- Volaille ----------------------------------------------------------------------
  {
    words: ['poulet', 'dinde', 'canard', 'pintade', 'chapon', 'volaille', 'magret', 'coquelet', 'poularde', 'oie', 'foie gras', 'aiguillette', 'nugget', 'caille'],
    not: [...VEGETAL, 'oeuf de caille'],
    flags: ['volaille', 'viande'],
  },
  // --- Agneau -----------------------------------------------------------------------
  { words: ['agneau', 'mouton', 'gigot', 'souris'], not: VEGETAL, flags: ['agneau', 'viande'] },
  { words: ['merguez'], not: VEGETAL, flags: ['agneau', 'boeuf', 'viande'] },
  // --- Autres viandes ---------------------------------------------------------------
  {
    words: ['viande', 'lapin', 'cheval', 'chevreuil', 'sanglier', 'gibier', 'lievre', 'biche', 'cerf', 'kebab', 'gyros', 'abats', 'rognon', 'foie de'],
    not: VEGETAL,
    flags: ['viande'],
  },
  { words: ['fond de veau', 'fond brun', 'fond de volaille'], allergens: ['gluten', 'celeri'], flags: ['viande'] },
  // --- Poissons ----------------------------------------------------------------------
  {
    words: ['poisson', 'saumon', 'thon', 'cabillaud', 'colin', 'merlu', 'lieu', 'dorade', 'daurade', 'bar', 'loup', 'sardine', 'maquereau', 'truite', 'sole', 'anchois', 'hareng', 'haddock', 'morue', 'fletan', 'eglefin', 'lotte', 'rouget', 'espadon', 'tilapia', 'panga', 'limande', 'raie', 'sprat', 'eperlan', 'nuoc mam', 'nuoc-mam', 'sauce poisson', 'oeuf de lump', 'tarama', 'brandade', 'rillette de thon', 'fumet de poisson', 'bonite', 'perche', 'brochet', 'sandre', 'carpe', 'anguille', 'mulet', 'turbot', 'saint-pierre', 'merlan', 'cuisse de grenouille'],
    not: ['sans poisson'],
    flags: ['poisson'],
    allergens: ['poissons'],
  },
  { words: ['surimi'], flags: ['poisson'], allergens: ['poissons', 'oeufs', 'crustaces'] },
  // --- Fruits de mer ----------------------------------------------------------------
  {
    words: ['crevette', 'gambas', 'langoustine', 'homard', 'crabe', 'ecrevisse', 'langouste', 'tourteau', 'araignee de mer', 'scampi'],
    flags: ['fruits_de_mer'],
    allergens: ['crustaces'],
  },
  {
    words: ['moule', 'huitre', 'saint-jacque', 'saint jacque', 'st jacque', 'calamar', 'calmar', 'encornet', 'seiche', 'poulpe', 'palourde', 'coque', 'bulot', 'bigorneau', 'escargot', 'petoncle', 'clam', 'vongole', 'couteaux de mer', 'praire'],
    not: ['oeuf a la coque', 'oeuf coque', 'moule a', 'coque de'],
    flags: ['fruits_de_mer'],
    allergens: ['mollusques'],
  },
  { words: ['fruit de mer', 'fruits de mer', 'cocktail de la mer', 'paella'], flags: ['fruits_de_mer'], allergens: ['crustaces', 'mollusques'] },
  // --- Œufs ---------------------------------------------------------------------------
  {
    words: ['oeuf', 'jaune d\'oeuf', 'blanc d\'oeuf', 'mayonnaise', 'meringue', 'aioli', 'pate fraiche', 'pate aux oeufs', 'boudoir', 'genoise', 'biscuit a la cuiller', 'biscuit cuiller', 'madeleine', 'pate a choux', 'oeufs de caille'],
    not: ['sans oeuf', 'oeuf de lump', 'oeufs de lump'],
    flags: ['oeuf'],
    allergens: ['oeufs'],
  },
  { words: ['brioche', 'pain brioche', 'pain au lait'], flags: ['oeuf', 'laitier', 'gluten'], allergens: ['oeufs', 'lait', 'gluten'] },
  // --- Lait -----------------------------------------------------------------------------
  {
    words: ['lait', 'creme', 'beurre', 'fromage', 'gruyere', 'emmental', 'emmenthal', 'comte', 'parmesan', 'parmigiano', 'grana padano', 'pecorino', 'mozzarella', 'burrata', 'feta', 'chevre', 'roquefort', 'camembert', 'brie', 'reblochon', 'raclette', 'mascarpone', 'ricotta', 'yaourt', 'yogourt', 'petit suisse', 'petit-suisse', 'bechamel', 'mimolette', 'cantal', 'beaufort', 'tomme', 'morbier', 'munster', 'gorgonzola', 'cheddar', 'edam', 'gouda', 'saint-nectaire', 'boursin', 'kiri', 'chantilly', 'ghee', 'babeurre', 'lactose', 'lactoserum', 'faisselle', 'skyr', 'kefir', 'cancoillotte', 'fourme', 'bleu d\'auvergne', 'maroilles', 'ossau', 'abondance', 'coulommier', 'chaource', 'epoisse', 'neufchatel', 'philadelphia', 'cream cheese', 'dulce de leche', 'chocolat au lait', 'chocolat blanc', 'ganache', 'quatre fromage', '4 fromage', 'fondue', 'mont d\'or', 'vacherin', 'halloumi', 'scamorza', 'provolone', 'manchego', 'tome', 'pesto'],
    not: ['lait de coco', 'lait d\'amande', 'lait de soja', 'lait d\'avoine', 'lait de riz', 'lait vegetal', 'lait de noisette', 'lait de cajou', 'creme de coco', 'creme de soja', 'creme vegetale', 'creme de marron', 'creme de balsamique', 'creme de cassis', 'creme de riz', 'creme d\'avoine', 'beurre de cacahuete', 'beurre d\'arachide', 'beurre de cacao', 'beurre vegetal', 'beurre de karite', 'beurre de noix', 'beurre d\'amande', 'fromage vegetal', 'fromage vegan', 'carotte rape', 'chou rape', 'celeri rape', 'coco rape', 'noix de coco', 'gingembre rape', 'zeste rape', 'betterave rape', 'pomme de terre rape'],
    flags: ['laitier'],
    allergens: ['lait'],
  },
  // --- Gluten ---------------------------------------------------------------------------
  {
    words: ['farine', 'pate', 'penne', 'spaghetti', 'tagliatelle', 'fusilli', 'coquillette', 'macaroni', 'lasagne', 'farfalle', 'linguine', 'rigatoni', 'tortellini', 'ravioli', 'gnocchi', 'vermicelle', 'nouille', 'torsade', 'papardelle', 'pappardelle', 'conchiglie', 'orecchiette', 'cannelloni', 'pain', 'baguette', 'pain de mie', 'chapelure', 'biscotte', 'semoule', 'couscous', 'boulgour', 'ble', 'orge', 'seigle', 'epeautre', 'avoine', 'biere', 'crouton', 'tortilla', 'wrap', 'biscuit', 'speculoos', 'gaufre', 'crepe', 'pain d\'epice', 'cracker', 'panure', 'pane', 'panee', 'bechamel', 'seitan', 'sauce soja', 'pita', 'naan', 'bun', 'muffin', 'kamut', 'petit beurre', 'ebly', 'brick', 'filo', 'croissant', 'blini', 'cake', 'gateau', 'sablé', 'sable', 'cookie', 'pizza', 'quiche', 'tarte', 'feuillete', 'gressin', 'polenta au ble', 'panko', 'udon', 'ramen', 'soba', 'nugget', 'cordon bleu'],
    not: ['sans gluten', 'farine de riz', 'farine de mais', 'farine de sarrasin', 'farine de ble noir', 'farine de pois chiche', 'farine de coco', 'farine d\'amande', 'farine de chataigne', 'farine de lentille', 'farine de manioc', 'nouille de riz', 'vermicelle de riz', 'galette de riz', 'galette de sarrasin', 'tortilla de mais', 'pain sans gluten', 'pate de curry', 'pate d\'amande', 'pate a tartiner', 'pate de fruit', 'pate d\'arachide', 'pate de piment', 'pate de sesame', 'pate de tamarin', 'pate de datte', 'pate de campagne', 'pate de foie', 'pate de lapin', 'pate de canard', 'pate de miso', 'pate de tomate', 'pate de riz', 'biere sans', 'sucre d\'orge', 'crepe de sarrasin', 'crepe de riz', 'sable de'],
    flags: ['gluten'],
    allergens: ['gluten'],
  },
  // --- Alcool ---------------------------------------------------------------------------
  {
    words: ['vin', 'biere', 'cidre', 'rhum', 'cognac', 'calvados', 'porto', 'madere', 'marsala', 'whisky', 'whiskey', 'vodka', 'kirsch', 'liqueur', 'grand marnier', 'cointreau', 'champagne', 'armagnac', 'pastis', 'vermouth', 'sake', 'mirin', 'gin', 'tequila', 'amaretto', 'baileys', 'creme de cassis', 'prosecco', 'muscat', 'xeres', 'sherry', 'limoncello', 'cachaca', 'ricard', 'martini', 'noilly', 'eau de vie', 'eau-de-vie', 'mousseux', 'cremant', 'bourbon', 'brandy', 'sangria'],
    not: ['sans alcool', 'vinaigre', 'raisin muscat'],
    flags: ['alcool'],
  },
  // --- Sulfites -------------------------------------------------------------------------
  {
    words: ['vin', 'vinaigre', 'champagne', 'cidre', 'porto', 'madere', 'xeres', 'abricot sec', 'raisin sec', 'fruit sec', 'pruneau', 'vinaigrette', 'moutarde', 'cornichon', 'capre', 'cremant', 'mousseux', 'prosecco', 'marsala', 'vermouth'],
    not: ['sans sulfite'],
    allergens: ['sulfites'],
  },
  // --- Miel ---------------------------------------------------------------------------
  { words: ['miel', 'hydromel', 'pain d\'epice'], flags: ['miel'] },
  // --- Moutarde -------------------------------------------------------------------------
  { words: ['moutarde', 'mayonnaise', 'vinaigrette', 'remoulade', 'graine de moutarde', 'sauce gribiche', 'sauce tartare'], allergens: ['moutarde'] },
  // --- Céleri ---------------------------------------------------------------------------
  { words: ['celeri', 'celeri-rave', 'celeri rave', 'celeri branche', 'bouillon', 'court-bouillon', 'court bouillon', 'sel de celeri'], allergens: ['celeri'] },
  // --- Fruits à coque -------------------------------------------------------------------
  {
    words: ['noix', 'amande', 'noisette', 'pistache', 'cajou', 'pecan', 'macadamia', 'noix du bresil', 'praline', 'pralin', 'nougat', 'frangipane', 'massepain', 'gianduja', 'pate d\'amande', 'poudre d\'amande', 'nutella', 'pate a tartiner', 'pesto', 'lait d\'amande', 'lait de noisette', 'lait de cajou', 'financier', 'calisson'],
    not: ['noix de coco', 'noix de muscade', 'noix de beurre', 'noix de saint', 'noix de st', 'noix de veau', 'noix de jambon', 'muscade'],
    allergens: ['fruits_a_coque'],
  },
  // --- Arachides --------------------------------------------------------------------------
  { words: ['cacahuete', 'cacahouete', 'arachide', 'beurre de cacahuete', 'huile d\'arachide', 'pate d\'arachide', 'satay', 'mafe'], allergens: ['arachides'] },
  // --- Soja -------------------------------------------------------------------------------
  { words: ['soja', 'tofu', 'edamame', 'tempeh', 'miso', 'sauce soja', 'tamari', 'shoyu', 'teriyaki'], allergens: ['soja'] },
  // --- Sésame -----------------------------------------------------------------------------
  { words: ['sesame', 'tahini', 'tahin', 'houmous', 'hoummous', 'humus', 'gomasio', 'halva'], allergens: ['sesame'] },
  // --- Lupin ------------------------------------------------------------------------------
  { words: ['lupin'], allergens: ['lupin'] },
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const RULE_REGEXES = MARKER_RULES.map((rule) => ({
  rule,
  re: new RegExp(`(?:^|[\\s'-])(?:${rule.words.map((w) => escapeRe(normName(w))).join('|')})(?:s|x)?(?=$|[\\s'-])`),
}));

/** Allergènes et marqueurs de régime présents dans un ensemble d'ingrédients (clés normalisées). */
export function inferMarkers(keys: string[]): { allergens: AllergenCode[]; dietFlags: DietFlag[] } {
  const allergens = new Set<AllergenCode>();
  const flags = new Set<DietFlag>();
  for (const raw of keys) {
    const key = normName(raw);
    if (!key) continue;
    const keyFlags = new Set<DietFlag>();
    for (const { rule, re } of RULE_REGEXES) {
      if (!re.test(key)) continue;
      if (rule.not?.some((n) => key.includes(normName(n)))) continue;
      rule.allergens?.forEach((a) => allergens.add(a));
      rule.flags?.forEach((f) => keyFlags.add(f));
    }
    // Produit laitier « sans lactose » : toujours l'allergène lait (protéines), mais compatible avec le régime sans lactose.
    if (key.includes('sans lactose')) keyFlags.delete('laitier');
    keyFlags.forEach((f) => flags.add(f));
  }
  return normalizeMarkers([...allergens], [...flags]);
}

const MEAT_FLAGS: DietFlag[] = ['porc', 'boeuf', 'volaille', 'agneau'];

/**
 * Cohérence allergènes <-> marqueurs : une viande pose « viande », un produit laitier
 * l'allergène lait, l'œuf et le poisson dans les deux sens, crustacés/mollusques
 * « fruits de mer ». Sortie dédoublonnée, dans l'ordre du référentiel.
 */
export function normalizeMarkers(allergens: readonly string[], flags: readonly string[]): { allergens: AllergenCode[]; dietFlags: DietFlag[] } {
  const a = new Set<string>(allergens);
  const f = new Set<string>(flags);
  if (MEAT_FLAGS.some((m) => f.has(m))) f.add('viande');
  if (f.has('laitier')) a.add('lait');
  if (f.has('oeuf')) a.add('oeufs');
  if (a.has('oeufs')) f.add('oeuf');
  if (f.has('gluten')) a.add('gluten');
  if (a.has('gluten')) f.add('gluten');
  if (f.has('poisson')) a.add('poissons');
  if (a.has('poissons')) f.add('poisson');
  if (a.has('crustaces') || a.has('mollusques')) f.add('fruits_de_mer');
  return {
    allergens: ALLERGEN_CODES.filter((c) => a.has(c)),
    dietFlags: DIET_FLAG_CODES.filter((c) => f.has(c)),
  };
}

/**
 * Ce qu'il faut exclure pour un groupe de personnes : leurs allergènes (et les
 * marqueurs correspondants) et les marqueurs exclus par leurs régimes (et les
 * allergènes correspondants, ex. sans gluten -> gluten).
 */
export function exclusionsFor(persons: { allergens: readonly string[]; diets: readonly string[] }[]): {
  allergens: AllergenCode[];
  flags: DietFlag[];
} {
  const a = new Set<string>();
  const f = new Set<string>();
  const dietMap = new Map(DIETS.map((d) => [d.code as string, d.excludes]));
  for (const p of persons) {
    for (const code of p.allergens) a.add(code);
    for (const d of p.diets) for (const flag of dietMap.get(d) ?? []) f.add(flag);
  }
  if (a.has('oeufs')) f.add('oeuf');
  if (a.has('lait')) f.add('laitier');
  if (a.has('gluten')) f.add('gluten');
  if (a.has('poissons')) f.add('poisson');
  if (a.has('crustaces') || a.has('mollusques')) f.add('fruits_de_mer');
  if (f.has('gluten')) a.add('gluten');
  if (f.has('oeuf')) a.add('oeufs');
  if (f.has('poisson')) a.add('poissons');
  return {
    allergens: ALLERGEN_CODES.filter((c) => a.has(c)),
    flags: DIET_FLAG_CODES.filter((c) => f.has(c)),
  };
}

/** Une recette est-elle compatible avec ces exclusions ? */
export function isCompatible(recipe: { allergens: readonly string[]; dietFlags: readonly string[] }, ex: { allergens: readonly string[]; flags: readonly string[] }): boolean {
  return !recipe.allergens.some((a) => ex.allergens.includes(a as AllergenCode)) && !recipe.dietFlags.some((f) => ex.flags.includes(f as DietFlag));
}

// =============================================================================
// Lecture d'une ligne d'ingrédient (« 200 g de penne », « 2 oignons, émincés »)
// =============================================================================

export interface ParsedIngredient {
  name: string;
  quantity: number | null;
  unit: UnitCode | null;
  note: string | null;
}

const NUMBER_WORDS: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  onze: 11,
  douze: 12,
  quinze: 15,
  vingt: 20,
  trente: 30,
  quarante: 40,
  cinquante: 50,
  soixante: 60,
  cent: 100,
  demi: 0.5,
  'un demi': 0.5,
  'une demi': 0.5,
  'un quart': 0.25,
  'une douzaine': 12,
  'une demi-douzaine': 6,
  'une demi douzaine': 6,
};
const NUMBER_WORD_RE = new RegExp(
  `^(${Object.keys(NUMBER_WORDS)
    .sort((a, b) => b.length - a.length)
    .map(escapeRe)
    .join('|')})(?=\\s|$)`,
  'i',
);

const QTY_RE = /^(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?\s*[½¼¾]|\d+(?:[.,]\d+)?|[½¼¾])(?:\s*(?:à|a|-|–|ou)\s*(\d+(?:[.,]\d+)?))?/;

function parseQtyToken(tok: string): number | null {
  const t = tok.replace(/\s+/g, ' ').trim();
  const withFrac = /^(\d+(?:[.,]\d+)?)\s*([½¼¾])$/.exec(t);
  if (withFrac) {
    const frac = withFrac[2] === '½' ? 0.5 : withFrac[2] === '¼' ? 0.25 : 0.75;
    const base = parseFrNumber(withFrac[1]);
    return base == null ? null : base + frac;
  }
  return parseFrNumber(t);
}

/** Liquides qu'on verse « en filet » (sinon « filet » désigne un morceau : filet de poulet). */
const FILET_LIQUIDS = /^(huile|vinaigre|citron|jus|creme|lait|sauce|miel|sirop|eau|vin|balsamique|tabasco|worcestershire|sirop|nuoc|soja)/;

function stripPartitive(s: string): string {
  return s.replace(/^(de la |de l'|de l’|des |du |de |d'|d’)\s*/i, '').trim();
}

/** Extrait la remarque (parenthèses, « , émincés ») d'un nom d'ingrédient. */
function splitNote(raw: string): { name: string; note: string | null } {
  let name = raw.trim();
  const notes: string[] = [];
  name = name.replace(/\(([^)]*)\)/g, (_m, inner: string) => {
    if (inner.trim()) notes.push(inner.trim());
    return ' ';
  });
  const comma = name.indexOf(',');
  if (comma > 0) {
    const rest = name.slice(comma + 1).trim();
    if (rest) notes.push(rest);
    name = name.slice(0, comma);
  }
  name = name.replace(/\s+/g, ' ').replace(/[.;:]+$/, '').trim();
  return { name, note: notes.length ? notes.join(', ').slice(0, 200) : null };
}

/** Met en minuscule la première lettre d'un nom commun (« Penne » -> « penne »), garde les sigles. */
export function tidyName(name: string): string {
  const s = name.replace(/\s+/g, ' ').trim();
  if (!s) return s;
  const firstWord = s.split(/[\s'-]/)[0];
  if (firstWord.length >= 2 && firstWord === firstWord.toUpperCase() && /[A-Z]/.test(firstWord)) return s;
  return s.charAt(0).toLocaleLowerCase('fr-FR') + s.slice(1);
}

/**
 * Lit une ligne libre d'ingrédient : « 200 g de penne », « 2 oignons, émincés »,
 * « 1 c. à soupe d'huile d'olive », « une pincée de sel », « ½ citron »,
 * « Penne : 200 g », « sel ». Sans quantité, `quantity` vaut null.
 */
export function parseIngredientText(line: string): ParsedIngredient {
  let s = line
    .replace(/^[\s\-–—•*·+>]+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Quantité en fin de ligne : « Penne : 200 g »
  const tail = /^(.*?[^\d\s,.])\s*[:–-]?\s+(\d+(?:[.,]\d+)?)\s*(g|kg|mg|ml|cl|dl|l)\.?$/i.exec(s);
  if (tail && !QTY_RE.test(s)) {
    const { name, note } = splitNote(tail[1]);
    return { name: tidyName(name), quantity: parseFrNumber(tail[2]), unit: normalizeUnit(tail[3]), note };
  }

  // « un peu de sel », « quelques feuilles de basilic » : quantité non précisée
  const vague = /^(un peu d['’]|un peu de |un peu |quelques |un soup[çc]on d['’]|un soup[çc]on de |un trait d['’]|un trait de |du |de la |de l['’]|des )/i.exec(s);
  if (vague) {
    const { name, note } = splitNote(stripPartitive(s.slice(vague[0].length)));
    return { name: tidyName(name), quantity: null, unit: null, note };
  }

  let quantity: number | null = null;
  const qm = QTY_RE.exec(s);
  if (qm) {
    quantity = parseQtyToken(qm[1]);
    if (qm[2]) {
      const upper = parseFrNumber(qm[2]);
      if (upper != null && quantity != null && upper > quantity) quantity = upper;
    }
    s = s.slice(qm[0].length).trim();
  } else {
    const wm = NUMBER_WORD_RE.exec(s);
    if (wm) {
      quantity = NUMBER_WORDS[wm[1].toLowerCase()] ?? null;
      s = s.slice(wm[0].length).trim();
    }
  }
  // « 2 x 100 g » -> 200 g
  const times = /^[x×*]\s*(\d+(?:[.,]\d+)?)\s*(.*)$/i.exec(s);
  if (quantity != null && times) {
    const n = parseFrNumber(times[1]);
    if (n != null) {
      quantity *= n;
      s = times[2].trim();
    }
  }

  let unit: UnitCode | null = null;
  if (quantity != null && s) {
    const spaced = s.replace(/\b([dlDL])['’]\s*/g, "$1' ");
    const tokens = spaced.split(' ');
    for (let k = Math.min(5, tokens.length); k >= 1; k--) {
      const cand = tokens.slice(0, k).join(' ').replace(/[,;:]$/, '');
      const u = normalizeUnitLoose(cand);
      if (!u) continue;
      const restText = stripPartitive(tokens.slice(k).join(' ').replace(/\s'/g, "'").replace(/\b([dl])' /gi, "$1'"));
      if (!restText) {
        // « 3 noix », « 2 filets » : le mot était le nom, pas l'unité.
        break;
      }
      if (u === 'filet' && !FILET_LIQUIDS.test(normName(restText))) break;
      unit = u;
      s = restText;
      break;
    }
  }
  s = stripPartitive(s);
  const { name, note } = splitNote(s);
  return { name: tidyName(name), quantity: quantity != null && quantity > 0 ? quantity : null, unit, note };
}

/** La ligne commence-t-elle par une quantité (chiffre, fraction ou nombre en lettres) ? */
export function startsWithQuantity(line: string): boolean {
  const s = line.replace(/^[\s\-–—•*·+>]+/, '').trim();
  return QTY_RE.test(s) || NUMBER_WORD_RE.test(s);
}

// =============================================================================
// Affichage (« 200 g de penne », « 2 oignons », « 1 c. à soupe d'huile d'olive »)
// =============================================================================

const UNIT_LABELS: Record<UnitCode, [string, string]> = {
  g: ['g', 'g'],
  kg: ['kg', 'kg'],
  mg: ['mg', 'mg'],
  ml: ['ml', 'ml'],
  cl: ['cl', 'cl'],
  dl: ['dl', 'dl'],
  l: ['L', 'L'],
  piece: ['', ''],
  cas: ['c. à soupe', 'c. à soupe'],
  cac: ['c. à café', 'c. à café'],
  pincee: ['pincée', 'pincées'],
  gousse: ['gousse', 'gousses'],
  tranche: ['tranche', 'tranches'],
  botte: ['botte', 'bottes'],
  sachet: ['sachet', 'sachets'],
  boite: ['boîte', 'boîtes'],
  pot: ['pot', 'pots'],
  verre: ['verre', 'verres'],
  bol: ['bol', 'bols'],
  brin: ['brin', 'brins'],
  feuille: ['feuille', 'feuilles'],
  filet: ['filet', 'filets'],
  noix: ['noix', 'noix'],
  poignee: ['poignée', 'poignées'],
};

/** Libellé FR d'une unité (singulier/pluriel). */
export function unitLabel(unit: UnitCode, qty: number): string {
  const [one, many] = UNIT_LABELS[unit];
  return qty >= 2 ? many : one;
}

/** Nombre au format français, arrondi pour l'affichage (unités comptées : à la demi-unité). */
export function formatQuantityFr(qty: number, unit: UnitCode | null = null): string {
  let n = qty;
  if (unit == null || COUNT_UNITS.has(unit)) n = Math.max(0.5, Math.round(qty * 2) / 2);
  else if (n >= 100) n = Math.round(n / 5) * 5;
  else if (n >= 10) n = Math.round(n);
  else if (unit === 'kg' || unit === 'l') n = Math.round(n * 100) / 100;
  else n = Math.round(n * 10) / 10;
  if (n === 0) n = qty;
  return String(n).replace('.', ',');
}

/** « de penne », « d'huile », « de haricots » (h aspiré). */
export function withDe(name: string): string {
  return /^([aeiouéèêëàâäîïôöûüœæ]|huile|herbe|huître|huitre|hysope)/i.test(name) ? `d'${name}` : `de ${name}`;
}

const PREPOSITIONS = new Set(['de', 'd', 'du', 'des', 'à', 'a', 'au', 'aux', 'en', 'et', 'ou', 'pour', 'sans', 'avec', 'la', 'le', 'les']);

function pluralWord(w: string): string {
  if (/[sxz]$/i.test(w) || w.length < 2) return w;
  if (/^(chou|genou|caillou|bijou|hibou|joujou|pou)$/i.test(w)) return w + 'x';
  if (/(eau|au|eu)$/i.test(w) && !/^(pneu|bleu)$/i.test(w)) return w + 'x';
  return w + 's';
}

function singularWord(w: string): string {
  if (w.length <= 3) return w;
  if (/^choux$/i.test(w)) return w.slice(0, -1);
  if (/(eaux|aux|oux)$/i.test(w)) return w.slice(0, -1);
  if (/s$/i.test(w) && !/(ss|us|is|os|as|ès)$/i.test(w)) return w.slice(0, -1);
  return w;
}

/** Accorde le groupe nominal de tête (jusqu'à la première préposition) : « pomme de terre » -> « pommes de terre ». */
export function agreeName(name: string, qty: number): string {
  const parts = name.split(' ');
  const out: string[] = [];
  let head = true;
  for (const p of parts) {
    const bare = p.replace(/^([dl])['’]/i, '');
    if (head && (PREPOSITIONS.has(bare.toLowerCase()) || /^[dl]['’]/i.test(p) || /\d/.test(p))) head = false;
    if (head && /^[\p{L}-]+$/u.test(p)) out.push(qty >= 2 ? pluralWord(p) : singularWord(p));
    else out.push(p);
  }
  return out.join(' ');
}

/** Libellé d'affichage d'un ingrédient (« 200 g de penne », « 2 oignons », « sel »). */
export function formatIngredientDisplay(name: string, quantity: number | null, unit: UnitCode | null): string {
  const n = tidyName(name);
  if (quantity == null || !Number.isFinite(quantity) || quantity <= 0) {
    return unit && unit !== 'piece' ? `${n} (${UNIT_LABELS[unit][0]})` : n;
  }
  // 1500 g -> « 1,5 kg », 1250 ml -> « 1,25 L »
  if ((unit === 'g' || unit === 'ml') && quantity >= 1000) {
    return formatIngredientDisplay(name, quantity / 1000, unit === 'g' ? 'kg' : 'l');
  }
  const q = formatQuantityFr(quantity, unit);
  const shown = Number(q.replace(',', '.'));
  const qText = q === '0,5' && (unit == null || COUNT_UNITS.has(unit)) ? '½' : q;
  if (!unit || unit === 'piece') return `${qText} ${agreeName(n, shown)}`;
  return `${qText} ${unitLabel(unit, shown)} ${withDe(n)}`;
}

// =============================================================================
// Emoji et type de plat devinés (brouillons sans IA)
// =============================================================================

const EMOJI_RULES: [RegExp, string][] = [
  [/(pate|spaghetti|penne|tagliatelle|carbonara|bolognaise|lasagne|macaroni|fusilli|linguine|ravioli)/, '🍝'],
  [/(pizza)/, '🍕'],
  [/(burger|hamburger)/, '🍔'],
  [/(soupe|veloute|potage|bouillon|minestrone|gaspacho)/, '🥣'],
  [/(salade)/, '🥗'],
  [/(crepe|pancake|galette)/, '🥞'],
  [/(gateau|cake|fondant|brownie|moelleux|cheesecake)/, '🍰'],
  [/(tarte|quiche|tourte|clafoutis)/, '🥧'],
  [/(cookie|biscuit|sable)/, '🍪'],
  [/(mousse au chocolat|chocolat)/, '🍫'],
  [/(curry|dahl|dal|tikka|massala|masala)/, '🍛'],
  [/(chili|tacos|fajita|burrito|enchilada)/, '🌮'],
  [/(sushi|maki)/, '🍣'],
  [/(riz|risotto|paella)/, '🍚'],
  [/(omelette|oeuf)/, '🍳'],
  [/(croque|sandwich|panini|wrap)/, '🥪'],
  [/(gratin|hachis|parmentier|tartiflette|lasagne)/, '🥘'],
  [/(poulet|volaille|dinde|canard)/, '🍗'],
  [/(saumon|poisson|cabillaud|thon|colin|truite|sardine)/, '🐟'],
  [/(crevette|gambas|moule|fruits de mer)/, '🦐'],
  [/(boeuf|steak|bavette|entrecote|roti)/, '🥩'],
  [/(porc|saucisse|jambon)/, '🥓'],
  [/(champignon)/, '🍄'],
  [/(pomme de terre|patate|frite)/, '🥔'],
  [/(lentille|haricot|pois chiche)/, '🫘'],
  [/(pomme|poire|fruit|compote|crumble)/, '🍎'],
];

export function guessEmoji(title: string, keys: string[] = []): string {
  const t = normName(title);
  for (const [re, e] of EMOJI_RULES) if (re.test(t)) return e;
  const k = keys.map(normName).join(' ');
  for (const [re, e] of EMOJI_RULES) if (re.test(k)) return e;
  return '🍽️';
}

export function guessCourse(title: string): RecipeCourse {
  const t = normName(title);
  if (/(soupe|veloute|potage|minestrone|gaspacho|bouillon)/.test(t)) return 'soup';
  if (/(salade de fruit|gateau|cake|fondant|brownie|moelleux|cheesecake|tarte (aux|au|a la) (pomme|poire|fraise|citron|chocolat|abricot|prune|myrtille|framboise)|tarte tatin|crepe|mousse au chocolat|tiramisu|clafoutis|flan|cookie|muffin|creme brulee|creme dessert|compote|riz au lait|ile flottante|panna cotta|crumble|dessert|glace|sorbet|charlotte|madeleine|financier|far breton|gaufre|beignet)/.test(t))
    return 'dessert';
  if (/^salade|salade (verte|composee|nicoise|cesar|de)/.test(t)) return 'salad';
  if (/(petit[- ]dejeuner|porridge|granola|pancake)/.test(t)) return 'breakfast';
  return 'main';
}
