import { z } from 'zod';
import type { AllergenCode, DietFlag, MealSlot, ProductSummary, RecipeCourse, ReportMissingResponse, Uuid } from '@shared/api-types';
import type { Queryable } from '../../db/pool';
import { ALLERGENS, DIETS } from '../../domain/reference';
import { getGemini, type GeminiClient, type JsonSchema } from '../../services/gemini';
import { buildHouseholdContext, contextToPrompt } from '../../services/gemini/context';
import { inferMarkers, isCompatible, normName, tidyName } from '../recipes/ingredients';
import { exclusionsForPersonIds } from '../recipes/service';
import { formatMinutesFr } from '../weeks/attendance';
import { keysMatch, suitsSlot } from '../weeks/heuristic';
import { getMealDto } from '../weeks/service';

/**
 * Remplacements quand un ingrédient manque en cours de recette (POST /shopping/missing avec
 * `mealId`) :
 *   - Gemini (label `shopping.substitute`) si configuré : 1 à 3 remplacements adaptés à la
 *     recette, au placard et aux contraintes des personnes présentes ;
 *   - sinon (ou en cas d'échec) table de remplacements courants (`heuristicSubstitutes`,
 *     fonction pure), filtrée selon les allergies et régimes des présents ;
 *   - toujours : autres recettes du foyer qui n'utilisent pas cet ingrédient, compatibles et
 *     adaptées au créneau (`rankOtherRecipes`), en privilégiant ce qu'il y a au placard.
 */

const NBSP = '\u00a0';
const q = (s: string) => `«${NBSP}${s}${NBSP}»`;
const ALLERGEN_LABEL = new Map<string, string>(ALLERGENS.map((a) => [a.code, a.label.toLocaleLowerCase('fr-FR')]));
const DIET_LABEL = new Map<string, string>(DIETS.map((d) => [d.code, d.label.toLocaleLowerCase('fr-FR')]));

export type Suggestion = ReportMissingResponse['suggestions'][number];
export type Usage = 'baking' | 'cooking';

export interface Exclusions {
  allergens: readonly AllergenCode[] | readonly string[];
  flags: readonly DietFlag[] | readonly string[];
}

// =============================================================================
// Table de remplacements
// =============================================================================

interface Option {
  text: string;
  /** Ingrédients utilisés par le remplacement (allergènes et régimes déduits). */
  uses: string[];
  /** Réservé à un usage (pâtisserie ou cuisine). */
  usage?: Usage;
}

interface Rule {
  match: RegExp;
  options: Option[];
}

