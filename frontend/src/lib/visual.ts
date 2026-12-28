/**
 * Visuels déterministes : dégradés harmonieux et emojis de nourriture, pour tous les
 * replis quand il n'y a pas de photo (recettes, produits, articles libres).
 *
 *   gradientFor('Gratin dauphinois').background  -> 'radial-gradient(…), linear-gradient(…)'
 *   foodEmojiFor('Pâtes au saumon')               -> '🍝'
 */
import type { MealSlot, RecipeCourse } from '@shared/api-types';

/** Hash 32 bits (FNV-1a) stable d'une chaîne. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Normalise un texte FR pour la recherche : minuscules, sans accents, ligatures, séparateurs -> espace. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Dégradés
// ---------------------------------------------------------------------------

export interface FoodGradient {
  /** Nom de la palette (débogage, tests). */
  name: string;
  from: string;
  to: string;
  /** Couleur des formes décoratives (blobs). */
  accent: string;
  /** Angle du dégradé linéaire (degrés). */
  angle: number;
  /** Valeur CSS prête à l'emploi pour `background`. */
  background: string;
}

const PALETTES: { name: string; from: string; to: string; accent: string }[] = [
  { name: 'tomate', from: '#FFC4B0', to: '#F2694C', accent: '#FFE1D6' },
  { name: 'abricot', from: '#FFE3A3', to: '#F79A45', accent: '#FFF1CF' },
  { name: 'basilic', from: '#D2F2C9', to: '#5CB867', accent: '#ECFAE6' },
  { name: 'myrtille', from: '#D2DAFF', to: '#7387F5', accent: '#EBEFFF' },
  { name: 'aubergine', from: '#E9D0FF', to: '#9C6ADB', accent: '#F5EBFF' },
  { name: 'framboise', from: '#FFD0DB', to: '#EC6684', accent: '#FFE8EE' },
  { name: 'pistache', from: '#F1F5B0', to: '#9FCF63', accent: '#F9FBDA' },
  { name: 'caramel', from: '#F8DFC0', to: '#D8925A', accent: '#FCEEDC' },
  { name: 'corail', from: '#FFDDB5', to: '#FF7C6B', accent: '#FFEEDA' },
  { name: 'lagon', from: '#C7F1EA', to: '#43AFC4', accent: '#E4F9F5' },
  { name: 'figue', from: '#F5D0C3', to: '#B5637A', accent: '#FBE7E0' },
  { name: 'miel', from: '#FFEDB8', to: '#EFAA2C', accent: '#FFF6DA' },
];

/** Dégradé chaud et déterministe pour une graine (titre de recette, id…). */
export function gradientFor(seed: string | number | null | undefined): FoodGradient {
  const h = hashString(String(seed ?? 'kourses'));
  const p = PALETTES[h % PALETTES.length];
  const angle = 120 + ((h >>> 8) % 5) * 15; // 120° … 180°
  const hx = 18 + ((h >>> 12) % 5) * 10; // position du reflet
  const background = `radial-gradient(120% 90% at ${hx}% 8%, ${p.accent}cc 0%, transparent 55%), linear-gradient(${angle}deg, ${p.from} 0%, ${p.to} 100%)`;
  return { name: p.name, from: p.from, to: p.to, accent: p.accent, angle, background };
}

/** Teinte d'accent (une des couleurs de la marque) déterministe pour une graine. */
export type BrandTone = 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine';
const TONES: BrandTone[] = ['tomato', 'basil', 'saffron', 'blueberry', 'aubergine'];
export function toneFor(seed: string | number | null | undefined): BrandTone {
  return TONES[hashString(String(seed ?? '')) % TONES.length];
}

// ---------------------------------------------------------------------------
// Emojis
// ---------------------------------------------------------------------------

/**
 * Règles : hors alimentaire d'abord (prioritaires : le parfum « citron » d'un liquide vaisselle
 * ne doit pas donner 🍋), puis plats, produits transformés, protéines, fruits et légumes,
 * épicerie, boissons. Voir findEmoji pour l'arbitrage entre règles alimentaires.
 */
