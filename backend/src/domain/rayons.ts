import type { RayonCode } from '@shared/api-types';
import { RAYON_BY_CODE } from './reference';

/**
 * Rayon d'un produit Leclerc à partir de son codelec (9 chiffres hiérarchiques)
 * et de son libellé. Fonction pure.
 *
 * La table a été construite en analysant les exports drive et magasin de Belfort
 * (libellés regroupés par préfixes de 2, 3, 4 et 5 chiffres). Points notables :
 *  - les 2 premiers chiffres seuls sont trompeurs : 41 regroupe surgelés (410),
 *    bières (411), eaux (412), glaces (413) et vins (419) ; 43 les spiritueux (430),
 *    cidres (431), fromages (432) et œufs (439) ; 44 les boissons énergisantes,
 *    fruits secs, ultra-frais, fruits, légumes et fleurs ; etc.
 *  - 50 à 89 : non alimentaire (hygiène, entretien, bazar, multimédia, textile…),
 *    sauf 640/650 (viennoiseries) ; 28 et 491 : animaux.
 *  - quelques sous-familles sont hétérogènes (« mixed ») : le libellé tranche
 *    alors par mots-clés, avec repli sur le rayon de la famille.
 *
 * Le codelec est complété à gauche par des zéros (certains exports perdent les
 * zéros de tête : « 5105010 » = « 005105010 »).
 */
export interface RayonResult {
  rayon: RayonCode;
  isFood: boolean;
}

interface Entry {
  rayon: RayonCode;
  /** Surcharge du caractère alimentaire (défaut : celui du rayon). */
  isFood?: boolean;
  /** Famille hétérogène : les mots-clés du libellé priment. */
  mixed?: boolean;
}

const E = (rayon: RayonCode, opts: Omit<Entry, 'rayon'> = {}): Entry => ({ rayon, ...opts });
const NF = { isFood: false } as const;
const MIX = { mixed: true } as const;