const RULES: Rule[] = [
  {
    match: /^creme (liquide|fleurette|entiere liquide|a cuisiner|legere liquide)/,
    options: [
      { text: 'Lait entier avec une noix de beurre, même quantité', uses: ['lait', 'beurre'] },
      { text: 'Lait de coco, pour un plat épicé ou un curry', uses: ['lait de coco'] },
      { text: 'Fromage frais fondu dans un peu de lait, pour une sauce', uses: ['fromage frais', 'lait'] },
    ],
  },
  {
    match: /^creme( fraiche| epaisse| entiere| semi epaisse| legere)*$/,
    options: [
      { text: 'Yaourt grec, même quantité, ajouté hors du feu pour qu’il ne tranche pas', uses: ['yaourt grec'] },
      { text: 'Fromage blanc ou mascarpone (gratins, sauces froides)', uses: ['fromage blanc', 'mascarpone'] },
      { text: '¾ de lait et ¼ de beurre fondu, pour une sauce', uses: ['lait', 'beurre'] },
    ],
  },
  {
    match: /^beurre/,
    options: [
      { text: 'Huile d’olive ou de tournesol : environ 3 c. à soupe pour 50 g de beurre', uses: ['huile'], usage: 'cooking' },
      { text: 'Margarine, même quantité', uses: ['margarine'] },
      { text: 'Huile neutre (¾ de la quantité de beurre) dans la pâte', uses: ['huile'], usage: 'baking' },
      { text: 'Compote de pommes, moitié de la quantité, pour un gâteau moelleux', uses: ['compote de pomme'], usage: 'baking' },
    ],
  },
  {
    match: /^(oeuf|jaune d'oeuf|blanc d'oeuf)/,
    options: [
      { text: '1 œuf = 50 g de compote de pommes ou ½ banane écrasée (gâteaux, pancakes)', uses: ['compote de pomme', 'banane'], usage: 'baking' },
      { text: '1 œuf = 1 c. à soupe de fécule de maïs délayée dans 3 c. à soupe d’eau', uses: ['fecule de mais'], usage: 'baking' },
      { text: '1 œuf = 60 g de yaourt nature', uses: ['yaourt'], usage: 'baking' },
      { text: 'Pour lier (farce, boulettes, gratin) : 1 c. à soupe de fécule ou de chapelure et un peu de lait par œuf', uses: ['fecule', 'lait'], usage: 'cooking' },
      { text: 'Pour paner : moutarde ou lait à la place de l’œuf avant la chapelure', uses: ['moutarde', 'lait'], usage: 'cooking' },
      { text: 'Pour une quiche : 1 c. à soupe de fécule délayée dans la crème par œuf manquant', uses: ['fecule', 'creme'], usage: 'cooking' },
    ],
  },
  {
    match: /^lait( demi.?ecreme| entier| ecreme| frais| uht)?$/,
    options: [
      { text: '⅔ d’eau et ⅓ de crème, même quantité au total', uses: ['creme'] },
      { text: 'Boisson végétale à l’avoine ou au riz, même quantité', uses: ['boisson vegetale avoine'] },
      { text: 'Lait en poudre ou lait concentré non sucré dilué dans de l’eau', uses: ['lait en poudre'] },
    ],
  },
  {
    match: /^(lait de coco|creme de coco)/,
    options: [
      { text: 'Crème liquide avec 1 c. à soupe de noix de coco râpée', uses: ['creme', 'noix de coco'] },
      { text: 'Yaourt nature ajouté hors du feu', uses: ['yaourt'] },
    ],
  },
  {
    match: /^(mozzarella|burrata)/,
    options: [
      { text: 'Emmental, comté ou fromage à raclette en tranches', uses: ['emmental'] },
      { text: 'Fromage de chèvre en rondelles', uses: ['chevre'] },
    ],
  },
  {
    match: /^(fromage rape|gruyere|emmental|comte|parmesan|parmigiano|pecorino|cheddar|fromage)/,
    options: [
      { text: 'Un autre fromage à pâte dure râpé : comté, emmental, parmesan ou cheddar', uses: ['fromage'] },
      { text: 'Chapelure et une noisette de beurre pour gratiner', uses: ['chapelure', 'beurre'] },
    ],
  },
  {
    match: /^mascarpone/,
    options: [
      { text: 'Fromage frais à tartiner (type Saint-Moret), même quantité', uses: ['fromage frais'] },
      { text: 'Crème fraîche épaisse bien froide', uses: ['creme fraiche'] },
    ],
  },
  {
    match: /^(fromage blanc|faisselle|ricotta|skyr)/,
    options: [
      { text: 'Yaourt nature égoutté ou yaourt grec', uses: ['yaourt'] },
      { text: 'Ricotta ou fromage frais', uses: ['ricotta'] },
    ],
  },
  {
    match: /^yaourt/,
    options: [
      { text: 'Fromage blanc ou faisselle, même quantité', uses: ['fromage blanc'] },
      { text: 'Crème fraîche allongée d’un peu de lait', uses: ['creme fraiche', 'lait'] },
    ],
  },
  {
    match: /^farine/,
    options: [
      { text: 'Fécule de maïs (Maïzena) : moitié moins pour épaissir une sauce', uses: ['fecule de mais'], usage: 'cooking' },
      { text: 'Farine de riz, d’épeautre ou de sarrasin, même quantité', uses: ['farine de riz'], usage: 'baking' },
      { text: 'Poudre d’amande avec un peu de fécule, pour un gâteau', uses: ['poudre d\'amande', 'fecule'], usage: 'baking' },
    ],
  },
  {
    match: /^(sucre|cassonade|vergeoise)/,
    options: [
      { text: 'Miel ou sirop d’érable : ¾ de la quantité, en réduisant un peu le liquide', uses: ['miel', 'sirop d\'erable'] },
      { text: 'Cassonade, sucre roux ou sucre vanillé', uses: ['cassonade'] },
    ],
  },
  {
    match: /^(lardon|bacon|poitrine fumee)/,
    options: [
      { text: 'Dés de jambon ou tranches de bacon coupées en morceaux', uses: ['jambon', 'bacon'] },
      { text: 'Saucisse fumée en rondelles', uses: ['saucisse fumee'] },
      { text: 'Champignons poêlés avec une pincée de paprika fumé (sans viande)', uses: ['champignon', 'paprika'] },
    ],
  },
  {
    match: /^jambon/,
    options: [
      { text: 'Blanc de dinde ou de poulet en tranches', uses: ['blanc de dinde'] },
      { text: 'Lardons ou bacon poêlés', uses: ['lardon'] },
      { text: 'Champignons de Paris poêlés (sans viande)', uses: ['champignon'] },
    ],
  },
  {
    match: /^(oignon|echalote)/,
    options: [
      { text: 'Échalote ou oignon : même usage, goût plus ou moins doux', uses: ['echalote'] },
      { text: 'Blanc de poireau émincé', uses: ['poireau'] },
      { text: 'Oignon en poudre ou oignons frits (1 c. à café)', uses: ['oignon en poudre'] },
    ],
  },
  {
    match: /^(ail|gousse d'ail)/,
    options: [
      { text: 'Ail en poudre ou semoule d’ail : ½ c. à café par gousse', uses: ['ail en poudre'] },
      { text: 'Échalote finement hachée', uses: ['echalote'] },
    ],
  },
  {
    match: /^(citron|jus de citron)/,
    options: [
      { text: 'Vinaigre de cidre ou de vin blanc, moitié moins, pour l’acidité', uses: ['vinaigre'] },
      { text: 'Citron vert ou jus de citron en bouteille', uses: ['citron vert'] },
    ],
  },
  {
    match: /^vin blanc/,
    options: [
      { text: 'Bouillon de volaille avec 1 c. à soupe de vinaigre de cidre', uses: ['bouillon de volaille', 'vinaigre'] },
      { text: 'Jus de pomme non sucré coupé d’eau', uses: ['jus de pomme'] },
    ],
  },
  {
    match: /^vin rouge/,
    options: [
      { text: 'Bouillon de bœuf avec 1 c. à soupe de vinaigre balsamique', uses: ['bouillon de boeuf', 'vinaigre balsamique'] },
      { text: 'Jus de raisin coupé d’eau et d’un trait de vinaigre', uses: ['jus de raisin'] },
    ],
  },
  {
    match: /^(bouillon|cube de bouillon|fond de)/,
    options: [
      { text: 'Eau salée et poivrée avec des herbes de Provence et un filet d’huile d’olive', uses: ['herbe de provence', 'huile d\'olive'] },
      { text: 'Eau de cuisson des légumes, bien assaisonnée', uses: ['legume'] },
    ],
  },
  {
    match: /^(tomate concassee|coulis de tomate|sauce tomate|pulpe de tomate|tomate pelee|passata)/,
    options: [
      { text: 'Tomates fraîches pelées et concassées (environ 4 tomates pour 400 g)', uses: ['tomate'] },
      { text: '2 c. à soupe de concentré de tomate dilué dans 30 cl d’eau', uses: ['concentre de tomate'] },
    ],
  },
  {
    match: /^concentre de tomate/,
    options: [
      { text: 'Coulis de tomate réduit à feu vif', uses: ['coulis de tomate'] },
      { text: '1 c. à soupe de ketchup (goût plus sucré)', uses: ['ketchup'] },
    ],
  },
  {
    match: /^pate (brisee|feuilletee|sablee)/,
    options: [
      { text: 'L’autre pâte (brisée ou feuilletée) fait très bien l’affaire', uses: ['pate brisee'] },
      { text: 'Pâte maison : 250 g de farine, 125 g de beurre, 1 pincée de sel et 5 cl d’eau', uses: ['farine', 'beurre'] },
    ],
  },
  {
    match: /^pate a pizza/,
    options: [
      { text: 'Pâte brisée ou feuilletée', uses: ['pate brisee'] },
      { text: 'Pains pita ou tortillas en mini-pizzas', uses: ['pain pita'] },
    ],
  },
  {
    match: /^chapelure/,
    options: [
      { text: 'Biscottes ou pain sec écrasés', uses: ['biscotte'] },
      { text: 'Flocons d’avoine mixés', uses: ['flocon d\'avoine'] },
      { text: 'Parmesan râpé (gratins)', uses: ['parmesan'] },
    ],
  },
  {
    match: /^(levure chimique|poudre a lever)/,
    options: [
      { text: '½ c. à café de bicarbonate et 1 c. à soupe de jus de citron ou de vinaigre', uses: ['bicarbonate', 'citron'] },
      { text: 'Blancs d’œufs montés en neige, pour un gâteau léger', uses: ['blanc d\'oeuf'] },
    ],
  },
  {
    match: /^riz/,
    options: [
      { text: 'Pâtes courtes, semoule, boulgour ou quinoa', uses: ['pate', 'semoule', 'quinoa'] },
      { text: 'Pommes de terre en dés, rissolées ou vapeur', uses: ['pomme de terre'] },
    ],
  },
  {
    match: /^(pate|spaghetti|penne|tagliatelle|fusilli|coquillette|macaroni|linguine|farfalle|lasagne|nouille)/,
    options: [
      { text: 'Une autre forme de pâtes (adaptez le temps de cuisson)', uses: ['pate'] },
      { text: 'Riz, semoule ou gnocchis', uses: ['riz', 'gnocchi'] },
    ],
  },
  {
    match: /^pomme de terre/,
    options: [
      { text: 'Patate douce (cuisson un peu plus courte)', uses: ['patate douce'] },
      { text: 'Céleri-rave ou panais, en purée ou au four', uses: ['celeri rave'] },
    ],
  },
  {
    match: /^(poulet|blanc de poulet|escalope de poulet|filet de poulet|cuisse de poulet)/,
    options: [
      { text: 'Escalopes de dinde, même cuisson', uses: ['dinde'] },
      { text: 'Filet mignon de porc en lamelles', uses: ['filet mignon de porc'] },
      { text: 'Pois chiches ou tofu (version végétarienne)', uses: ['pois chiche', 'tofu'] },
    ],
  },
  {
    match: /^(viande hachee|boeuf hache|steak hache|hache)/,
    options: [
      { text: 'Chair à saucisse ou saucisses émiettées', uses: ['chair a saucisse'] },
      { text: 'Lentilles cuites : 200 g pour 250 g de viande (version végétarienne)', uses: ['lentille'] },
      { text: 'Dinde hachée', uses: ['dinde hachee'] },
    ],
  },
  {
    match: /^(saumon|cabillaud|colin|lieu|merlu|poisson|filet de poisson|dorade|truite)/,
    options: [
      { text: 'Un autre poisson, frais ou surgelé (adaptez la cuisson)', uses: ['poisson'] },
      { text: 'Thon en boîte, pour un plat de pâtes ou une salade', uses: ['thon'] },
    ],
  },
  {
    match: /^thon/,
    options: [
      { text: 'Sardines ou maquereaux en boîte', uses: ['sardine'] },
      { text: 'Saumon cuit émietté', uses: ['saumon'] },
    ],
  },
  {
    match: /^huile/,
    options: [
      { text: 'Une autre huile (tournesol, colza, olive)', uses: ['huile'] },
      { text: 'Beurre ou margarine, pour une cuisson douce', uses: ['beurre'] },
    ],
  },
  {
    match: /^moutarde/,
    options: [
      { text: 'Un trait de vinaigre et une pincée de curcuma', uses: ['vinaigre', 'curcuma'] },
      { text: 'Mayonnaise, dans une vinaigrette ou une sauce', uses: ['mayonnaise'] },
    ],
  },
  {
    match: /^vinaigre/,
    options: [{ text: 'Jus de citron, même quantité', uses: ['citron'] }],
  },
  {
    match: /^(persil|ciboulette|coriandre|basilic|menthe|aneth|cerfeuil|estragon|thym|romarin)/,
    options: [
      { text: 'Le même aromate surgelé ou séché (trois fois moins s’il est séché)', uses: ['herbe'] },
      { text: 'Une autre herbe fraîche du frigo', uses: ['herbe'] },
    ],
  },
  {
    match: /^chocolat/,
    options: [
      { text: '3 c. à soupe de cacao en poudre et 1 c. à soupe de beurre pour 30 g de chocolat', uses: ['cacao', 'beurre'] },
      { text: 'Pépites de chocolat ou pâte à tartiner, en réduisant le sucre', uses: ['pate a tartiner'] },
    ],
  },
  {
    match: /^miel/,
    options: [{ text: 'Sirop d’érable, sirop d’agave ou sucre roux', uses: ['sirop d\'erable'] }],
  },
  {
    match: /^champignon/,
    options: [
      { text: 'Champignons en boîte égouttés ou surgelés', uses: ['champignon'] },
      { text: 'Courgette ou aubergine en dés', uses: ['courgette'] },
    ],
  },
  {
    match: /^(courgette|aubergine|poivron|carotte|brocoli|epinard|haricot vert|poireau|chou|navet|celeri)/,
    options: [
      { text: 'Un autre légume de saison du frigo (courgette, carotte, poivron…)', uses: ['legume'] },
      { text: 'Le même légume surgelé', uses: ['legume surgele'] },
    ],
  },
  {
    match: /^tomate/,
    options: [
      { text: 'Tomates pelées en boîte ou coulis de tomate', uses: ['tomate pelee'] },
      { text: 'Tomates cerises coupées en deux', uses: ['tomate cerise'] },
    ],
  },
  {
    match: /^(tortilla|wrap|galette de ble)/,
    options: [
      { text: 'Pains pita ou crêpes salées', uses: ['pain pita'] },
      { text: 'Feuilles de laitue en guise de wrap', uses: ['laitue'] },
    ],
  },
  {
    match: /^(pain|baguette|pain de mie)/,
    options: [
      { text: 'Biscottes, pain de mie grillé ou crackers', uses: ['biscotte'] },
      { text: 'Galettes de riz ou pains pita', uses: ['galette de riz'] },
    ],
  },
  {
    match: /^sauce soja/,
    options: [
      { text: 'Bouillon concentré avec une pincée de sel et un peu de sucre', uses: ['bouillon'] },
      { text: 'Sauce Worcestershire, en plus petite quantité', uses: ['sauce worcestershire'] },
    ],
  },
];

/** Usage de l'ingrédient d'après la recette : pâtisserie (dessert, petit-déjeuner, goûter) ou cuisine. */
export function usageFor(recipe: { course: RecipeCourse; title: string; tags?: readonly string[] } | null): Usage {
  if (!recipe) return 'cooking';
  if (['dessert', 'breakfast', 'snack'].includes(recipe.course)) return 'baking';
  const t = normName(`${recipe.title} ${(recipe.tags ?? []).join(' ')}`);
  return /(gateau|cake|patisserie|crepe|gaufre|pancake|muffin|brownie|cookie|biscuit|madeleine|clafoutis|far |fondant|moelleux|tarte (aux|au|a la) (pomme|poire|fraise|citron|chocolat|abricot|prune|myrtille|framboise))/.test(t)
    ? 'baking'
    : 'cooking';
}

/** Le remplacement convient-il à toutes les personnes présentes (allergies, régimes) ? */
function optionCompatible(o: Option, ex: Exclusions): boolean {
  if (!ex.allergens.length && !ex.flags.length) return true;
  const markers = inferMarkers(o.uses);
  return isCompatible({ allergens: markers.allergens, dietFlags: markers.dietFlags }, { allergens: ex.allergens as string[], flags: ex.flags as string[] });
}

/**
 * Remplacements courants d'un ingrédient (clé normalisée) — 3 au plus, adaptés à l'usage et
 * compatibles avec les exclusions. Ingrédient inconnu : conseil générique (ou « facultatif »).
 */
export function heuristicSubstitutes(
  missingKey: string,
  ctx: { usage?: Usage; exclusions?: Exclusions; optionalInRecipe?: boolean; label?: string } = {},
): string[] {
  const key = normName(missingKey);
  const label = tidyName(ctx.label ?? missingKey);
  const ex: Exclusions = ctx.exclusions ?? { allergens: [], flags: [] };
  const usage = ctx.usage ?? 'cooking';
  const out: string[] = [];
  if (ctx.optionalInRecipe) out.push(`C’est un ingrédient facultatif${NBSP}: la recette se fait très bien sans ${label}.`);
  const rule = RULES.find((r) => r.match.test(key));
  if (rule) {
    const options = rule.options.filter((o) => (!o.usage || o.usage === usage) && optionCompatible(o, ex));
    for (const o of options) out.push(`${o.text}.`);
  }
  if (!out.length) {
    out.push(`Pas de remplacement évident pour ${label}${NBSP}: faites sans si c’est un ingrédient secondaire, ou choisissez un autre plat ci-dessous.`);
  }
  return [...new Set(out)].slice(0, 3);
}

// =============================================================================
// Gemini
// =============================================================================

export const SUBSTITUTE_SYSTEM = `Tu es l'assistant culinaire de Kourses, une application familiale française de menus et de courses.
Un ingrédient manque au moment de cuisiner. Propose 1 à 3 remplacements simples, réalistes, avec ce qu'une famille française a souvent à la maison (privilégie le placard listé).
Respecte STRICTEMENT les allergies et régimes des personnes à table : ne propose jamais un remplacement qui les contient.
Chaque remplacement est une phrase courte en français avec la quantité à utiliser (« 3 c. à soupe d'huile pour 50 g de beurre »), sans formule de politesse.
Si la recette se fait très bien sans cet ingrédient, dis-le dans l'un des remplacements.`;

export const substituteResponseSchema: JsonSchema = {
  type: 'object',
  properties: {
    substitutes: {
      type: 'array',
      maxItems: 3,
      items: { type: 'string', description: 'Remplacement en une phrase courte, avec la quantité.' },
    },
  },
  required: ['substitutes'],
};

const SubstituteResponse = z.object({ substitutes: z.array(z.string()).max(20) });

/** Nettoyage de la réponse de Gemini : phrases non vides, 200 caractères au plus, ponctuées, 3 au plus. */
export function parseSubstituteResponse(value: unknown): string[] {
  const parsed = SubstituteResponse.parse(value);
  const out: string[] = [];
  for (const raw of parsed.substitutes) {
    let s = raw.replace(/\s+/g, ' ').trim().replace(/^[-•*\d.)\s]+/, '');
    if (!s) continue;
    if (s.length > 200) s = s.slice(0, 197).replace(/\s+\S*$/, '') + '…';
    if (!/[.!?…]$/.test(s)) s += '.';
    s = s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1);
    if (!out.includes(s)) out.push(s);
  }
  return out.slice(0, 3);
}

