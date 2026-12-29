import type { IsoDate, MealSlot } from '@shared/api-types';
import { isoWeekday } from '../../lib/dates';

/**
 * Consignes de planning en français → contraintes structurées (déterministe, sans IA).
 *
 * Entrées : consignes ponctuelles (GenerateWeekRequest.instructions) et permanentes
 * (settings.plannerInstructions). Chaque phrase est découpée en propositions, puis lue :
 *   - cible : protéine (viande, porc, bœuf, volaille/poulet, agneau, poisson, fruits de mer, œufs,
 *     protéine animale), régime (végétarien, végan), légumes, type de plat (soupe, pizza, pâtes…),
 *     mot d'ingrédient connu des recettes du foyer (« champignons »), temps (rapide, 30 min max),
 *     repas à l'extérieur / libre, restes ;
 *   - mode : exigence (« viande à chaque repas »), interdiction (« pas de porc », « sans viande le
 *     midi »), préférence (« plus de légumes », « plutôt du poisson »), à éviter (« moins de
 *     pâtes »), limite (« pas plus de deux fois du porc »), espacement (« pas de pâtes deux jours de
 *     suite ») ;
 *   - créneaux : jours, midi/soir/petit-déjeuner, « en semaine », « le week-end », « tous les
 *     jours », « à chaque repas », « sauf le lundi », prénom d'une personne (« pour Margaux ») ;
 *   - quantité : chaque repas du créneau, au moins N fois, une fois par jour cité, au plus N fois.
 * Ce qui n'est pas compris est renvoyé tel quel (`ignored`) pour le dire à l'utilisateur.
 *
 * Application (heuristic.ts, planner.ts, swap.ts) : `applicableConstraints` + `resolveSlotRules`
 * donnent, pour un repas, les règles à respecter (conflits résolus : consigne de la semaine >
 * consigne permanente, puis la plus précise l'emporte), `constraintMatches` dit si une recette
 * satisfait une contrainte.
 */

const NBSP = '\u00a0';

// =============================================================================
// Types
// =============================================================================

export type ProteinCode = 'viande' | 'porc' | 'boeuf' | 'volaille' | 'agneau' | 'poisson' | 'fruits_de_mer' | 'oeuf' | 'animal';

export type ConstraintTarget =
  | { kind: 'protein'; proteins: ProteinCode[]; label: string }
  | { kind: 'diet'; diet: 'vegetarien' | 'vegan'; label: string }
  | { kind: 'veggie'; label: string }
  | { kind: 'dish'; dish: string; label: string }
  | { kind: 'keyword'; word: string; label: string }
  | { kind: 'quick'; maxMinutes: number; label: string }
  | { kind: 'long'; label: string }
  | { kind: 'out'; label: string }
  | { kind: 'free'; label: string }
  | { kind: 'leftovers'; label: string };

export type ConstraintMode = 'require' | 'forbid' | 'prefer' | 'avoid' | 'limit' | 'spacing';

export type ConstraintQuantity = { type: 'each' } | { type: 'atLeast'; n: number } | { type: 'perDay' } | { type: 'atMost'; n: number };

export interface SlotCombo {
  /** Jour ISO : 1 = lundi … 7 = dimanche. */
  day: number;
  slot: MealSlot;
}

export interface PlanConstraint {
  id: string;
  source: 'week' | 'permanent';
  /** Position dans les consignes (départage). */
  order: number;
  /** Fragment d'origine. */
  text: string;
  /** Résumé lisible (« viande à chaque repas »). */
  label: string;
  mode: ConstraintMode;
  /** Cibles (OU) : « viande ou poisson ». */
  targets: ConstraintTarget[];
  /** « un repas sans viande » : la recette ne doit PAS correspondre aux cibles. */
  negated: boolean;
  quantity: ConstraintQuantity;
  combos: SlotCombo[];
  /** Prénoms normalisés : la contrainte ne vaut que si l'une de ces personnes est présente. */
  persons: string[];
}

export interface ParsedInstructions {
  constraints: PlanConstraint[];
  /** Résumés des consignes comprises (dans l'ordre, sans doublon). */
  understood: string[];
  /** Fragments non compris (texte d'origine). */
  ignored: string[];
  /** « Petit budget », « pas cher »… : mode économies. */
  economy: boolean;
  /** Restes demandés (« un plat à base de restes ») ou refusés (« pas de restes »). */
  leftovers: { wanted: boolean; max: number | null } | null;
}

export interface ParseOptions {
  /** Prénoms des personnes du foyer (« pas de poisson pour Margaux »). */
  personNames?: readonly string[];
  /** Mots des recettes du foyer (titres, tags, ingrédients) : « pas de champignons ». */
  vocabulary?: Iterable<string>;
}

// =============================================================================
// Normalisation
// =============================================================================