/** Préfixes de codelec (le plus long l'emporte). */
const PREFIXES: Record<string, Entry> = {
  // --- 00 : librairie, divers -------------------------------------------------
  '00': E('papeterie_multimedia', { ...NF, mixed: true }),
  // --- 01 : pains industriels, biscottes ---------------------------------------
  '01': E('boulangerie'),
  '010': E('petit_dejeuner'),
  '011': E('boulangerie'),
  '012': E('boissons'),
  // --- 02 : biscuits, viennoiseries et pâtisseries industrielles ----------------
  '02': E('epicerie_sucree'),
  '021': E('boulangerie'),
  // --- 03-05 : café, petit-déjeuner, thés ---------------------------------------
  '03': E('petit_dejeuner'),
  '04': E('petit_dejeuner'),
  '040': E('cremerie'), // boissons végétales
  '05': E('petit_dejeuner'),
  // --- 06-09 : chocolat, confiserie, aides pâtisserie, lait concentré ----------
  '06': E('epicerie_sucree'),
  '07': E('epicerie_sucree'),
  '08': E('epicerie_sucree'),
  '09': E('epicerie_sucree'),
  // --- 10-19 : épicerie salée, condiments ---------------------------------------
  '10': E('epicerie_salee'),
  '100': E('epicerie_sucree'), // farines
  '101': E('condiments_sauces'), // sauces déshydratées, bouillons, chapelure
  '11': E('epicerie_salee'),
  '12': E('epicerie_salee'),
  '13': E('epicerie_salee'),
  '14': E('condiments_sauces'),
  '145': E('aperitif'), // olives
  '15': E('condiments_sauces'),
  '16': E('condiments_sauces'),
  '17': E('condiments_sauces'),
  '18': E('condiments_sauces'),
  '19': E('epicerie_sucree'),
  // --- 20-24 : conserves, plats cuisinés, apéritif ------------------------------
  '20': E('conserves'),
  '202': E('epicerie_sucree'), // compotes
  '21': E('conserves'),
  '22': E('conserves'),
  '23': E('conserves'),
  '24': E('conserves'),
  '242': E('aperitif'),
  // --- 25 : alimentation infantile ---------------------------------------------
  '25': E('bebe', { isFood: true }),
  // --- 26 : diététique, traiteur asiatique, cuisine du monde -------------------
  '26': E('epicerie_salee', MIX),
  '260': E('epicerie_sucree', MIX),
  '2602': E('epicerie_salee', MIX),
  '2606': E('epicerie_salee', MIX),
  '261': E('charcuterie_traiteur', MIX),
  '263': E('monde'),
  '2641': E('condiments_sauces', MIX),
  '2642': E('epicerie_sucree', MIX),
  '264': E('epicerie_salee', MIX),
  // --- 28 : animaux (alimentation) ---------------------------------------------
  '28': E('animaux', NF),
  // --- 29 : boucherie libre-service --------------------------------------------
  '29': E('boucherie'),
  '2965': E('condiments_sauces'), // sauces pour viandes
  '2963': E('charcuterie_traiteur'),
  '2966': E('boucherie', MIX),
  // --- 38 : boulangerie, pâtisserie fraîche ------------------------------------
  '38': E('boulangerie'),
  '3843': E('boulangerie', MIX),
  // --- 40 : sirops, sodas, jus --------------------------------------------------
  '40': E('boissons'),
  '406': E('autre', { isFood: true, mixed: true }),
  // --- 41 : surgelés, bières, eaux, glaces, vins ---------------------------------
  '41': E('surgeles'),
  '411': E('alcools'),
  '412': E('boissons'),
  '413': E('surgeles'),
  '419': E('alcools'),
  // --- 42 : effervescents, desserts fruitiers -----------------------------------
  '42': E('alcools'),
  '421': E('epicerie_sucree'),
  // --- 43 : spiritueux, cidres, fromages libre-service, œufs --------------------
  '43': E('alcools'),
  '432': E('fromage'),
  '439': E('cremerie'),
  // --- 44 : énergisants, fruits secs, ultra-frais, fruits & légumes, fleurs -----
  '44': E('fruits_legumes'),
  '440': E('boissons'),
  '441': E('fruits_legumes'), // fruits secs
  '442': E('cremerie'),
  '444': E('aperitif'),
  '4441': E('aperitif'),
  '447': E('maison_bazar', NF),
  '448': E('maison_bazar', NF),
  '449': E('maison_bazar', NF),
  // --- 45 : beurre, crème, fromages à la coupe, charcuterie libre-service -------
  '45': E('cremerie'),
  '451': E('fromage'),
  '4519': E('fromage', MIX),
  '459': E('charcuterie_traiteur'),
  // --- 46 : charcuterie coupe, jus frais, lait, traiteur, volaille ---------------
  '46': E('charcuterie_traiteur'),
  '461': E('boissons'),
  '462': E('cremerie'),
  '4676': E('boissons'),
  '468': E('fromage'),
  '4689': E('fromage', MIX),
  '469': E('boucherie'),
  // --- 47-49 : marée, boucherie et poissonnerie traditionnelles, pâtisserie ------
  '47': E('poissonnerie'),
  '48': E('boucherie'),
  '4806': E('boucherie', MIX),
  '481': E('poissonnerie'),
  '49': E('boulangerie'),
  '491': E('animaux', NF),
  '498': E('poissonnerie'),
  '4982': E('poissonnerie', MIX),
  '499': E('poissonnerie'),
  // --- 50-53 : hygiène, droguerie, entretien ------------------------------------
  '50': E('hygiene_beaute', NF),
  '502': E('entretien', NF), // essuie-tout
  '503': E('bebe', NF), // couches, cotons bébé
  '508': E('entretien', NF), // sacs poubelle, aluminium
  '509': E('entretien', NF), // gants, éponges
  '51': E('hygiene_beaute', NF),
  '52': E('entretien', NF),
  '520': E('hygiene_beaute', NF), // solaires
  '53': E('entretien', NF),
  '530': E('hygiene_beaute', NF), // capillaires
  '534': E('maison_bazar', NF), // allumettes, allume-feu
  // --- 54-63 : animaux (accessoires), bébé, électroménager, maison, jardin ------
  '54': E('animaux', NF),
  '55': E('maison_bazar', NF),
  '550': E('bebe', NF),
  '56': E('maison_bazar', NF),
  '57': E('maison_bazar', NF),
  '58': E('maison_bazar', NF),
  '59': E('maison_bazar', NF),
  '593': E('animaux', NF),
  '60': E('maison_bazar', NF),
  '608': E('autre', NF), // location de véhicules
  '61': E('maison_bazar', NF),
  '63': E('maison_bazar', NF),
  // --- 64-66 : viennoiseries, parapharmacie, cosmétique -------------------------
  '64': E('parapharmacie', NF),
  '640': E('boulangerie', { isFood: true }),
  '65': E('boulangerie', { isFood: true }),
  '66': E('hygiene_beaute', NF),
  // --- 67-68 : droguerie, rangement, papeterie ----------------------------------
  '67': E('maison_bazar', NF),
  '675': E('entretien', NF),
  '68': E('papeterie_multimedia', NF),
  '689': E('animaux', NF),
  // --- 69-72 : livres, disques, jeux vidéo, informatique, téléphonie, TV --------
  '69': E('papeterie_multimedia', NF),
  '70': E('papeterie_multimedia', NF),
  '71': E('papeterie_multimedia', NF),
  '72': E('papeterie_multimedia', NF),
  '724': E('maison_bazar', NF),
  // --- 73-76 : jouets, meubles, déco, sport, auto ------------------------------
  '73': E('maison_bazar', NF),
  '730': E('animaux', NF),
  '731': E('papeterie_multimedia', NF), // jouets
  '735': E('papeterie_multimedia', NF),
  '75': E('maison_bazar', NF),
  '750': E('animaux', NF),
  '751': E('animaux', NF),
  '758': E('animaux', NF),
  '76': E('maison_bazar', NF),
  // --- 77-79 : textile, bijoux, divers bazar ------------------------------------
  '77': E('textile', NF),
  '78': E('textile', NF),
  '79': E('maison_bazar', NF),
  '799': E('autre', NF),
  // --- 80-82 : puériculture, parapharmacie, culture, sport ----------------------
  '80': E('parapharmacie', NF),
  '802': E('bebe', NF),
  '807': E('papeterie_multimedia', NF),
  '81': E('hygiene_beaute', NF),
  '82': E('maison_bazar', NF),
  // --- 85-89 : textile -----------------------------------------------------------
  '85': E('textile', NF),
  '86': E('textile', NF),
  '865': E('textile', NF),
  '87': E('textile', NF),
  '88': E('textile', NF),
  '89': E('textile', NF),
  '891': E('bebe', NF),
  // --- 99 : compléments alimentaires -----------------------------------------------
  '99': E('parapharmacie', NF),
};