export interface SubstitutePromptData {
  recipeTitle: string | null;
  servings: number | null;
  ingredients: string[];
  missing: string;
  missingInRecipe: string | null;
  persons: string[];
  pantry: string[];
  household: string;
}

export function buildSubstitutePrompt(d: SubstitutePromptData): string {
  const lines: string[] = [];
  if (d.recipeTitle) lines.push(`Recette : ${q(d.recipeTitle)}${d.servings ? ` (${d.servings} portions)` : ''}.`);
  if (d.ingredients.length) lines.push(`Ingrédients de la recette : ${d.ingredients.join(' ; ')}.`);
  lines.push(`Ingrédient manquant : ${d.missing}${d.missingInRecipe ? ` (dans la recette : ${d.missingInRecipe})` : ''}.`);
  if (d.persons.length) lines.push(`Personnes à table : ${d.persons.join(' ; ')}.`);
  lines.push(d.pantry.length ? `Placard, frigo et congélateur : ${d.pantry.join(', ')}.` : 'Placard : non renseigné.');
  if (d.household) lines.push('', 'Contexte du foyer :', d.household);
  lines.push('', 'Réponds avec 1 à 3 remplacements (champ substitutes).');
  return lines.join('\n');
}

// =============================================================================
// Autres recettes du foyer
// =============================================================================