const NON_FOOD_RULES: [string, string[]][] = [
  ['🧻', ['papier toilette', 'essuie tout', 'mouchoir', 'sopalin']],
  ['🪥', ['dentifrice', 'brosse a dents', 'bain de bouche', 'fil dentaire']],
  ['🧼', ['savon', 'gel douche', 'gel lavant']],
  ['🧴', ['shampoing', 'shampooing', 'apres shampoing', 'creme hydratante', 'creme solaire', 'creme mains', 'lait corps', 'deodorant', 'gel coiffant', 'demaquillant', 'hygiene', 'coton', 'lotion']],
  ['🪒', ['rasoir', 'mousse a raser']],
  ['🧷', ['couche', 'lingette']],
  ['🍼', ['biberon', 'lait infantile', 'petit pot', 'bebe']],
  ['🧺', ['lessive', 'adoucissant', 'detachant', 'linge']],
  ['🧽', ['liquide vaisselle', 'lave vaisselle', 'eponge', 'nettoyant', 'javel', 'entretien', 'detergent', 'degraissant', 'vinaigre blanc', 'desinfectant', 'serpillere', 'vaisselle']],
  ['🗑️', ['sac poubelle', 'sacs poubelle', 'poubelle']],
  ['💡', ['ampoule']],
  ['🔋', ['pile', 'batterie']],
  ['🐾', ['croquette', 'litiere', 'patee', 'chat', 'chien', 'animaux']],
  ['💐', ['fleur', 'bouquet']],
  ['🧯', ['allumette', 'briquet']],
  ['📦', ['aluminium', 'film alimentaire', 'papier cuisson', 'congelation']],
];