/** Minuscules, sans accents, œ → oe, apostrophes et ponctuation → espaces. */
export function normText(s: string): string {
  return s
    .toLocaleLowerCase('fr-FR')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'`´]/g, ' ')
    .replace(/(\d)\s*[/]\s*(\d)/g, '$1/$2')
    .replace(/[^a-z0-9/\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Singulier approximatif (« pâtes » → « pate », « poireaux » → « poireau »). */
export function stemWord(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('aux') && w.length > 4) return `${w.slice(0, -3)}au`;
  if (/[sx]$/.test(w) && !/(?:ss|is|us|ous|as)$/.test(w)) return w.slice(0, -1);
  return w;
}

function words(s: string): string[] {
  return normText(s).split(' ').filter(Boolean);
}

// =============================================================================
// Lexique
// =============================================================================

const DAY_NAMES = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const DAY_RE: [RegExp, number][] = [
  [/\blundis?\b/g, 1],
  [/\bmardis?\b/g, 2],
  [/\b(?:mercredis?|mecredis?|mercerdis?|mercedis?|merecredi)\b/g, 3],
  [/\bjeudis?\b/g, 4],
  [/\b(?:vendredis?|vendredie|vendredy|vendedi)\b/g, 5],
  [/\bsamedis?\b/g, 6],
  [/\b(?:dimanches?|dimache|diamnche)\b/g, 7],
];
const DAY_WORD = '(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)';

const SLOT_RE: [RegExp, MealSlot][] = [
  [/\b(?:petits? dej(?:euners?)?|p tits? dej(?:euners?)?|ptits? dej(?:euners?)?|matins?|matinees?|breakfast)\b/g, 'breakfast'],
  [/\b(?:dejeuners?|dej|midis?|lunch)\b/g, 'lunch'],
  [/\b(?:soirs?|soirees?|diners?|dinner|soupers?)\b/g, 'dinner'],
];

const NUMBER_WORDS: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10 };
const NUM = '(une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|\\d{1,2})';
function numOf(s: string): number {
  return NUMBER_WORDS[s] ?? Number(s);
}

const MEAT_TITLE = ['viande', 'poulet', 'boeuf', 'porc', 'jambon', 'lardon', 'saucisse', 'steak', 'veau', 'canard', 'dinde', 'agneau', 'merguez', 'chorizo', 'bacon', 'carne', 'bourguignon', 'blanquette', 'gigot', 'kebab', 'roti', 'escalope', 'cordon', 'nugget', 'boulette', 'magret', 'lapin', 'pintade', 'andouillette', 'saucisson', 'knack', 'chipolata', 'filet mignon', 'cote'];
const PROTEIN_TITLE: Record<Exclude<ProteinCode, 'animal'>, string[]> = {
  viande: MEAT_TITLE,
  porc: ['porc', 'jambon', 'lardon', 'saucisse', 'chorizo', 'bacon', 'saucisson', 'andouillette', 'knack', 'chipolata', 'filet mignon'],
  boeuf: ['boeuf', 'steak', 'bourguignon', 'carne', 'bavette', 'entrecote', 'bolognaise'],
  volaille: ['poulet', 'dinde', 'canard', 'volaille', 'pintade', 'magret', 'nugget', 'chapon', 'cordon'],
  agneau: ['agneau', 'gigot', 'mouton', 'navarin'],
  poisson: ['poisson', 'saumon', 'cabillaud', 'thon', 'colin', 'merlu', 'sardine', 'maquereau', 'truite', 'dorade', 'lieu noir', 'brandade', 'bar', 'sole', 'haddock', 'lotte', 'eglefin', 'surimi'],
  fruits_de_mer: ['crevette', 'moule', 'gambas', 'calamar', 'coquillage', 'saint jacques', 'st jacques', 'fruits de mer', 'homard', 'langoustine', 'seiche', 'poulpe'],
  oeuf: ['omelette', 'oeuf'],
};
const PROTEIN_FLAGS: Record<Exclude<ProteinCode, 'animal'>, string[]> = {
  viande: ['viande', 'porc', 'boeuf', 'volaille', 'agneau'],
  porc: ['porc'],
  boeuf: ['boeuf'],
  volaille: ['volaille'],
  agneau: ['agneau'],
  poisson: ['poisson'],
  fruits_de_mer: ['fruits_de_mer'],
  oeuf: ['oeuf'],
};
export const PROTEIN_LABEL: Record<ProteinCode, string> = {
  viande: 'viande',
  porc: 'porc',
  boeuf: 'bœuf',
  volaille: 'volaille',
  agneau: 'agneau',
  poisson: 'poisson',
  fruits_de_mer: 'fruits de mer',
  oeuf: 'œufs',
  animal: 'protéine animale',
};

interface DishDef {
  key: string;
  re: RegExp;
  label: string;
  /** Mots (normalisés, singuliers) cherchés dans le titre et les tags. */
  match: string[];
  courses?: string[];
  /** Plat « noté tel quel » si le foyer n'a aucune recette correspondante. */
  custom?: boolean;
}

/** Types de plats reconnus (ordre : expressions longues d'abord). */
export const DISHES: DishDef[] = [
  { key: 'pot_au_feu', re: /\bpot au feu\b/g, label: 'pot-au-feu', match: ['pot au feu'], custom: true },
  { key: 'hot_dog', re: /\bhot ?dogs?\b/g, label: 'hot-dogs', match: ['hot dog'], custom: true },
  { key: 'quiche', re: /\b(?:quiches?|tartes? salees?|tourtes?)\b/g, label: 'quiche', match: ['quiche', 'tarte salee', 'tourte'] },
  { key: 'four', re: /\b(?:au four|four)\b/g, label: 'four', match: ['four', 'au four', 'gratin', 'roti'] },
  { key: 'soupe', re: /\b(?:soupes?|potages?|veloutes?|bouillons?|minestrone|gaspacho)\b/g, label: 'soupe', match: ['soupe', 'potage', 'veloute', 'bouillon', 'minestrone', 'gaspacho'], courses: ['soup'] },
  { key: 'salade', re: /\bsalades?\b/g, label: 'salade', match: ['salade'], courses: ['salad'] },
  { key: 'pizza', re: /\bpizzas?\b/g, label: 'pizza', match: ['pizza'], custom: true },
  { key: 'lasagne', re: /\blasagnes?\b/g, label: 'lasagnes', match: ['lasagne'], custom: true },
  {
    key: 'pates',
    re: /\b(?:pates|spaghettis?|nouilles|tagliatelles?|coquillettes|macaronis?|raviolis?|penne|linguine|fusilli)\b/g,
    label: 'pâtes',
    match: ['pate', 'pates', 'spaghetti', 'tagliatelle', 'penne', 'coquillette', 'macaroni', 'lasagne', 'ravioli', 'nouille', 'gnocchi', 'linguine', 'fusilli', 'carbonara', 'bolognaise', 'pesto'],
  },
  { key: 'riz', re: /\b(?:riz|risottos?|paellas?)\b/g, label: 'riz', match: ['riz', 'risotto', 'paella'] },
  { key: 'gratin', re: /\bgratins?\b/g, label: 'gratin', match: ['gratin', 'parmentier'] },
  { key: 'burger', re: /\b(?:burgers?|hamburgers?)\b/g, label: 'burgers', match: ['burger', 'hamburger'], custom: true },
  { key: 'curry', re: /\bcurrys?\b/g, label: 'curry', match: ['curry'] },
  { key: 'raclette', re: /\braclettes?\b/g, label: 'raclette', match: ['raclette'], custom: true },
  { key: 'fondue', re: /\bfondues?\b/g, label: 'fondue', match: ['fondue'], custom: true },
  { key: 'tartiflette', re: /\btartiflettes?\b/g, label: 'tartiflette', match: ['tartiflette'], custom: true },
  { key: 'crepes', re: /\b(?:crepes?|galettes?)\b/g, label: 'crêpes', match: ['crepe', 'galette'], custom: true },
  { key: 'omelette', re: /\bomelettes?\b/g, label: 'omelette', match: ['omelette'] },
  { key: 'friture', re: /\b(?:fritures?|frites|frit|frits|beignets?|panes?)\b/g, label: 'friture', match: ['friture', 'frite', 'frit', 'beignet', 'pane', 'nugget'] },
  { key: 'couscous', re: /\bcouscous\b/g, label: 'couscous', match: ['couscous'], custom: true },
  { key: 'tajine', re: /\bta[jg]ines?\b/g, label: 'tajine', match: ['tajine', 'tagine'], custom: true },
  { key: 'wok', re: /\bwoks?\b/g, label: 'wok', match: ['wok', 'saute'] },
  { key: 'barbecue', re: /\b(?:barbecues?|bbq|barbec|grillades?)\b/g, label: 'barbecue', match: ['barbecue', 'grillade', 'brochette'], custom: true },
  { key: 'tacos', re: /\b(?:tacos|fajitas?|burritos?)\b/g, label: 'tacos', match: ['tacos', 'fajita', 'burrito'], custom: true },
  { key: 'sushi', re: /\b(?:sushis?|makis?)\b/g, label: 'sushis', match: ['sushi', 'maki'], custom: true },
  { key: 'croque', re: /\bcroques?(?: monsieur)?\b/g, label: 'croque-monsieur', match: ['croque'], custom: true },
  { key: 'chili', re: /\bchili\b/g, label: 'chili', match: ['chili'] },
  { key: 'hachis', re: /\bhachis\b/g, label: 'hachis parmentier', match: ['hachis', 'parmentier'] },
  { key: 'puree', re: /\bpurees?\b/g, label: 'purée', match: ['puree', 'parmentier'] },
  { key: 'choucroute', re: /\bchoucroutes?\b/g, label: 'choucroute', match: ['choucroute'], custom: true },
  { key: 'cassoulet', re: /\bcassoulets?\b/g, label: 'cassoulet', match: ['cassoulet'], custom: true },
  { key: 'blanquette', re: /\bblanquettes?\b/g, label: 'blanquette', match: ['blanquette'], custom: true },
  { key: 'gaufres', re: /\bgaufres?\b/g, label: 'gaufres', match: ['gaufre'], custom: true },
  { key: 'sandwich', re: /\bsandwich(?:s|es)?\b/g, label: 'sandwichs', match: ['sandwich', 'wrap'], custom: true },
];
const DISH_BY_KEY = new Map(DISHES.map((d) => [d.key, d]));

interface TargetDef {
  re: RegExp;
  make: (m: RegExpMatchArray) => ConstraintTarget;
}

const protein = (p: ProteinCode[], label: string): ConstraintTarget => ({ kind: 'protein', proteins: p, label });

const TARGET_DEFS: TargetDef[] = [
  { re: /\b(?:fruits? de mer|crustaces?|crevettes?|moules?|gambas|calamars?|saint jacques|st jacques|coquillages?)\b/g, make: () => protein(['fruits_de_mer'], 'fruits de mer') },
  { re: /\bproteines? animales?\b/g, make: () => protein(['animal'], 'protéine animale') },
  { re: /\bviandes? rouges?\b/g, make: () => protein(['boeuf', 'agneau'], 'viande rouge') },
  { re: /\bviandes? blanches?\b/g, make: () => protein(['volaille', 'porc'], 'viande blanche') },
  { re: /\b(?:vegan(?:e|s|es)?|vegetalien(?:ne|s|nes)?|vegetal)\b/g, make: () => ({ kind: 'diet', diet: 'vegan', label: 'végan' }) },
  {
    re: /\b(?:v[ea]g[ea]t[ae]r[iy][ea]?n(?:ne|s|nes)?|vegetarienne?s?|vegeta|veges?|veggies?|veg|vegetarian|vegetariens)\b/g,
    make: () => ({ kind: 'diet', diet: 'vegetarien', label: 'végétarien' }),
  },
  { re: /\b(?:viandes?|vainde|viende|viandre|vande|viangde)\b/g, make: () => protein(['viande'], 'viande') },
  { re: /\b(?:porcs?|cochon|jambons?|lardons?|saucisses?|saucissons?|charcuteries?|bacon|chorizo)\b/g, make: () => protein(['porc'], 'porc') },
  { re: /\b(?:boeufs?|beuf|steaks?|steacks?|bavettes?|entrecotes?)\b/g, make: () => protein(['boeuf'], 'bœuf') },
  { re: /\b(?:poulets?|poullet|poulet)\b/g, make: () => protein(['volaille'], 'poulet') },
  { re: /\b(?:volailles?|dindes?|canards?|pintades?|chapons?)\b/g, make: () => protein(['volaille'], 'volaille') },
  { re: /\b(?:agneaux?|moutons?|gigots?)\b/g, make: () => protein(['agneau'], 'agneau') },
  {
    re: /\b(?:poissons?|poison|poisons|poisson|poissson|saumons?|cabillauds?|colins?|thon|merlus?|sardines?|maquereaux?|truites?|dorades?)\b/g,
    make: () => protein(['poisson'], 'poisson'),
  },
  { re: /\boeufs?\b/g, make: () => protein(['oeuf'], 'œufs') },
  { re: /\b(?:legumes?|crudites?|verdure)\b/g, make: () => ({ kind: 'veggie', label: 'légumes' }) },
];

/** Mots outils et mots du lexique : jamais pris pour un ingrédient. */
const STOPWORDS = new Set(
  (
    'a ai as au aux avec avoir bien bon bonne c ca ce ces cet cette chez comme d dans de des du elle elles en encore est et etre eux fais faire fait faut il ils j je l la le les leur leurs lui m ma mais me meme mes moi mon n ne nos notre nous on ou par pas peu plus pour qu que quel quelle qui quoi s sa se ses si son sont sur ta te tes toi ton tous tout toute toutes tres trop tu un une vos votre vous y ' +
    'manger mange mangeons mangez mangent veux voudrais voudrait aimerais aimerait souhaite souhaiterais merci svp stp please menu menus repas plat plats jour jours fois semaine semaines prochaine prochain ' +
    'enfants enfant famille petits grands papa maman bebe parents invites invite quelque chose truc trucs genre style type idee idees envie besoin moins max maximum minimum heure heures minute minutes ' +
    'recette recettes cuisine cuisiner cuisinee prepare preparer faire fait maison sauce frais fraiche bio leger legere plutot souvent toujours jamais aucun aucune sans eviter evite autre autres ' +
    'terre pommes pomme fin debut'
  ).split(' '),
);

// =============================================================================
// Lecture d'une proposition
// =============================================================================

type Mark =
  | { t: 'day'; pos: number; day: number }
  | { t: 'slot'; pos: number; slot: MealSlot }
  | { t: 'days'; pos: number; days: number[] }
  | { t: 'everyday'; pos: number }
  | { t: 'each'; pos: number }
  | { t: 'qty'; pos: number; n: number; unit: string }
  | { t: 'atLeast'; pos: number }
  | { t: 'atMost'; pos: number }
  | { t: 'mod'; pos: number; mod: 'forbid' | 'sans' | 'avoid' | 'prefer' }
  | { t: 'target'; pos: number; target: ConstraintTarget }
  | { t: 'time'; pos: number; minutes: number }
  | { t: 'quick'; pos: number }
  | { t: 'long'; pos: number }
  | { t: 'budget'; pos: number }
  | { t: 'leftovers'; pos: number; none: boolean }
  | { t: 'out'; pos: number }
  | { t: 'free'; pos: number }
  | { t: 'spacing'; pos: number }
  | { t: 'except'; pos: number }
  | { t: 'person'; pos: number; name: string };

interface Scan {
  marks: Mark[];
  /** Texte restant (parties lues masquées). */
  rest: string;
}

function scan(norm: string, opts: { personNames: string[]; vocabulary: Set<string> }): Scan {
  let work = ` ${norm} `;
  const marks: Mark[] = [];
  const mask = (start: number, len: number) => {
    work = work.slice(0, start) + ' '.repeat(len) + work.slice(start + len);
  };
  const take = (re: RegExp, fn: ((m: RegExpExecArray) => Mark | Mark[] | null) | null, opt: { maskGroup?: number } = {}) => {
    const r = new RegExp(re.source, 'g');
    const found: RegExpExecArray[] = [];
    let m: RegExpExecArray | null;
    while ((m = r.exec(work))) {
      if (!m[0].trim()) {
        r.lastIndex++;
        continue;
      }
      found.push(m);
    }
    for (const f of found) {
      const res = fn ? fn(f) : null;
      if (res) marks.push(...(Array.isArray(res) ? res : [res]));
      if (opt.maskGroup != null && f[opt.maskGroup] != null) {
        const off = f[0].indexOf(f[opt.maskGroup]);
        mask(f.index + off, f[opt.maskGroup].length);
      } else mask(f.index, f[0].length);
    }
  };

  // Expressions neutres (à ne pas lire comme des consignes).
  take(/\b(?:par personne|chez nous|chez moi|chez soi|a la maison|le reste de la semaine|le reste du temps|du reste|merci|s il te plait|s il vous plait)\b/, null);

  // Temps explicites : « 30 min max », « en 20 minutes », « 1h max », « une demi-heure ».
  take(/(?:\b(?:en|max(?:imum)?|maxi|au plus|moins de|moins d|pas plus de|pas plus d|grand max|sous|<)\s?)?\b(\d{1,3})\s?(?:min(?:ute)?s?|mn|mins|m)\b(?:\s(?:max(?:imum)?|maxi|grand max|au plus|maximum|top chrono))?/, (m) => ({ t: 'time', pos: m.index, minutes: Number(m[1]) }));
  take(/(?:\b(?:en|max(?:imum)?|maxi|au plus|moins d|moins de|pas plus d|pas plus de)\s)?\b(\d)\s?h(?:eures?)?\s?(\d{2})?\b(?:\s(?:max(?:imum)?|maxi))?/, (m) => ({ t: 'time', pos: m.index, minutes: Number(m[1]) * 60 + Number(m[2] ?? 0) }));
  take(/(?:\b(?:en|max(?:imum)?|moins d|pas plus d)\s)?\b(?:une demi heure|1\/2 heure|demi heure)\b/, (m) => ({ t: 'time', pos: m.index, minutes: 30 }));
  take(/(?:\b(?:en|max(?:imum)?|moins d|pas plus d)\s)?\b(?:trois quarts? d heure|3\/4 d heure)\b/, (m) => ({ t: 'time', pos: m.index, minutes: 45 }));
  take(/(?:\b(?:en|max(?:imum)?|moins d|pas plus d)\s)?\b(?:un quart d heure)\b/, (m) => ({ t: 'time', pos: m.index, minutes: 15 }));
  take(/(?:\b(?:en|max(?:imum)?|moins d|pas plus d)\s)?\bune heure\b(?:\s(?:max(?:imum)?|maxi))?/, (m) => ({ t: 'time', pos: m.index, minutes: 60 }));

  // Espacement : « deux jours de suite », « d'affilée ».
  take(/\b(?:(?:deux|2) (?:jours|soirs|midis|repas|fois) (?:de suite|d affilee|consecutifs?|a la suite|d affile)|d affilee|d affile|de suite|a la suite|consecuti(?:f|fs|ve|ves)|coup sur coup|enchainer|enchaines?)\b/, (m) => ({
    t: 'spacing',
    pos: m.index,
  }));

  // Plages de jours : « du lundi au jeudi ».
  take(new RegExp(`\\bdu ${DAY_WORD}s? au ${DAY_WORD}s?\\b`), (m) => {
    const a = DAY_NAMES.indexOf(m[1]) + 1;
    const b = DAY_NAMES.indexOf(m[2]) + 1;
    const days: number[] = [];
    for (let d = a; d !== b; d = (d % 7) + 1) days.push(d);
    days.push(b);
    return { t: 'days', pos: m.index, days };
  });

  // Rapide / long.
  take(/\b(?:rien de (?:trop )?longs?|pas (?:de |des )?(?:plats? )?(?:trop )?longs?|pas trop long(?:ue)?s?|pas de plats? qui (?:prennent|prend) du temps|rapides?|rapidement|vite faits?|vite|express|sur le pouce|simples?|faciles?|courts?|sans chichis?|pas compliques?|pas de prise de tete|rien de complique)\b/, (m) => ({ t: 'quick', pos: m.index }));
  take(/\b(?:plats? longs?|longs? plats?|on a (?:le|du) temps|prendre le temps|plus de temps|mijotes?|mijoter|qui mijote|plats? du dimanche|longs?|elabores?)\b/, (m) => ({ t: 'long', pos: m.index }));

  // Budget.
  take(/\b(?:petits? budgets?|budgets? serres?|budgets? reduits?|budgets? limites?|pas cher(?:e|s|es)?|pas trop cher(?:e|s|es)?|bon marche|economiques?|economies?|economiser|econome|moins cher(?:e|s|es)?|fin de mois|petits? prix|prix bas|serrer (?:le|la) (?:budget|ceinture)|radin|mode eco)\b/, (m) => ({ t: 'budget', pos: m.index }));

  // Restes, repas dehors / libres.
  take(/\b(?:pas de restes?|sans restes?|aucun restes?|jamais de restes?)\b/, (m) => ({ t: 'leftovers', pos: m.index, none: true }));
  take(/\b(?:a base de restes?|plats? de restes?|les restes|des restes|restes?)\b/, (m) => ({ t: 'leftovers', pos: m.index, none: false }));
  take(/\b(?:au restaurant|restaurants?|restau|restos?|au resto|dehors|a l exterieur|exterieur|invites? chez \w+|chez (?:des|les|mes|nos|ses|la|le|belle|beau|grand|grands) [a-z]+|chez [a-z]{3,}|traiteur|livraison|plats? a emporter|a emporter|fast food|mcdo|kfc)\b/, (m) => ({ t: 'out', pos: m.index }));
  take(/\b(?:repas libres?|libres?|pas de repas|on ne mange pas(?! (?:de|d|du|des|le|la|les|l|trop|souvent)\b)|on mange pas(?! (?:de|d|du|des|le|la|les|l|trop|souvent)\b)|pas a la maison|absents?|personne|on n est pas la|on est pas la|pas la|sans repas|rien de prevu|jeune)\b/, (m) => ({ t: 'free', pos: m.index }));

  // Limites et minimums.
  take(/\b(?:pas plus de|pas plus d|pas plus|au plus|maximum|max|au maximum|maxi|grand max|jamais plus de|limite a|limitee a)\b/, (m) => ({ t: 'atMost', pos: m.index }));
  take(/\b(?:au moins|minimum|mini|au minimum)\b/, (m) => ({ t: 'atLeast', pos: m.index }));

  // Fréquences.
  take(/\b(?:tous les jours|tout les jours|toute les jours|chaque jour|tlj|quotidiennement|tous les jours de la semaine)\b/, (m) => ({ t: 'everyday', pos: m.index }));
  take(/\b(?:a chaque repas|a tous les repas|a tout les repas|chaque repas|tous les repas|tout les repas|tous repas|toujours|systematiquement|a chaque fois|chaque fois|a chaque|a volonte)\b/, (m) => ({ t: 'each', pos: m.index }));
  take(/\b(?:tous les|tout les|toutes les|tous|chaque|chaques)\s(?=(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|soir|midi|matin|dej|diner|dejeuner|week|we\b|jour|repas|semaine))/, (m) => ({ t: 'each', pos: m.index }));

  // Créneaux larges.
  take(/\b(?:le week ?ends?|les week ?ends?|ce week ?end|du week ?end|week ?ends?|weekends?|we|w e|fin de semaine)\b/, (m) => ({ t: 'days', pos: m.index, days: [6, 7] }));
  take(/\b(?:en semaine|de semaine|jours? de (?:la )?semaine|jours? ouvres?|jours? de travail|jours d ecole)\b/, (m) => ({ t: 'days', pos: m.index, days: [1, 2, 3, 4, 5] }));
  take(/(?<!\b(?:toute|cette|de|par|dans|la) )\bla semaine\b/, (m) => ({ t: 'days', pos: m.index, days: [1, 2, 3, 4, 5] }));
  take(/\b(?:cette semaine|toute la semaine|de la semaine|par semaine|dans la semaine|la semaine prochaine|semaine prochaine)\b/, null);

  // Quantités : « deux fois », « 2x », « un soir », « un plat ».
  take(new RegExp(`\\b${NUM}\\s?(fois|x|repas|plats?|jours?|soirs?|soirees?|midis?|diners?|dejeuners?)\\b`), (m) => {
    const unit = m[2];
    const n = numOf(m[1]);
    const isSlot = /^(soir|soiree|midi|diner|dejeuner)s?$/.test(unit);
    return { t: 'qty', pos: m.index, n, unit: isSlot ? (/^(midi|dejeuner)/.test(unit) ? 'lunch' : 'dinner') : unit.replace(/s$/, '') };
  }, { maskGroup: 1 });
  // L'unité « fois/repas/plat/jour » est lue, le créneau (« soir ») reste pour l'étape suivante.
  take(/\b(?:fois|repas|plats?)\b/, null);

  // Jours et créneaux.
  for (const [re, day] of DAY_RE) take(re, (m) => ({ t: 'day', pos: m.index, day }));
  for (const [re, slot] of SLOT_RE) take(re, (m) => ({ t: 'slot', pos: m.index, slot }));

  // Personnes.
  for (const name of opts.personNames) {
    if (name.length < 2) continue;
    take(new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), (m) => ({ t: 'person', pos: m.index, name }));
  }

  // Exceptions.
  take(/\b(?:sauf|hormis|excepte|a part|mis a part|hors|en dehors du|en dehors de)\b/, (m) => ({ t: 'except', pos: m.index }));

  // Modificateurs d'intention (avant les cibles pour « pas trop de », « n'aime pas »).
  take(/\b(?:evite[rsz]?|eviter|evitons|evitez|moins de|moins d|peu de|peu d|limite[rsz]?|limiter|pas trop de|pas trop d|pas trop|pas souvent|rarement|n aime(?:nt)? pas|n aime(?:nt)? pas trop|aime(?:nt)? pas|deteste(?:nt)?|horreur|pas fan|pas fans|naime pas)\b/, (m) => ({ t: 'mod', pos: m.index, mod: 'avoid' }));
  take(/\b(?:plus de|plus d|davantage|beaucoup de|beaucoup d|plutot|de preference|si possible|idealement|privilegie[rsz]?|privilegier|favorise[rsz]?|favoriser|aime(?:nt)?|adore(?:nt)?|raffole(?:nt)?|envie de|envie d|en priorite|souvent|regulierement)\b/, (m) => {
    // « ne … plus de » : interdiction.
    const before = work.slice(Math.max(0, m.index - 30), m.index);
    if (/^plus/.test(m[0]) && /\bn(?:e)?\s(?:\w+\s){0,3}$/.test(before)) return { t: 'mod', pos: m.index, mod: 'forbid' };
    return { t: 'mod', pos: m.index, mod: 'prefer' };
  });
  take(/\b(?:pas|aucun|aucune|aucuns|jamais|zero|ni|interdits?|interdites?|bannis?|bannir|exclus?|exclure|surtout pas|non|stop)\b/, (m) => ({ t: 'mod', pos: m.index, mod: 'forbid' }));
  take(/\bsans\b/, (m) => ({ t: 'mod', pos: m.index, mod: 'sans' }));

  // Cibles.
  for (const d of DISHES) take(d.re, (m) => ({ t: 'target', pos: m.index, target: { kind: 'dish', dish: d.key, label: d.label } }));
  for (const def of TARGET_DEFS) take(def.re, (m) => ({ t: 'target', pos: m.index, target: def.make(m) }));

  // Mots d'ingrédients connus des recettes du foyer.
  const re = /\b[a-z]{4,}\b/g;
  let m: RegExpExecArray | null;
  const found: { pos: number; word: string; raw: string }[] = [];
  while ((m = re.exec(work))) {
    const w = m[0];
    const st = stemWord(w);
    if (STOPWORDS.has(w) || STOPWORDS.has(st)) continue;
    if (opts.vocabulary.has(st)) found.push({ pos: m.index, word: st, raw: w });
  }
  for (const f of found) {
    marks.push({ t: 'target', pos: f.pos, target: { kind: 'keyword', word: f.word, label: f.raw } });
    mask(f.pos, f.raw.length);
  }

  marks.sort((a, b) => a.pos - b.pos);
  return { marks, rest: work };
}

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const MAIN_SLOTS: MealSlot[] = ['lunch', 'dinner'];
const ALL_SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner'];