export interface OtherRecipeCandidate {
  id: Uuid;
  title: string;
  course: RecipeCourse;
  mealSlots: MealSlot[];
  allergens: string[];
  dietFlags: string[];
  totalMinutes: number | null;
  isFavorite: boolean;
  frequency: 'often' | 'sometimes' | 'rarely' | null;
  /** Ingrédients (non facultatifs) : clés. */
  keys: string[];
}

/**
 * Autres recettes possibles (3 au plus) : sans l'ingrédient manquant, compatibles avec les
 * présents, adaptées au créneau ; classées par ingrédients déjà au placard, favoris, fréquence
 * et rapidité. Fonction pure.
 */
export function rankOtherRecipes(
  cands: readonly OtherRecipeCandidate[],
  o: { missingKey: string; missingLabel: string; slot: MealSlot | null; exclusions: Exclusions; pantryKeys: ReadonlySet<string>; excludeIds?: readonly Uuid[]; limit?: number },
): Suggestion[] {
  const exclude = new Set(o.excludeIds ?? []);
  const usable = cands.filter(
    (c) =>
      !exclude.has(c.id) &&
      !c.keys.some((k) => keysMatch(k, o.missingKey)) &&
      isCompatible({ allergens: c.allergens, dietFlags: c.dietFlags }, { allergens: o.exclusions.allergens as string[], flags: o.exclusions.flags as string[] }),
  );
  const forSlot = o.slot ? usable.filter((c) => suitsSlot({ course: c.course, mealSlots: c.mealSlots }, o.slot as MealSlot)) : usable;
  const pool = forSlot.length ? forSlot : usable.filter((c) => ['main', 'soup', 'salad'].includes(c.course));
  const scored = pool.map((c) => {
    const have = c.keys.filter((k) => o.pantryKeys.has(k)).length;
    let score = have * 2;
    if (c.isFavorite) score += 1;
    if (c.frequency === 'often') score += 1;
    else if (c.frequency === 'sometimes') score += 0.5;
    if (c.totalMinutes != null && c.totalMinutes <= 30) score += 1;
    return { c, have, score };
  });
  scored.sort((a, b) => b.score - a.score || a.c.title.localeCompare(b.c.title, 'fr', { sensitivity: 'base' }));
  const label = tidyName(o.missingLabel);
  return scored.slice(0, o.limit ?? 3).map(({ c, have }) => {
    const details = [`sans ${label}`];
    if (c.totalMinutes) details.push(`prête en ${formatMinutesFr(c.totalMinutes)}`);
    if (have > 0) details.push(`${have} ${have > 1 ? 'ingrédients déjà' : 'ingrédient déjà'} à la maison`);
    return { kind: 'other_recipe' as const, text: `Plutôt ${q(c.title)}${NBSP}: ${details.join(', ')}.`, recipeId: c.id };
  });
}