// -----------------------------------------------------------------------------
// Mots-clés (libellé normalisé : majuscules, sans accents)
// -----------------------------------------------------------------------------
type Rule = [RegExp, RayonCode, boolean?];

/** Non alimentaire (prioritaire quand le codelec est absent ou hétérogène). */
const NON_FOOD_RULES: Rule[] = [
  [/\b(CHATS?|CHIENS?|CHIOTS?|CHATONS?|LITIERE|PATEE|FRISKIES|WHISKAS|PURINA|PEDIGREE|SHEBA|RONGEURS?|HAMSTER|PERRUCHES?|AQUARIUM|ANTIPARASITAIRE)\b/, 'animaux', false],
  [/\b(COUCHES?|PAMPERS|BIBERONS?|TETINES?|LINGETTES? BEBE|LING\.? ?BB)\b/, 'bebe', false],
  [/\b(SHAMPOO?ING|SHP|GEL DOUCHE|DOUCHE|DENTIFRICE|BROSSE A DENTS|DEO|DEODORANT|SAVON|RASOIRS?|MAQUILLAGE|MASCARA|VERNIS|PAPIER TOILETTE|PAP\.? ?TOIL\w*|P\.? ?HYGIENIQUE|MOUCHOIRS?|COTON|TAMPONS?|SERVIETTES? HYGIENIQUES?|PROTEGE[- ]SLIPS?)\b/, 'hygiene_beaute', false],
  [/\b(LESSIVE|ADOUCISSANT|LAVE[- ]VAISSELLE|LIQUIDE VAISSELLE|VAISSELLE|NETTOYANT|JAVEL|DETACHANT|DETARTRANT|EPONGES?|SACS? POUBELLES?|POUBELLE|ESSUIE[- ]?TOUT|ESSUIE TT|DESODORISANT|INSECTICIDE|DEBOUCHEUR|SERPILLIERE|SERPILL)\b/, 'entretien', false],
  [/\b(PILES?|AMPOULES?|LED|BOUGIES?|ASSIETTES?|GOBELETS?|VERRES?|COUVERTS?|POELES?|CASSEROLES?|BARBECUE|CHARBON|ALLUME[- ]FEU|BRIQUET)\b/, 'maison_bazar', false],
  [/\b(STYLOS?|CAHIERS?|ENVELOPPES?|ENVELOP|PAPIER CADEAU|LIVRES?|DVD|CD|BLU[- ]RAY|JEUX? VIDEO|PS5|PS4|XBOX|SWITCH|NINTENDO)\b/, 'papeterie_multimedia', false],
  [/\b(CHAUSSETTES?|COLLANTS?|T-SHIRT|TEE-SHIRT|PULL|PANTALON|PYJAMA|SLIP|CULOTTE|BOXER|SOUTIEN-GORGE)\b/, 'textile', false],
];