function product(days: number[], slots: MealSlot[]): SlotCombo[] {
  const out: SlotCombo[] = [];
  for (const d of days) for (const s of slots) out.push({ day: d, slot: s });
  return out;
}

function comboKey(c: SlotCombo): string {
  return `${c.day}:${c.slot}`;
}

function uniqCombos(list: SlotCombo[]): SlotCombo[] {
  const seen = new Map<string, SlotCombo>();
  for (const c of list) seen.set(comboKey(c), c);
  const order: Record<MealSlot, number> = { breakfast: 0, lunch: 1, dinner: 2 };
  return [...seen.values()].sort((a, b) => a.day - b.day || order[a.slot] - order[b.slot]);
}

/**
 * Créneaux d'une liste de marques jours/créneaux. Un jour suivi d'un créneau est apparié
 * (« lundi soir ») ; « lundi et mardi soir » → les deux soirs ; « lundi midi et soir » → les deux
 * repas du lundi ; des créneaux sans jour valent pour tous les jours.
 */
function combosOf(marks: Mark[], defaultSlots: MealSlot[]): { combos: SlotCombo[]; hasDays: boolean; hasSlots: boolean } | null {
  const items = marks.filter((m) => m.t === 'day' || m.t === 'days' || m.t === 'slot' || m.t === 'everyday');
  if (!items.length) return null;
  const pairs: SlotCombo[] = [];
  const freeSlots: MealSlot[] = [];
  let pending: number[] = [];
  let lastPaired: number[] = [];
  let prevWasSlot = false;
  let hasDays = false;
  let hasSlots = false;
  let everyday = false;
  for (const it of items) {
    if (it.t === 'day' || it.t === 'days') {
      hasDays = true;
      if (prevWasSlot) {
        lastPaired = [];
      }
      pending.push(...(it.t === 'day' ? [it.day] : it.days));
      prevWasSlot = false;
    } else if (it.t === 'everyday') {
      everyday = true;
      prevWasSlot = false;
    } else if (it.t === 'slot') {
      hasSlots = true;
      if (pending.length) {
        for (const d of pending) pairs.push({ day: d, slot: it.slot });
        lastPaired = pending;
        pending = [];
      } else if (prevWasSlot && lastPaired.length) {
        for (const d of lastPaired) pairs.push({ day: d, slot: it.slot });
      } else freeSlots.push(it.slot);
      prevWasSlot = true;
    }
  }
  const out: SlotCombo[] = [...pairs];
  if (pending.length) out.push(...product(pending, freeSlots.length ? freeSlots : defaultSlots));
  if (freeSlots.length && !pairs.length && !pending.length) out.push(...product(ALL_DAYS, freeSlots));
  if (everyday && !hasDays) {
    if (!out.length) out.push(...product(ALL_DAYS, freeSlots.length ? freeSlots : defaultSlots));
  }
  return { combos: uniqCombos(out), hasDays: hasDays || everyday, hasSlots };
}