async function loadOtherRecipes(db: Queryable, householdId: Uuid): Promise<OtherRecipeCandidate[]> {
  const rows = await db.many<{
    id: Uuid;
    title: string;
    course: RecipeCourse;
    meal_slots: MealSlot[];
    allergens: string[];
    diet_flags: string[];
    prep_minutes: number | null;
    cook_minutes: number | null;
    is_favorite: boolean;
    frequency: OtherRecipeCandidate['frequency'];
    keys: string[] | null;
  }>(
    `SELECT r.id, r.title, r.course, r.meal_slots, r.allergens, r.diet_flags, r.prep_minutes, r.cook_minutes, r.is_favorite, r.frequency,
            (SELECT array_agg(DISTINCT ri.ingredient_key) FROM recipe_ingredients ri
              WHERE ri.recipe_id = r.id AND NOT ri.optional AND NOT ri.pantry_staple) AS keys
       FROM recipes r
      WHERE r.household_id = $1 AND NOT r.archived
      ORDER BY r.is_favorite DESC, r.updated_at DESC
      LIMIT 300`,
    [householdId],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    course: r.course,
    mealSlots: r.meal_slots ?? [],
    allergens: r.allergens ?? [],
    dietFlags: r.diet_flags ?? [],
    totalMinutes: r.prep_minutes == null && r.cook_minutes == null ? null : (r.prep_minutes ?? 0) + (r.cook_minutes ?? 0),
    isFavorite: r.is_favorite,
    frequency: r.frequency,
    keys: r.keys ?? [],
  }));
}