/** Alimentaire : du plus spécifique au plus général. */
const FOOD_RULES: Rule[] = [
  [/\b(LAIT DE COCO|CREME DE COCO|LAIT DE SOJA|SAUCE SOJA)\b/, 'monde'],
  [/\b(BLEDINA|BLEDINE|BLEDICHEF|GUIGOZ|GALLIA|NATURNES|BABYBIO|1ER AGE|2EME AGE|CROISSANCE|DES \d+ MOIS|\d+M\b)/, 'bebe', true],
  [/\b(SURG|SURGELES?|SURGELEES?|GLACEE?S?|SORBETS?|ESQUIMAUX?|BATONNETS GLACES)\b/, 'surgeles'],
  [/\b(VINS?|CHAMPAGNE|CREMANT|PROSECCO|BIERES?|WHISKY|VODKA|RHUM|GIN|LIQUEUR|PASTIS|CIDRES?|APERITIF ANISE|COGNAC|ARMAGNAC|CALVADOS|PORTO|SPRITZ)\b/, 'alcools'],
  [/\b(SAUMON FUME|TRUITE FUMEE|SAUMON|CABILLAUD|COLIN|LIEU|MERLU|CREVETTES?|GAMBAS|MOULES?|HUITRES?|POISSONS?|TRUITE|DORADE|BAR|SOLE|MAQUEREAUX?|ST JACQUES|SAINT JACQUES|NOIX DE ST|CALAMARS?|ENCORNETS?|POULPE|SEICHE|SURIMI|HARENGS?|ANCHOIS|ROUGET|THON FRAIS|TARAMA)\b/, 'poissonnerie'],
  [/\b(JAMBON|SAUCISSON|CHORIZO|LARDONS?|PATE DE|PATE EN CROUTE|TERRINE|RILLETTES?|FOIE GRAS|BACON|COPPA|SALAMI|MORTADELLE|BOUDIN|ANDOUILLE|QUICHE|PIZZAS?|TARTE|FLAMMEKUECHE|TABOULE|WRAPS?|SANDWICH|SUSHIS?|MAKIS?|NEMS?|SAMOSSAS?|CROQUE|HOUMOUS|TRAITEUR)\b/, 'charcuterie_traiteur'],
  [/\b(BOEUF|VEAU|PORC|AGNEAU|POULET|DINDE|CANARD|STEAKS?|ESCALOPES?|ROTI|SAUTE|BAVETTE|ENTRECOTE|MERGUEZ|SAUCISSES?|CHIPOLATAS?|LAPIN|PINTADE|CHAPON|GIGOT|HACHE|MAGRET|CUISSES?|BROCHETTES?|PAUPIETTES?|BLANQUETTE|VIANDE|VOLAILLE|CAILLE|SANGLIER|CERF|CHEVREUIL)\b/, 'boucherie'],
  [/\b(FROMAGES?|CAMEMBERT|BRIE|COMTE|EMMENTAL|RACLETTE|MOZZARELLA|BURRATA|CHEVRE|ROQUEFORT|GORGONZOLA|PARMESAN|PARMIGIANO|REBLOCHON|TOMME|MORBIER|MUNSTER|CANCOILLOTTE|FETA|GOUDA|MIMOLETTE|CHEDDAR|BLEU D|SAINT NECTAIRE|ST NECTAIRE|MONT D'OR|FONDUE|RICOTTA|MASCARPONE)\b/, 'fromage'],
  [/\b(LAIT|YAOURTS?|YAOURT|BEURRE|CREME FRAICHE|CREME|FROMAGE BLANC|SKYR|OEUFS?|FAISSELLE|KEFIR|PETITS? SUISSES?|DESSERT LACTE|FLAN|MARGARINE)\b/, 'cremerie'],
  [/\b(JUS|SODAS?|SIROPS?|EAU|EAUX|NECTARS?|LIMONADE|COLA|ICE TEA|THE GLACE|SMOOTHIES?|KOMBUCHA|BOISSONS?)\b/, 'boissons'],
  [/\b(PAINS?|BAGUETTES?|BRIOCHES?|CROISSANTS?|VIENNOISERIES?|PAINS? AU CHOCOLAT|PAIN DE MIE|FOCACCIA|CHOUQUETTES?|BEIGNETS?|DONUTS?|MACARONS?|ECLAIRS?|BUCHES?|ENTREMETS?|PATISSERIES?|GATEAU D'ANNIVERSAIRE)\b/, 'boulangerie'],
  [/\b(POMMES? DE TERRE|PDT|CAROTTES?|OIGNONS?|ECHALOTES?|AIL|TOMATES?|COURGETTES?|AUBERGINES?|POIVRONS?|SALADES?|LAITUE|MACHE|ROQUETTE|ENDIVES?|POIREAUX?|BROCOLIS?|CHOUX?|EPINARDS?|CHAMPIGNONS?|CONCOMBRES?|RADIS|NAVETS?|CELERI|FENOUIL|COURGES?|POTIRON|BUTTERNUT|PATATES? DOUCES?|AVOCATS?|POMMES?|POIRES?|BANANES?|ORANGES?|CITRONS?|CLEMENTINES?|MANDARINES?|KIWIS?|RAISINS?|FRAISES?|FRAMBOISES?|MYRTILLES?|ANANAS|MANGUES?|PECHES?|ABRICOTS?|PRUNES?|CERISES?|MELONS?|PASTEQUES?|PERSIL|CIBOULETTE|BASILIC|CORIANDRE|MENTHE|FRUITS SECS|PRUNEAUX|DATTES|FIGUES SECHES)\b/, 'fruits_legumes'],
  [/\b(CHIPS|CRACKERS?|CACAHUETES?|BRETZELS?|OLIVES?|APERITIFS?|APERO|TAPENADE|PISTACHES?|NOIX DE CAJOU|CAJOUS?|TOASTS? APERITIFS?|BISCUITS APERITIFS)\b/, 'aperitif'],
  [/\b(CAFES?|CAPSULES?|DOSETTES?|THES?|INFUSIONS?|TISANES?|CEREALES|MUESLI|GRANOLA|CONFITURES?|MIEL|PATE A TARTINER|NUTELLA|CHOCOLAT EN POUDRE|CACAO EN POUDRE|BISCOTTES?)\b/, 'petit_dejeuner'],
  [/\b(CHOCOLATS?|BISCUITS?|BONBONS?|CONFISERIES?|GATEAUX?|SUCRES?|FARINES?|COMPOTES?|MADELEINES?|COOKIES?|GAUFRES?|GAUFRETTES?|BARRES?|SABLES?|PALETS?|CREPES?|PANCAKES?|PREPARATION POUR|LEVURE|POUDRE A LEVER|NOUGAT|PRALINES?|DRAGEES?|GUIMAUVE|CARAMELS?|SPECULOOS|BOUCHEES?)\b/, 'epicerie_sucree'],
  [/\b(PATES|SPAGHETTIS?|PENNE|TAGLIATELLES?|FUSILLI|COQUILLETTES?|LASAGNES?|RAVIOLIS?|GNOCCHIS?|RIZ|SEMOULE|COUSCOUS|LENTILLES|POIS CHICHES|HARICOTS SECS|QUINOA|BOULGOUR|PUREE|SOUPES?|VELOUTES?|NOUILLES|CROUTONS)\b/, 'epicerie_salee'],
  [/\b(SAUCES?|MOUTARDE|KETCHUP|MAYONNAISE|VINAIGRES?|HUILES?|SEL|POIVRES?|EPICES?|HERBES|BOUILLONS?|VINAIGRETTES?|PESTO|CORNICHONS?|CAPRES|CONDIMENTS?|ASSAISONNEMENT|AROMATES|JUS DE CITRON)\b/, 'condiments_sauces'],
  [/\b(TORTILLAS?|WOK|CURRY|TIKKA|MASALA|TACOS|FAJITAS|NACHOS|SOJA|LAIT DE COCO|CREME DE COCO|HARISSA|RAS EL HANOUT|TAHINI|KIMCHI|RAMEN|YAKISOBA|MISO)\b/, 'monde'],
  [/\b(CONSERVES?|BOITES?|BOCAL|BTE|4\/4|1\/2|APPERTISE)\b/, 'conserves'],
];

function normalize(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[’`]/g, "'")
    .replace(/[^A-Z0-9'/%.\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function apply(rules: Rule[], text: string): RayonResult | null {
  for (const [re, rayon, isFood] of rules) {
    if (re.test(text)) return { rayon, isFood: isFood ?? RAYON_BY_CODE.get(rayon)?.isFood ?? false };
  }
  return null;
}

/** Rayon déduit du seul libellé (mots-clés), ou null. */
export function rayonFromLabel(label: string, opts: { foodOnly?: boolean; nonFoodOnly?: boolean } = {}): RayonResult | null {
  const text = normalize(label);
  if (!text) return null;
  if (!opts.foodOnly) {
    const nf = apply(NON_FOOD_RULES, text);
    if (nf) return nf;
  }
  if (!opts.nonFoodOnly) return apply(FOOD_RULES, text);
  return null;
}

/** Codelec normalisé sur 9 chiffres (null si absent ou invalide). */
export function normalizeCodelec(codelec: string | null | undefined): string | null {
  const c = (codelec ?? '').trim();
  if (!/^\d{1,9}$/.test(c)) return null;
  return c.padStart(9, '0');
}

function lookup(code: string): Entry | null {
  for (let len = 5; len >= 2; len--) {
    const e = PREFIXES[code.slice(0, len)];
    if (e) return e;
  }
  return null;
}

/**
 * Rayon et caractère alimentaire d'un produit.
 *   rayonFor('432101010', 'CAMEMBERT …') -> { rayon: 'fromage', isFood: true }
 */
export function rayonFor(codelec: string | null | undefined, libelle: string | null | undefined): RayonResult {
  const label = libelle ?? '';
  const code = normalizeCodelec(codelec);
  // Codelec trop court pour être hiérarchique (« 547 », « 12345 ») : on se fie au libellé.
  const entry = code && (codelec ?? '').trim().length >= 7 ? lookup(code) : null;

  if (entry) {
    const isFood = entry.isFood ?? RAYON_BY_CODE.get(entry.rayon)?.isFood ?? false;
    if (entry.mixed) {
      const byLabel = isFood ? rayonFromLabel(label) : rayonFromLabel(label, { nonFoodOnly: true });
      if (byLabel) return byLabel;
    }
    return { rayon: entry.rayon, isFood };
  }

  const byLabel = rayonFromLabel(label);
  if (byLabel) return byLabel;
  return { rayon: 'autre', isFood: false };
}

/** Famille (2 premiers chiffres du codelec normalisé), stockée dans products.family_code. */
export function familyCode(codelec: string | null | undefined): string | null {
  const code = normalizeCodelec(codelec);
  return code ? code.slice(0, 2) : null;
}