interface ClauseResult {
  constraints: Omit<PlanConstraint, 'id' | 'source' | 'order' | 'text'>[];
  economy: boolean;
  leftovers: { wanted: boolean; max: number | null } | null;
  understood: boolean;
}

function hasTargetish(marks: Mark[]): boolean {
  return marks.some((m) => ['target', 'quick', 'long', 'budget', 'leftovers', 'out', 'free', 'time'].includes(m.t));
}
function hasFrame(marks: Mark[]): boolean {
  return marks.some((m) => ['day', 'days', 'slot', 'everyday', 'each', 'qty', 'mod', 'atMost', 'atLeast', 'spacing', 'except', 'person'].includes(m.t));
}

const INCLUSION_KINDS = new Set(['protein', 'dish', 'keyword', 'veggie']);

function interpret(sc: Scan): ClauseResult {
  const marks = sc.marks;
  const res: ClauseResult = { constraints: [], economy: false, leftovers: null, understood: false };
  if (marks.some((m) => m.t === 'budget')) {
    res.economy = true;
    res.understood = true;
  }
  const exceptPos = marks.find((m) => m.t === 'except')?.pos ?? Infinity;
  const inc = marks.filter((m) => m.pos < exceptPos);
  const exc = marks.filter((m) => m.pos > exceptPos);
  const qty = inc.find((m): m is Extract<Mark, { t: 'qty' }> => m.t === 'qty');
  const each = inc.some((m) => m.t === 'each');
  const everyday = inc.some((m) => m.t === 'everyday');
  const atMost = inc.some((m) => m.t === 'atMost');
  const spacing = marks.some((m) => m.t === 'spacing');
  const persons = [...new Set(marks.filter((m): m is Extract<Mark, { t: 'person' }> => m.t === 'person').map((m) => m.name))];
  const qtySlot: MealSlot | null = qty && (qty.unit === 'lunch' || qty.unit === 'dinner') ? (qty.unit as MealSlot) : null;

  const scopeFor = (defaultSlots: MealSlot[]): { combos: SlotCombo[]; explicit: boolean; hasDays: boolean; hasSlots: boolean } => {
    const extra: Mark[] = qtySlot && !inc.some((m) => m.t === 'slot') ? [{ t: 'slot', pos: qty!.pos, slot: qtySlot }] : [];
    const base = combosOf([...inc, ...extra].sort((a, b) => a.pos - b.pos), defaultSlots);
    let combos = base?.combos ?? product(ALL_DAYS, defaultSlots);
    if (exc.length) {
      const ex = combosOf(exc, ALL_SLOTS);
      if (ex) {
        const drop = new Set(ex.combos.map(comboKey));
        combos = combos.filter((c) => !drop.has(comboKey(c)));
      }
    }
    return { combos, explicit: !!base || each, hasDays: !!base?.hasDays, hasSlots: !!base?.hasSlots };
  };

  // Restes.
  const lo = marks.find((m): m is Extract<Mark, { t: 'leftovers' }> => m.t === 'leftovers');
  if (lo) {
    res.understood = true;
    res.leftovers = lo.none ? { wanted: false, max: null } : { wanted: true, max: qty && (qty.unit === 'fois' || qty.unit === 'repas' || qty.unit === 'plat' || qty.unit === 'x') ? qty.n : null };
  }

  // Repas dehors / libre : il faut un créneau précis.
  for (const kind of ['out', 'free'] as const) {
    if (!inc.some((m) => m.t === kind)) continue;
    const scope = scopeFor(MAIN_SLOTS);
    if (!scope.hasDays && !scope.hasSlots) continue;
    if (!scope.combos.length) continue;
    res.understood = true;
    res.constraints.push({
      label: '',
      mode: 'require',
      targets: [kind === 'out' ? { kind: 'out', label: 'repas à l’extérieur' } : { kind: 'free', label: 'repas libre' }],
      negated: false,
      quantity: { type: 'each' },
      combos: scope.combos,
      persons,
    });
  }

  // Temps.
  const time = inc.find((m): m is Extract<Mark, { t: 'time' }> => m.t === 'time');
  const quick = inc.find((m) => m.t === 'quick');
  const longMark = inc.find((m) => m.t === 'long');
  if (time || quick) {
    const minutes = Math.max(5, Math.min(240, time?.minutes ?? 30));
    const scope = scopeFor(MAIN_SLOTS);
    if (scope.combos.length) {
      res.understood = true;
      res.constraints.push({
        label: '',
        mode: 'require',
        targets: [{ kind: 'quick', maxMinutes: minutes, label: time ? `${minutes}${NBSP}min max` : 'rapide' }],
        negated: false,
        quantity: { type: 'each' },
        combos: scope.combos,
        persons,
      });
    }
  } else if (longMark) {
    const negBefore = inc.some((m) => m.t === 'mod' && m.mod === 'forbid' && m.pos < longMark.pos);
    const scope = scopeFor(MAIN_SLOTS);
    if (scope.combos.length) {
      res.understood = true;
      res.constraints.push({
        label: '',
        mode: negBefore ? 'require' : 'prefer',
        targets: negBefore ? [{ kind: 'quick', maxMinutes: 30, label: 'rapide' }] : [{ kind: 'long', label: 'plats longs' }],
        negated: false,
        quantity: { type: 'each' },
        combos: scope.combos,
        persons,
      });
    }
  }

  // Cibles (protéines, régimes, plats, ingrédients) : groupées par « ou ».
  const targets = marks.filter((m): m is Extract<Mark, { t: 'target' }> => m.t === 'target');
  if (!targets.length) return res;
  const mods = marks.filter((m): m is Extract<Mark, { t: 'mod' }> => m.t === 'mod');
  const groups: { marks: Extract<Mark, { t: 'target' }>[] }[] = [];
  const restText = sc.rest;
  for (const t of targets) {
    const prev = groups[groups.length - 1];
    if (prev) {
      const last = prev.marks[prev.marks.length - 1];
      const between = restText.slice(last.pos, t.pos);
      if (/\bou\b/.test(between) && !mods.some((m) => m.pos > last.pos && m.pos < t.pos)) {
        prev.marks.push(t);
        continue;
      }
    }
    groups.push({ marks: [t] });
  }

  for (const g of groups) {
    const first = g.marks[0];
    const tgs = g.marks.map((m) => m.target);
    const before = mods.filter((m) => m.pos < first.pos);
    const after = mods.filter((m) => m.pos > first.pos);
    const mod = before.length ? before[before.length - 1].mod : after.length && !groups.some((x) => x !== g && x.marks[0].pos > first.pos && x.marks[0].pos < after[0].pos) ? after[0].mod : null;
    const inclusion = tgs.every((t) => INCLUSION_KINDS.has(t.kind));
    let mode: ConstraintMode;
    let negated = false;
    if (spacing && (mod === 'forbid' || mod === 'avoid' || mod === null)) mode = 'spacing';
    else if (mod === 'forbid') mode = atMost && qty ? 'limit' : 'forbid';
    else if (mod === 'sans') {
      // « un repas sans viande » : on exige un repas qui n'en contient pas.
      if (qty) {
        mode = 'require';
        negated = true;
      } else mode = 'forbid';
    } else if (mod === 'avoid') mode = atMost && qty ? 'limit' : 'avoid';
    else if (atMost && qty) mode = 'limit';
    else if (mod === 'prefer') mode = 'prefer';
    else {
      const scope = scopeFor(MAIN_SLOTS);
      mode = scope.explicit || qty || each || everyday ? 'require' : 'prefer';
    }
    const scope = scopeFor(mode === 'forbid' || mode === 'limit' || mode === 'spacing' ? ALL_SLOTS : MAIN_SLOTS);
    if (!scope.combos.length) continue;
    let quantity: ConstraintQuantity = { type: 'each' };
    if (mode === 'limit') quantity = { type: 'atMost', n: qty?.n ?? 1 };
    else if (mode === 'require') {
      if (qty && !each) quantity = { type: 'atLeast', n: Math.max(1, qty.n) };
      // « poisson le vendredi », « de la viande tous les jours » : un repas par jour cité.
      else if ((everyday || (!each && scope.hasDays)) && !scope.hasSlots && inclusion && !negated) quantity = { type: 'perDay' };
    }
    res.understood = true;
    res.constraints.push({ label: '', mode, targets: tgs, negated, quantity, combos: scope.combos, persons });
  }
  return res;
}