const FOOD_RULES: [string, string[]][] = [
  // Plats
  ['🍓', ['salade de fruits']],
  ['🍮', ['riz au lait', 'creme brulee', 'creme dessert', 'creme caramel', 'flan', 'panna cotta', 'ile flottante', 'semoule au lait', 'creme anglaise']],
  ['🍕', ['pizza', 'calzone']],
  ['🍔', ['burger', 'hamburger', 'cheeseburger']],
  ['🌭', ['hot dog', 'saucisse', 'merguez', 'chipolata', 'knacki', 'francfort']],
  ['🥪', ['croque monsieur', 'croque madame', 'croque', 'sandwich', 'panini', 'club']],
  ['🌯', ['wrap', 'burrito']],
  ['🥙', ['kebab', 'pita', 'gyros', 'shawarma']],
  ['🧆', ['falafel', 'houmous', 'hummus', 'boulette']],
  ['🌮', ['tacos', 'taco', 'chili', 'fajita', 'nachos', 'quesadilla', 'enchilada']],
  ['🍛', ['curry', 'dahl', 'dal', 'tikka', 'masala', 'colombo', 'biryani', 'korma']],
  ['🍜', ['nouille', 'ramen', 'pho', 'pad thai', 'udon', 'soba', 'wok', 'yakisoba']],
  ['🍲', ['soupe', 'veloute', 'potage', 'bouillon', 'minestrone', 'gaspacho', 'pot au feu', 'blanquette', 'bourguignon', 'ragout', 'daube', 'mijote', 'navarin', 'chorba', 'garbure']],
  ['🫘', ['cassoulet', 'haricot', 'lentille', 'pois chiche', 'flageolet', 'feve', 'legumineuse']],
  ['🥘', ['couscous', 'tajine', 'tagine', 'paella', 'jambalaya', 'chakchouka', 'shakshuka', 'ratatouille', 'piperade']],
  ['🫕', ['fondue']],
  ['🧀', ['gratin', 'raclette', 'tartiflette', 'croziflette', 'souffle', 'fromage', 'camembert', 'comte', 'emmental', 'mozzarella', 'parmesan', 'chevre', 'roquefort', 'brie', 'feta', 'ricotta', 'mascarpone', 'reblochon', 'gruyere', 'cheddar', 'burrata', 'mimolette', 'beaufort', 'munster', 'tomme']],
  ['🥗', ['salade', 'taboule', 'coleslaw', 'buddha bowl', 'bowl', 'carpaccio', 'tartare']],
  ['🥧', ['quiche', 'tarte', 'tourte', 'tatin', 'pate brisee', 'pate feuilletee', 'pate sablee', 'feuillete', 'friand', 'galette des rois', 'pastilla', 'crumble', 'empanada']],
  ['🥞', ['crepe', 'galette', 'pancake', 'blini']],
  ['🧇', ['gaufre']],
  ['🍝', ['pates', 'spaghetti', 'penne', 'tagliatelle', 'lasagne', 'macaroni', 'coquillette', 'fusilli', 'linguine', 'ravioli', 'cannelloni', 'carbonara', 'bolognaise', 'pesto', 'gnocchi', 'farfalle', 'tortellini', 'conchiglie', 'rigatoni', 'orzo', 'vermicelle']],
  ['🍣', ['sushi', 'maki', 'sashimi', 'california', 'saumon', 'poke']],
  ['🍚', ['risotto', 'riz', 'pilaf']],
  ['🍳', ['omelette', 'oeuf', 'brouillade', 'frittata', 'tortilla']],
  ['🍟', ['frite', 'potatoes']],
  ['🥔', ['hachis parmentier', 'parmentier', 'puree', 'pommes de terre', 'pomme de terre', 'patate', 'rosti', 'grenaille']],
  ['🍠', ['patate douce']],

  // Desserts, boulangerie, transformés
  ['🍰', ['gateau', 'cake', 'brownie', 'fondant', 'moelleux', 'cheesecake', 'tiramisu', 'buche', 'charlotte', 'clafoutis', 'far breton', 'quatre quarts', 'genoise', 'fraisier', 'eclair', 'paris brest', 'mille feuille', 'savarin', 'baba']],
  ['🧁', ['muffin', 'cupcake']],
  ['🍪', ['cookie', 'sable', 'biscuit', 'madeleine', 'financier', 'macaron', 'palmier', 'speculoos', 'petit beurre', 'galettes']],
  ['🍫', ['mousse au chocolat', 'chocolat', 'cacao', 'nutella', 'pate a tartiner']],
  ['🍨', ['glace', 'sorbet', 'esquimau', 'granite']],
  ['🥐', ['croissant', 'viennoiserie', 'pain au chocolat', 'chocolatine', 'brioche', 'pain aux raisins', 'chausson']],
  ['🍞', ['pain de mie', 'pain perdu', 'toast', 'biscotte', 'pain d epices']],
  ['🥖', ['baguette', 'pain', 'ficelle', 'fougasse', 'focaccia']],
  ['🥣', ['cereale', 'muesli', 'porridge', 'granola', 'flocons d avoine', 'avoine', 'petit dejeuner']],
  ['🥛', ['yaourt', 'yoghourt', 'fromage blanc', 'skyr', 'petit suisse', 'faisselle', 'creme fraiche', 'creme liquide', 'creme epaisse', 'creme', 'lait', 'kefir']],
  ['🧈', ['beurre', 'margarine']],
  ['🍯', ['miel', 'confiture', 'gelee', 'sirop d erable', 'compote']],
  ['🍿', ['pop corn', 'popcorn']],
  ['🥨', ['bretzel', 'chips', 'crackers', 'aperitif', 'apero', 'cacahuete', 'tuc']],
  ['🍬', ['bonbon', 'confiserie', 'sucette', 'guimauve', 'caramel']],
  ['🥫', ['conserve', 'sauce tomate', 'coulis', 'concentre', 'ketchup', 'mayonnaise', 'moutarde', 'sauce', 'vinaigrette', 'bocal']],

  // Protéines
  ['🍗', ['poulet', 'volaille', 'dinde', 'canard', 'pintade', 'nugget', 'cordon bleu', 'aiguillette', 'cuisse', 'pilon', 'escalope']],
  ['🍤', ['crevette', 'gambas', 'scampi', 'langoustine', 'tempura']],
  ['🦪', ['huitre', 'moule', 'fruits de mer', 'coquille saint jacques', 'saint jacques', 'bulot', 'palourde']],
  ['🦑', ['calamar', 'encornet', 'poulpe', 'seiche']],
  ['🦀', ['crabe', 'surimi', 'tourteau']],
  ['🦞', ['homard', 'langouste']],
  ['🐟', ['poisson', 'cabillaud', 'colin', 'merlu', 'lieu', 'thon', 'sardine', 'maquereau', 'truite', 'dorade', 'bar', 'sole', 'lotte', 'haddock', 'hareng', 'anchois', 'tilapia', 'limande', 'brandade', 'rillettes de thon', 'fish']],
  ['🥓', ['lardon', 'bacon', 'poitrine', 'porc', 'echine', 'travers', 'andouillette', 'boudin', 'rillettes', 'chorizo', 'saucisson', 'pancetta', 'coppa']],
  ['🍖', ['jambon', 'jambonneau', 'gigot', 'agneau', 'mouton', 'cote', 'osso buco', 'jarret']],
  ['🥩', ['boeuf', 'steak', 'entrecote', 'bavette', 'roti', 'viande', 'veau', 'hache', 'onglet', 'faux filet', 'rumsteck', 'tournedos', 'filet mignon', 'paleron', 'basse cote']],
  ['🌱', ['tofu', 'tempeh', 'seitan', 'vegetal', 'graines germees', 'soja']],

  // Fruits
  ['🍎', ['pomme', 'fruit']],
  ['🍐', ['poire', 'coing']],
  ['🍌', ['banane']],
  ['🍊', ['orange', 'clementine', 'mandarine', 'pamplemousse', 'agrume']],
  ['🍋', ['citron', 'lime', 'bergamote']],
  ['🍓', ['fraise']],
  ['🫐', ['framboise', 'myrtille', 'cassis', 'mure', 'groseille', 'fruits rouges', 'canneberge', 'cranberry']],
  ['🍒', ['cerise', 'griotte']],
  ['🍇', ['raisin']],
  ['🍑', ['peche', 'abricot', 'nectarine', 'brugnon', 'mirabelle', 'prune']],
  ['🍍', ['ananas']],
  ['🥭', ['mangue', 'papaye', 'fruit de la passion', 'litchi']],
  ['🥝', ['kiwi']],
  ['🍈', ['melon']],
  ['🍉', ['pasteque']],
  ['🥥', ['noix de coco', 'coco']],
  ['🥑', ['avocat', 'guacamole']],

  // Légumes
  ['🍅', ['tomate']],
  ['🥕', ['carotte', 'panais']],
  ['🥦', ['brocoli', 'chou fleur', 'romanesco', 'legume', 'jardiniere', 'macedoine']],
  ['🥬', ['chou', 'kale', 'epinard', 'blette', 'bette', 'laitue', 'mache', 'roquette', 'cresson', 'poireau', 'endive', 'fenouil', 'celeri', 'artichaut', 'asperge', 'cardon']],
  ['🥒', ['courgette', 'concombre', 'cornichon']],
  ['🍆', ['aubergine']],
  ['🫑', ['poivron']],
  ['🌶️', ['piment', 'harissa', 'tabasco', 'espelette']],
  ['🌽', ['mais', 'polenta']],
  ['🍄', ['champignon', 'cepe', 'girolle', 'morille', 'pleurote', 'shiitake']],
  ['🧅', ['oignon', 'echalote', 'cebette']],
  ['🧄', ['ail']],
  ['🫛', ['petits pois', 'pois', 'pois gourmand', 'edamame', 'haricots verts']],
  ['🎃', ['potiron', 'citrouille', 'butternut', 'courge', 'potimarron']],
  ['🫚', ['gingembre', 'curcuma']],
  ['🌿', ['herbe', 'basilic', 'persil', 'coriandre', 'menthe', 'ciboulette', 'thym', 'romarin', 'laurier', 'estragon', 'aneth', 'sauge', 'origan', 'salade verte']],
  ['🍠', ['betterave', 'topinambour', 'radis', 'navet', 'rutabaga']],

  // Épicerie
  ['🥜', ['noix', 'noisette', 'amande', 'pistache', 'fruits a coque', 'cajou', 'pecan', 'pignon', 'arachide']],
  ['🫒', ['olive', 'huile', 'tapenade']],
  ['🌾', ['farine', 'quinoa', 'boulgour', 'semoule', 'ble', 'epeautre', 'sarrasin', 'levure', 'maizena', 'fecule', 'chapelure']],
  ['🍬', ['sucre', 'cassonade', 'vergeoise']],
  ['🧂', ['sel', 'poivre', 'epice', 'cumin', 'paprika', 'cannelle', 'muscade', 'bouillon cube', 'curry en poudre', 'vinaigre']],

  // Boissons
  ['☕', ['cafe', 'expresso', 'capsule', 'cappuccino', 'chicoree']],
  ['🍵', ['the', 'tisane', 'infusion', 'matcha', 'rooibos']],
  ['🧃', ['jus', 'nectar']],
  ['🥤', ['soda', 'coca', 'cola', 'limonade', 'smoothie', 'milkshake', 'ice tea', 'sirop', 'boisson']],
  ['🍺', ['biere', 'cidre', 'panache']],
  ['🍷', ['vin', 'rose', 'bordeaux', 'bourgogne', 'porto']],
  ['🍾', ['champagne', 'cremant', 'prosecco', 'mousseux']],
  ['💧', ['eau', 'eau gazeuse', 'eau petillante']],
];