// =============================================================================
// Assemblage
// =============================================================================

/**
 * Suggestions pour un manque pendant la préparation d'un repas du foyer (404 si le repas est
 * d'un autre foyer) : remplacements (Gemini, sinon table) puis autres recettes.
 */
export async function buildMissingSuggestions(
  db: Queryable,
  householdId: Uuid,
  mealId: Uuid,
  missing: { label: string; key: string; product: ProductSummary | null },
  opts: { gemini?: GeminiClient } = {},
): Promise<{ suggestions: Suggestion[]; source: 'gemini' | 'heuristic' }> {
  const meal = await getMealDto(db, householdId, mealId);
  const recipe = meal.recipe ?? meal.leftoversOf?.recipe ?? null;
  const [ingredients, persons, pantry, candidates] = await Promise.all([
    recipe
      ? db.many<{ name: string; display: string | null; ingredient_key: string; optional: boolean }>(
          'SELECT name, display, ingredient_key, optional FROM recipe_ingredients WHERE recipe_id = $1 ORDER BY position, id',
          [recipe.id],
        )
      : Promise.resolve([]),
    meal.presentPersonIds.length
      ? db.many<{ id: Uuid; name: string; allergens: string[]; diets: string[] }>(
          'SELECT id, name, allergens, diets FROM persons WHERE household_id = $1 AND id = ANY($2::uuid[]) ORDER BY sort_order, created_at',
          [householdId, meal.presentPersonIds],
        )
      : Promise.resolve([]),
    db.many<{ label: string; ingredient_key: string | null }>(
      `SELECT label, ingredient_key FROM pantry_items WHERE household_id = $1 AND status = 'available' ORDER BY expiry_date ASC NULLS LAST, created_at LIMIT 200`,
      [householdId],
    ),
    loadOtherRecipes(db, householdId),
  ]);
  const exclusions = await exclusionsForPersonIds(db, householdId, meal.presentPersonIds);
  const inRecipe = ingredients.find((i) => keysMatch(i.ingredient_key, missing.key));
  const usage = usageFor(recipe);

  let substitutes: string[] = [];
  let source: 'gemini' | 'heuristic' = 'heuristic';
  const gemini = opts.gemini ?? getGemini();
  if (gemini.configured) {
    try {
      const household = contextToPrompt(await buildHouseholdContext(db, householdId));
      const prompt = buildSubstitutePrompt({
        recipeTitle: recipe?.title ?? null,
        servings: meal.servings || null,
        ingredients: ingredients.map((i) => i.display || i.name).slice(0, 40),
        missing: tidyName(missing.label),
        missingInRecipe: inRecipe ? inRecipe.display || inRecipe.name : null,
        persons: persons.map((p) => {
          const first = p.name.split(/\s+/)[0];
          const allergies = p.allergens.map((a) => ALLERGEN_LABEL.get(a) ?? a);
          const diets = p.diets.map((d) => DIET_LABEL.get(d) ?? d);
          const parts = [allergies.length ? `allergies : ${allergies.join(', ')}` : '', diets.length ? `régime : ${diets.join(', ')}` : ''].filter(Boolean);
          return parts.length ? `${first} (${parts.join(' ; ')})` : first;
        }),
        pantry: [...new Set(pantry.map((p) => p.label))].slice(0, 60),
        household,
      });
      substitutes = await gemini.generateJson({
        label: 'shopping.substitute',
        system: SUBSTITUTE_SYSTEM,
        parts: prompt,
        schema: substituteResponseSchema,
        validate: parseSubstituteResponse,
        temperature: 0.4,
        timeoutMs: 15_000,
      });
      if (substitutes.length) source = 'gemini';
    } catch {
      substitutes = [];
    }
  }
  if (!substitutes.length) {
    substitutes = heuristicSubstitutes(missing.key, { usage, exclusions, optionalInRecipe: inRecipe?.optional === true, label: missing.label });
    source = 'heuristic';
  }

  const others = rankOtherRecipes(candidates, {
    missingKey: missing.key,
    missingLabel: missing.label,
    slot: meal.slot,
    exclusions,
    pantryKeys: new Set(pantry.map((p) => p.ingredient_key).filter((k): k is string => !!k)),
    excludeIds: recipe ? [recipe.id] : [],
  });
  return { suggestions: [...substitutes.map((text) => ({ kind: 'substitute' as const, text })), ...others], source };
}