// =============================================================================
// Libellés
// =============================================================================

const DAY_LABEL = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const SLOT_WORD: Record<MealSlot, string> = { breakfast: 'matin', lunch: 'midi', dinner: 'soir' };

function joinEt(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`;
}

/** « de » ou « d’ » devant une voyelle. */
function de(word: string): string {
  return /^[aeiouyhœéèêàâîôû]/i.test(word) ? `d’${word}` : `de ${word}`;
}

function daysPhrase(days: number[]): string {
  const set = [...new Set(days)].sort((a, b) => a - b);
  const key = set.join(',');
  if (key === '1,2,3,4,5,6,7') return '';
  if (key === '1,2,3,4,5') return 'en semaine';
  if (key === '6,7') return 'le week-end';
  return `le ${joinEt(set.map((d) => DAY_LABEL[d - 1]))}`;
}

/** Description des créneaux : « à chaque repas », « le soir », « samedi soir », « le lundi ». */
export function scopePhrase(combos: SlotCombo[], each: boolean): string {
  if (!combos.length) return '';
  const days = [...new Set(combos.map((c) => c.day))];
  const slots = [...new Set(combos.map((c) => c.slot))];
  const full = combos.length === days.length * slots.length;
  const mainOnly = slots.every((s) => s !== 'breakfast');
  const allSlots = slots.length === 3 || (mainOnly && slots.length === 2);
  if (full && days.length >= 4 && days.length < 7 && !['1,2,3,4,5', '6,7'].includes([...days].sort((a, b) => a - b).join(','))) {
    // « à chaque repas sauf le lundi », « tous les soirs sauf le samedi et le dimanche »
    const missing = ALL_DAYS.filter((d) => !days.includes(d));
    const base = scopePhrase(product(ALL_DAYS, slots), true) || 'tous les jours';
    return `${base} sauf le ${joinEt(missing.map((d) => DAY_LABEL[d - 1]))}`;
  }
  if (full) {
    const dp = daysPhrase(days);
    if (allSlots) {
      if (!dp) return each ? 'à chaque repas' : '';
      return dp;
    }
    const s = slots.length === 1 ? slots[0] : null;
    if (!dp) {
      if (s === 'dinner') return each ? 'tous les soirs' : 'le soir';
      if (s === 'lunch') return each ? 'tous les midis' : 'le midi';
      if (s === 'breakfast') return 'au petit-déjeuner';
      return '';
    }
    if (days.length <= 3 && s) {
      // « samedi soir », « lundi et jeudi soir »
      return joinEt(days.sort((a, b) => a - b).map((d) => DAY_LABEL[d - 1])) + ` ${SLOT_WORD[s]}`;
    }
    if (s === 'dinner') return `${dp} soir`.replace('le week-end soir', 'les soirs du week-end').replace('en semaine soir', 'les soirs de semaine');
    if (s === 'lunch') return `${dp} midi`.replace('le week-end midi', 'les midis du week-end').replace('en semaine midi', 'les midis de semaine');
    return dp;
  }
  return joinEt(combos.map((c) => `${DAY_LABEL[c.day - 1]} ${SLOT_WORD[c.slot]}`));
}

function targetsPhrase(tgs: ConstraintTarget[]): string {
  return tgs.map((t) => t.label).join(' ou ');
}

function capFirst(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('fr-FR') + s.slice(1) : s;
}

function personsPhrase(persons: string[], names: Map<string, string>): string {
  if (!persons.length) return '';
  return ` (quand ${joinEt(persons.map((p) => capFirst(names.get(p) ?? p)))} ${persons.length > 1 ? 'sont là' : 'est là'})`;
}

/** Résumé lisible d'une contrainte. */
export function describeConstraint(c: Omit<PlanConstraint, 'label' | 'id' | 'order' | 'text' | 'source'>, names: Map<string, string> = new Map()): string {
  const tp = targetsPhrase(c.targets);
  const t0 = c.targets[0];
  const each = c.quantity.type === 'each' && c.mode === 'require' && t0.kind !== 'quick';
  const scope = scopePhrase(c.combos, each);
  const sp = scope ? ` ${scope}` : '';
  const who = personsPhrase(c.persons, names);
  const kind = t0.kind;
  if (kind === 'out' || kind === 'free') return `${t0.label}${sp}${who}`;
  if (kind === 'quick') {
    const base = t0.label === 'rapide' ? 'rapide' : `${t0.label}`;
    return `${base}${sp}${who}`;
  }
  if (kind === 'long') return `plats longs${sp}${who}`;
  switch (c.mode) {
    case 'forbid': {
      if (kind === 'diet') return `pas de plat ${tp}${sp}${who}`;
      return `pas ${de(tp)}${sp}${who}`;
    }
    case 'avoid':
      return `moins ${de(tp)}${sp}${who}`;
    case 'prefer':
      return kind === 'diet' ? `plus de plats ${tp}s${sp}${who}` : `plus ${de(tp)}${sp}${who}`;
    case 'limit':
      return `${tp} ${(c.quantity as { n: number }).n} fois au plus${sp}${who}`;
    case 'spacing':
      return `pas ${de(tp)} deux jours de suite${who}`;
    default: {
      const subject = c.negated ? `un repas sans ${tp}` : tp;
      if (c.quantity.type === 'atLeast') {
        const n = c.quantity.n;
        if (c.negated) return `${n > 1 ? `${n} repas sans ${tp}` : subject}${sp}${who}`;
        if (kind === 'diet') return `${n > 1 ? `${n} repas` : 'un repas'} ${tp}${sp}${who}`;
        return `${tp} ${n} fois${sp}${who}`.replace(' 1 fois', ' une fois').replace(' 2 fois', ' deux fois').replace(' 3 fois', ' trois fois');
      }
      if (c.quantity.type === 'perDay') {
        const dp = scopePhrase(c.combos, false);
        const nDays = new Set(c.combos.map((x) => x.day)).size;
        if (!dp) return `${subject} tous les jours${who}`;
        return `${subject} ${nDays >= 5 ? `chaque jour ${dp}` : dp}${who}`;
      }
      return `${subject}${sp}${who}`;
    }
  }
}

// =============================================================================
// Découpage et point d'entrée
// =============================================================================

const CONJ = /(\s+(?:et|mais|puis|ensuite|aussi|par contre|en revanche|et aussi|et puis)\s+)/i;

function splitClauses(text: string): string[] {
  return text
    .split(/[.;!?\n\r•]+|,(?!\d)|\s[-–—]\s|\s\+\s/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function recipeVocabulary(recipes: Iterable<{ title: string; tags: readonly string[]; ingredientKeys?: readonly string[] }>): Set<string> {
  const v = new Set<string>();
  for (const r of recipes) {
    for (const w of [...words(r.title), ...r.tags.flatMap(words), ...(r.ingredientKeys ?? []).flatMap(words)]) {
      if (w.length >= 4 && !STOPWORDS.has(w)) v.add(stemWord(w));
    }
  }
  return v;
}

function parseOne(
  text: string,
  source: 'week' | 'permanent',
  startOrder: number,
  opts: { personNames: string[]; vocabulary: Set<string>; names: Map<string, string> },
): { constraints: PlanConstraint[]; understood: string[]; ignored: string[]; economy: boolean; leftovers: ParsedInstructions['leftovers'] } {
  const out = { constraints: [] as PlanConstraint[], understood: [] as string[], ignored: [] as string[], economy: false, leftovers: null as ParsedInstructions['leftovers'] };
  let order = startOrder;
  for (const seg of splitClauses(text)) {
    // Propositions reliées par « et », « mais »… : une partie sans cible prolonge la précédente.
    // Nouvelle proposition seulement si la partie courante ET la suivante ont une cible et que la
    // suivante a son propre cadre (créneau, quantité, négation…) : « viande à chaque repas et rapide
    // le soir » ; mais « pas de porc et poisson », « lundi midi et soir du poisson ».
    const pieces = seg.split(CONJ);
    const parts: string[] = [];
    let current: Mark[] = [];
    for (let i = 0; i < pieces.length; i += 2) {
      const raw = pieces[i];
      const sep = pieces[i - 1] ?? '';
      const sc = scan(normText(raw), opts);
      const standalone = !parts.length || (hasTargetish(current) && hasTargetish(sc.marks) && hasFrame(sc.marks));
      if (!standalone) {
        parts[parts.length - 1] += sep + raw;
        current = scan(normText(parts[parts.length - 1]), opts).marks;
      } else {
        parts.push(raw);
        current = sc.marks;
      }
    }
    for (const part of parts) {
      const norm = normText(part);
      if (!norm) continue;
      const sc = scan(norm, opts);
      const r = interpret(sc);
      if (r.economy) {
        out.economy = true;
        out.understood.push('petit budget (mode économies)');
      }
      if (r.leftovers) {
        out.leftovers = r.leftovers;
        const n = r.leftovers.max;
        out.understood.push(r.leftovers.wanted ? (n ? `${n > 1 ? `${n} repas` : 'un repas'} de restes` : 'des repas de restes') : 'pas de restes');
      }
      for (const c of r.constraints) {
        const label = describeConstraint(c, opts.names);
        const full: PlanConstraint = { ...c, id: `${source === 'week' ? 'w' : 'p'}${order}`, source, order: order++, text: part.trim(), label };
        out.constraints.push(full);
        out.understood.push(label);
      }
      if (!r.understood) out.ignored.push(part.trim());
    }
  }
  return out;
}

/** Lit les consignes ponctuelles et permanentes. Déterministe. */
export function parseInstructions(input: { week?: string | null; permanent?: string | null }, options: ParseOptions = {}): ParsedInstructions {
  const names = new Map<string, string>();
  for (const n of options.personNames ?? []) {
    const first = n.trim().split(/\s+/)[0] ?? '';
    const k = normText(first);
    if (k.length >= 2 && !names.has(k)) names.set(k, first);
  }
  const opts = { personNames: [...names.keys()], vocabulary: new Set(options.vocabulary ?? []), names };
  const perm = input.permanent?.trim() ? parseOne(input.permanent, 'permanent', 1000, opts) : null;
  const week = input.week?.trim() ? parseOne(input.week, 'week', 0, opts) : null;
  const understood: string[] = [];
  for (const u of [...(week?.understood ?? []), ...(perm?.understood ?? [])]) if (!understood.includes(u)) understood.push(u);
  return {
    constraints: [...(week?.constraints ?? []), ...(perm?.constraints ?? [])],
    understood,
    ignored: [...(week?.ignored ?? []), ...(perm?.ignored ?? [])],
    economy: !!(week?.economy || perm?.economy),
    leftovers: week?.leftovers ?? perm?.leftovers ?? null,
  };
}

// =============================================================================
// Correspondance recette ↔ contrainte
// =============================================================================

export interface ConstraintSubject {
  title: string;
  tags: readonly string[];
  course: string;
  dietFlags: readonly string[];
  ingredientKeys?: readonly string[];
  totalMinutes?: number | null;
}

interface SubjectIndex {
  title: string;
  titleWords: Set<string>;
  tagWords: Set<string>;
  tagsText: string;
  ingWords: Set<string>;
  flags: Set<string>;
}

const indexCache = new WeakMap<object, SubjectIndex>();

function indexOf(r: ConstraintSubject): SubjectIndex {
  const hit = indexCache.get(r);
  if (hit) return hit;
  const title = ` ${normText(r.title)} `;
  const tagsText = ` ${r.tags.map(normText).join(' | ')} `;
  const idx: SubjectIndex = {
    title,
    titleWords: new Set(words(r.title).map(stemWord)),
    tagWords: new Set(r.tags.flatMap(words).map(stemWord)),
    tagsText,
    ingWords: new Set((r.ingredientKeys ?? []).flatMap(words).map(stemWord)),
    flags: new Set(r.dietFlags),
  };
  indexCache.set(r, idx);
  return idx;
}

function hasWord(idx: SubjectIndex, w: string, opts: { tags?: boolean; ingredients?: boolean } = {}): boolean {
  if (w.includes(' ')) return idx.title.includes(` ${w} `) || (!!opts.tags && idx.tagsText.includes(` ${w} `));
  const s = stemWord(w);
  return idx.titleWords.has(s) || (!!opts.tags && idx.tagWords.has(s)) || (!!opts.ingredients && idx.ingWords.has(s));
}

function proteinMatch(idx: SubjectIndex, p: ProteinCode): boolean {
  if (p === 'animal') return proteinMatch(idx, 'viande') || proteinMatch(idx, 'poisson') || proteinMatch(idx, 'fruits_de_mer');
  if (PROTEIN_FLAGS[p].some((f) => idx.flags.has(f))) return true;
  return PROTEIN_TITLE[p].some((w) => hasWord(idx, w));
}

function vegetarian(idx: SubjectIndex): boolean {
  return !proteinMatch(idx, 'viande') && !proteinMatch(idx, 'poisson') && !proteinMatch(idx, 'fruits_de_mer');
}

/** La recette correspond-elle à la cible ? */
export function matchesTarget(r: ConstraintSubject, t: ConstraintTarget): boolean {
  const idx = indexOf(r);
  switch (t.kind) {
    case 'protein':
      return t.proteins.some((p) => proteinMatch(idx, p));
    case 'diet':
      if (t.diet === 'vegan') return vegetarian(idx) && !['oeuf', 'laitier', 'miel'].some((f) => idx.flags.has(f));
      return vegetarian(idx);
    case 'veggie':
      return (
        r.course === 'soup' ||
        r.course === 'salad' ||
        ['legume', 'ratatouille', 'crudite', 'poelee', 'vegetarien', 'potager', 'jardiniere', 'vegetal', 'healthy', 'leger'].some((w) => hasWord(idx, w, { tags: true }))
      );
    case 'dish': {
      const d = DISH_BY_KEY.get(t.dish);
      if (!d) return false;
      if (d.courses?.includes(r.course)) return true;
      return d.match.some((w) => hasWord(idx, w, { tags: true }));
    }
    case 'keyword':
      return hasWord(idx, t.word, { tags: true, ingredients: true });
    case 'quick':
      return r.totalMinutes != null && r.totalMinutes <= t.maxMinutes;
    case 'long':
      return r.totalMinutes != null && r.totalMinutes >= 60;
    default:
      return false;
  }
}

/** La recette satisfait-elle la contrainte (cibles OU, négation comprise) ? */
export function constraintMatches(c: Pick<PlanConstraint, 'targets' | 'negated'>, r: ConstraintSubject): boolean {
  const hit = c.targets.some((t) => matchesTarget(r, t));
  return c.negated ? !hit : hit;
}

// =============================================================================
// Règles d'un repas
// =============================================================================

export interface SlotContext {
  date: IsoDate;
  slot: MealSlot;
  /** Prénoms (normalisés ou non) des présents ; absent = inconnu (la contrainte s'applique). */
  presentNames?: readonly string[];
}

export function inScope(c: PlanConstraint, sc: SlotContext): boolean {
  const day = isoWeekday(sc.date);
  if (!c.combos.some((x) => x.day === day && x.slot === sc.slot)) return false;
  if (c.persons.length && sc.presentNames) {
    const present = new Set(sc.presentNames.map((n) => normText(n.split(/\s+/)[0] ?? '')));
    if (!c.persons.some((p) => present.has(p))) return false;
  }
  return true;
}

/** Contraintes qui valent pour ce repas (toutes sortes). */
export function applicableConstraints(cons: readonly PlanConstraint[], sc: SlotContext): PlanConstraint[] {
  return cons.filter((c) => inScope(c, sc));
}

function proteinImplies(a: ProteinCode, b: ProteinCode): boolean {
  if (a === b) return true;
  if (b === 'animal') return a !== 'oeuf';
  if (b === 'viande') return ['porc', 'boeuf', 'volaille', 'agneau'].includes(a);
  return false;
}

/** Toute recette qui correspond à `a` correspond à `b` (statiquement). */
function targetImplies(a: ConstraintTarget, b: ConstraintTarget): boolean {
  if (a.kind === 'protein' && b.kind === 'protein') return a.proteins.every((p) => b.proteins.some((q) => proteinImplies(p, q)));
  if (a.kind === 'diet' && b.kind === 'diet') return a.diet === b.diet || (a.diet === 'vegan' && b.diet === 'vegetarien');
  if (a.kind === 'dish' && b.kind === 'dish') return a.dish === b.dish;
  if (a.kind === 'keyword' && b.kind === 'keyword') return a.word === b.word;
  return false;
}

/** Aucune recette ne peut correspondre à la fois à `a` et à `b`. */
function targetsExclusive(a: ConstraintTarget, b: ConstraintTarget): boolean {
  const meatish = (t: ConstraintTarget) => t.kind === 'protein' && t.proteins.every((p) => p !== 'oeuf');
  if (a.kind === 'diet' && meatish(b)) return true;
  if (b.kind === 'diet' && meatish(a)) return true;
  if (a.kind === 'diet' && a.diet === 'vegan' && b.kind === 'protein' && b.proteins.includes('oeuf')) return true;
  if (b.kind === 'diet' && b.diet === 'vegan' && a.kind === 'protein' && a.proteins.includes('oeuf')) return true;
  const special = (t: ConstraintTarget) => t.kind === 'out' || t.kind === 'free' || t.kind === 'leftovers';
  if (special(a) !== special(b)) return true;
  if (special(a) && special(b)) return a.kind !== b.kind;
  return false;
}

/** Conflit logique entre deux contraintes sur un même repas. */
export function constraintsConflict(a: PlanConstraint, b: PlanConstraint): boolean {
  const req = (c: PlanConstraint) => c.mode === 'require' && !isTimeConstraint(c);
  if (req(a) && req(b)) {
    if (a.negated || b.negated) {
      const [n, p] = a.negated ? [a, b] : [b, a];
      if (n.negated && p.negated) return false;
      return p.targets.every((pt) => n.targets.some((nt) => targetImplies(pt, nt)));
    }
    return a.targets.every((x) => b.targets.every((y) => targetsExclusive(x, y)));
  }
  const pair = req(a) && b.mode === 'forbid' ? [a, b] : req(b) && a.mode === 'forbid' ? [b, a] : null;
  if (pair) {
    const [r, f] = pair;
    if (r.negated) return false;
    if (r.targets.some((t) => t.kind === 'out' || t.kind === 'free')) return false;
    return r.targets.every((rt) => f.targets.some((ft) => targetImplies(rt, ft)));
  }
  return false;
}

export function isTimeConstraint(c: PlanConstraint): boolean {
  return c.targets.every((t) => t.kind === 'quick');
}

/** Ordre de priorité : semaine avant permanentes, puis la plus précise, puis l'ordre du texte. */
export function comparePrecedence(a: PlanConstraint, b: PlanConstraint): number {
  if (a.source !== b.source) return a.source === 'week' ? -1 : 1;
  const sa = a.combos.length + (a.persons.length ? 0 : 0.5);
  const sb = b.combos.length + (b.persons.length ? 0 : 0.5);
  if (sa !== sb) return sa - sb;
  return a.order - b.order;
}

export interface SlotRules {
  /** Interdictions (jamais relâchées). */
  forbid: PlanConstraint[];
  /** Exigences, par priorité décroissante (relâchées de la fin vers le début en dernier recours). */
  require: PlanConstraint[];
  /** Repas imposé : à l'extérieur ou libre. */
  kind: { kind: 'out' | 'free'; by: PlanConstraint } | null;
  /** Temps maximal (minutes) demandé, null sinon. */
  maxMinutes: number | null;
  timeBy: PlanConstraint | null;
  prefer: PlanConstraint[];
  avoid: PlanConstraint[];
  spacing: PlanConstraint[];
  /** Contraintes écartées pour ce repas car contredites par une consigne prioritaire. */
  dropped: { c: PlanConstraint; by: PlanConstraint }[];
}

/**
 * Règles d'un repas à partir des contraintes applicables : `each` (chaque repas du créneau) et
 * `designated` (exigences de quantité retenues pour ce repas par le planificateur). Les limites
 * (au plus N) et les quantités non désignées sont ignorées ici.
 */
export function resolveSlotRules(applicable: readonly PlanConstraint[], designated: readonly PlanConstraint[] = []): SlotRules {
  const rules: SlotRules = { forbid: [], require: [], kind: null, maxMinutes: null, timeBy: null, prefer: [], avoid: [], spacing: [], dropped: [] };
  const hard = [...applicable.filter((c) => (c.mode === 'require' && c.quantity.type === 'each') || c.mode === 'forbid'), ...designated].sort(comparePrecedence);
  const kept: PlanConstraint[] = [];
  for (const c of hard) {
    if (kept.includes(c)) continue;
    const by = kept.find((k) => constraintsConflict(k, c));
    if (by) {
      rules.dropped.push({ c, by });
      continue;
    }
    kept.push(c);
  }
  for (const c of kept) {
    if (c.mode === 'forbid') rules.forbid.push(c);
    else if (isTimeConstraint(c)) {
      const m = Math.min(...c.targets.map((t) => (t.kind === 'quick' ? t.maxMinutes : Infinity)));
      if (rules.maxMinutes == null || m < rules.maxMinutes) {
        rules.maxMinutes = m;
        rules.timeBy = c;
      }
    } else if (c.targets.some((t) => t.kind === 'out' || t.kind === 'free')) {
      if (!rules.kind) rules.kind = { kind: c.targets[0].kind as 'out' | 'free', by: c };
    } else if (c.targets.some((t) => t.kind === 'leftovers')) {
      // restes : gérés à part
    } else rules.require.push(c);
  }
  for (const c of applicable) {
    if (c.mode === 'prefer') rules.prefer.push(c);
    else if (c.mode === 'avoid') rules.avoid.push(c);
    else if (c.mode === 'spacing') rules.spacing.push(c);
  }
  return rules;
}

/** La recette respecte-t-elle les interdictions et exigences du repas (hors temps) ? */
export function satisfiesRules(r: ConstraintSubject, rules: Pick<SlotRules, 'forbid' | 'require'>, requireCount = rules.require.length): boolean {
  if (rules.forbid.some((c) => constraintMatches(c, r))) return false;
  return rules.require.slice(0, requireCount).every((c) => constraintMatches(c, r));
}

/** Créneaux d'une semaine concernés par une contrainte (ordre chronologique). */
export function comboDates(c: PlanConstraint, weekStart: IsoDate, addDaysFn: (d: IsoDate, n: number) => IsoDate): { date: IsoDate; slot: MealSlot }[] {
  return c.combos.map((x) => ({ date: addDaysFn(weekStart, x.day - 1), slot: x.slot }));
}

/** Expression nominale pour les explications : « avec viande », « végétariennes », « « soupe » ». */
export function recipesPhrase(c: PlanConstraint, n: number): string {
  const tp = targetsPhrase(c.targets);
  const t0 = c.targets[0];
  const rec = n > 1 ? 'recettes' : 'recette';
  if (c.negated) return `${rec} sans ${tp}`;
  if (t0.kind === 'diet') return `${rec} ${tp}${n > 1 ? 's' : ''}`;
  if (t0.kind === 'dish') return `${rec} «${NBSP}${tp}${NBSP}»`;
  if (t0.kind === 'veggie') return `${rec} de légumes`;
  return `${rec} avec ${tp}`;
}

/** Courte règle d'un repas pour le prompt Gemini (« avec viande ; sans porc ; 30 min maximum »). */
export function rulesText(rules: SlotRules): string {
  const bits: string[] = [];
  if (rules.kind) bits.push(rules.kind.kind === 'out' ? 'repas à l’extérieur (kind "out")' : 'repas libre (kind "free")');
  for (const c of rules.require) bits.push(c.negated ? `sans ${targetsPhrase(c.targets)}` : `${targetsPhrase(c.targets)} obligatoire`);
  for (const c of rules.forbid) bits.push(`interdit${NBSP}: ${targetsPhrase(c.targets)}`);
  if (rules.maxMinutes != null) bits.push(`${rules.maxMinutes}${NBSP}min maximum`);
  for (const c of rules.prefer) bits.push(`de préférence${NBSP}: ${targetsPhrase(c.targets)}`);
  for (const c of rules.avoid) bits.push(`à éviter${NBSP}: ${targetsPhrase(c.targets)}`);
  return bits.join(' ; ');
}

/**
 * Phrases « Consignes comprises : … » et « Consigne non comprise : … » des notes de génération.
 * Avec l'assistant IA (`ai`), les morceaux non lus lui ont été transmis tels quels.
 */
export function instructionsSummary(p: Pick<ParsedInstructions, 'understood' | 'ignored'>, opts: { ai?: boolean } = {}): string[] {
  const out: string[] = [];
  if (p.understood.length) out.push(`Consignes comprises${NBSP}: ${p.understood.join(' ; ')}.`);
  if (p.ignored.length && opts.ai) {
    out.push(`Transmis tel quel à l’assistant (sans vérification automatique)${NBSP}: ${p.ignored.map((x) => `«${NBSP}${x}${NBSP}»`).join(', ')}.`);
  } else if (p.ignored.length) {
    out.push(
      `Consigne${p.ignored.length > 1 ? 's' : ''} non comprise${p.ignored.length > 1 ? 's' : ''}${NBSP}: ${p.ignored.map((x) => `«${NBSP}${x}${NBSP}»`).join(', ')} (essayez par exemple «${NBSP}poisson le vendredi${NBSP}» ou «${NBSP}rapide le soir${NBSP}»).`,
    );
  }
  return out;
}

export { DAY_LABEL as CONSTRAINT_DAY_LABELS };