interface CompiledRule {
  emoji: string;
  re: RegExp;
  /** Règle hors alimentaire : prioritaire quelle que soit sa position dans le texte. */
  nonFood: boolean;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const COMPILED: CompiledRule[] = [
  ...NON_FOOD_RULES.map((r) => [r, true] as const),
  ...FOOD_RULES.map((r) => [r, false] as const),
].map(([[emoji, words], nonFood]) => ({
  emoji,
  nonFood,
  // Mot entier, pluriel en -s / -x / -es toléré sur le dernier mot ; les plus longs d'abord.
  re: new RegExp(
    `(?:^| )(?:${[...words]
      .sort((a, b) => b.length - a.length)
      .map((w) => escapeRe(w))
      .join('|')})(?:s|x|es)?(?= |$)`,
  ),
}));

const emojiCache = new Map<string, string>();

function findEmoji(key: string): string {
  // 1. Hors alimentaire (un « liquide vaisselle citron » reste 🧽).
  for (const rule of COMPILED) {
    if (rule.nonFood && rule.re.test(key)) return rule.emoji;
  }
  // 2. Alimentaire : le mot-clé le plus tôt dans le texte (« Tomates cerises » -> 🍅),
  //    puis le plus long (« haricots verts » avant « haricot »), puis l'ordre des règles.
  let best: { index: number; length: number; emoji: string } | null = null;
  for (const rule of COMPILED) {
    if (rule.nonFood) continue;
    const m = rule.re.exec(key);
    if (!m) continue;
    const index = m.index + (m[0].startsWith(' ') ? 1 : 0);
    const length = m[0].trim().length;
    if (!best || index < best.index || (index === best.index && length > best.length)) {
      best = { index, length, emoji: rule.emoji };
    }
  }
  return best?.emoji ?? '';
}

/** Emoji illustratif d'un plat, d'un ingrédient ou d'un produit (repli 🍽️). */
export function foodEmojiFor(text: string | null | undefined, fallback = '🍽️'): string {
  if (!text) return fallback;
  const key = normalizeText(text);
  if (!key) return fallback;
  let found = emojiCache.get(key);
  if (found === undefined) {
    found = findEmoji(key);
    if (emojiCache.size > 2000) emojiCache.clear();
    emojiCache.set(key, found);
  }
  return found || fallback;
}

const COURSE_EMOJI: Record<RecipeCourse, string> = {
  main: '🍽️',
  starter: '🥗',
  dessert: '🍰',
  side: '🥔',
  breakfast: '🥐',
  snack: '🍪',
  soup: '🍲',
  salad: '🥗',
};

/** Emoji d'un type de plat. */
export function courseEmoji(course: RecipeCourse | null | undefined): string {
  return (course && COURSE_EMOJI[course]) || '🍽️';
}

const SLOT_EMOJI: Record<MealSlot, string> = { breakfast: '🥐', lunch: '☀️', dinner: '🌙' };

/** Emoji d'un créneau de repas. */
export function slotEmoji(slot: MealSlot): string {
  return SLOT_EMOJI[slot] ?? '🍽️';
}

/** Ton de marque associé à un créneau (couleurs par type de repas). */
export function slotTone(slot: MealSlot): BrandTone {
  return slot === 'breakfast' ? 'saffron' : slot === 'lunch' ? 'basil' : 'aubergine';
}
