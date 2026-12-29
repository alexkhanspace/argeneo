import type {
  BioPreference,
  ProductQuality,
  ProductSummary,
  QualityLabel,
  QualityPreferences,
  QualityPriority,
  QualityTier,
  RayonCode,
  Uuid,
} from '@shared/api-types';
import type { Queryable } from '../../db/pool';

/**
 * Gamme et labels de qualité des produits Leclerc, et préférences du foyer — fonctions PURES
 * (sauf loadQualityPrefs), testées dans quality.test.ts.
 *
 *   classifyQuality({ ean, label, labelLong, rayon, isFood })  gamme + labels d'un produit
 *   resolveQualityPrefs(settings)                               préférences complètes (défauts)
 *   qualityBonus(product, prefs)                                surcoût accepté pour ce produit
 *   qualitySignature(prefs)                                     comparaison de deux réglages
 *
 * Conventions relevées dans l'export Leclerc de Belfort (≈ 183 000 offres disponibles) :
 *   - EAN 345097… et « ECO+ » / « ECO + » / « EC+ » / « E+ » : premier prix (Eco+) ;
 *   - EAN 35647… : marques E.Leclerc (Marque Repère et ses gammes) ; 3564707… = Bio Village,
 *     3564709… = Nos Régions ont du Talent ; « MR », « M.R. », « MARQUE REPERE », « DELISSE »,
 *     « NJ » / « N.JARDIN » (Notre Jardin), « TURINI », « JAFADEN », « TOKAPI »… dans le libellé ;
 *   - « NRT » / « NOS REGIONS ONT DU TALENT » : terroir haut de gamme ;
 *   - labels : « BIO », « LABEL ROUGE » / « LR » / « L.RGE », « AOP » / « AOC » / « IGP » / « IGPSO »,
 *     « FERMIER(E) » (volailles, œufs, viandes, fromages), « PLEIN AIR » / « P.AIR », « MSC » / « ASC ».
 *   - sinon : marque nationale ou produit standard sans marque (fruits et légumes en vrac…).
 */

// =============================================================================
// Classement d'un produit
// =============================================================================

export interface QualityInput {
  ean?: string | null;
  label: string;
  labelLong?: string | null;
  rayon?: RayonCode | null;
  isFood?: boolean | null;
}

/** Majuscules sans accents ni ligatures, espaces simples (les libellés Leclerc sont en majuscules). */
function upper(s: string): string {
  return s
    .replace(/[œŒ]/g, 'OE')
    .replace(/[æÆ]/g, 'AE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Expression en mots entiers (les bornes sont des caractères non alphanumériques). */
const W = (src: string) => new RegExp(`(?<![A-Z0-9])(?:${src})(?![A-Z0-9])`);

/** Premier prix Eco+ (« ECO+ », « ECO + », « EC+ », « E+ »). */
const ECO_PLUS = /(?<![A-Z0-9])(?:ECO ?\+|EC ?\+|E ?\+(?![A-Z0-9]))/;
/** « ECO » isolé en fin de libellé tronqué (« SAUCE NAPOLITAINE BK 390G ECO »), sauf Alter Eco. */
const ECO_TRAILING = /(?<![A-Z0-9.])(?<!ALTER )(?<!A\.)ECO(?![A-Z0-9+])/;
const NRT = W('NRT|N\\.R\\.T\\.?|NOS REGIONS ONT DU TALENT');
const MARQUE_REPERE = W('MR|M\\.R\\.?|MARQUE REPERE|M\\.? ?REPERE|REPERE');

/** Gammes de la Marque Repère reconnues dans les libellés. */
const STORE_SUBBRANDS: [RegExp, string][] = [
  [W('BIO ?VILLAGE|B\\.? ?VILLAGE'), 'Bio Village'],
  [W('DELISSE'), 'Délisse'],
  [W('NOTRE JARDIN|N\\.? ?JARD(?:IN)?|NJARDIN|NJ'), 'Notre Jardin'],
  [W('DOUC(?:EUR)? (?:DU )?VERGER|DDV'), 'Douceur du Verger'],
  [W('TURINI'), 'Turini'],
  [W('JAFADEN'), 'Jafaden'],
  [W('TOKAPI'), 'Tokapi'],
  [W('S(?:AIN)?T\\.? ?AZAY'), 'Saint Azay'],
  [W('LES CROISES'), 'Les Croisés'],
  [W("P'?TIT DELI"), 'P’tit Déli'],
  [W('TRADILEGE'), 'Tradilège'],
  [W('PATURAGES'), 'Pâturages'],
  [W('CHABRIOR'), 'Chabrior'],
  [W('COTE SNACK?'), 'Côté Snack'],
];

/** « BIO » peut être collé à la contenance (« 3 NX BIO450G »). */
const BIO = /(?<![A-Z0-9])(?:BIO|BIOLOGIQUES?|JUST BIO|BABY ?BIO|BIOVILLAGE)(?![A-Z])/;
/** « AB » n'est sûr que sous la forme « AB* » ou « (AB » (« PEC/AB » = pêche/abricot). */
const BIO_AB = /(?:\(AB(?![A-Z0-9])|(?<![A-Z0-9/])AB\*)/;
const BIO_VILLAGE_BV = W('BV');
const LABEL_ROUGE = W('LABEL ROUGE?|LABEL RGE|LAB\\.? ?RGE|LAB\\.? ?ROUGE|LBL\\.? ?ROUGE|L\\. ?ROUGE|L\\.RGE');
const LR = W('LR');
const AOP_IGP = W('A\\.?O\\.?P\\.?|A\\.?O\\.?C\\.?|I\\.?G\\.?P\\.?|IGPSO|DOP');
const FERMIER = W('FERMIER|FERMIERE|FERMIERS|FERMIERES');
/** « Fermier » est un label pour les volailles, œufs, viandes et fromages, pas pour une « poêlée fermière ». */
const FERMIER_CONTEXT =
  /POULET|PLET|VOLAILLE|PINTADE|CHAPON|DINDE|CANARD|(?<![A-Z])OIE(?![A-Z])|OEUF|CAILLE|LAPIN|COQUELET|POULARDE|PORC|VEAU|AGNEAU|BOEUF|BEURRE|CREME|LAIT|FROMAGE|REBLOCHON|NECTAIRE|TOMME|CAMEMBERT|(?<![A-Z])BRIE(?![A-Z])|CHEVRE|MORBIER|MUNSTER|COMTE|RACLETTE|CANTAL|SALERS|BRESSE/;
const FERMIER_NOT = /POELEE|SOUPE|VELOUTE|PIZZA|TOURTE|QUICHE|PUREE|BOUILLON|SAUCE|CHIPS|BISCUIT|GALETTE|POTAGE/;
const PLEIN_AIR = W('PLEIN[ -]?AIR|P\\. ?AIR|PL\\.? AIR');
const MSC = W('MSC|ASC');
const LOCAL = W('ALLIANCE LOCALE|PRODUITS? LOCA(?:L|UX)|PRODUCTEURS? LOCA(?:L|UX)|LOCAL');
/** Mentions haut de gamme peu ambiguës (hors rayon bébé : « Blédilait Premium » est un nom de gamme). */
const PREMIUM_WORDS = W('PRESTIGE|GRAND CRU|PREMIUM');
/** Volailles fermières de Loué (toutes Label Rouge ou bio, la mention manque souvent au libellé). */
const LOUE = W('LOUE');

const LABEL_ORDER: QualityLabel[] = ['bio', 'label_rouge', 'aop_igp', 'fermier', 'plein_air', 'msc', 'local'];

/**
 * Gamme et labels d'un produit à partir de son EAN, de ses libellés et de son rayon.
 * Gamme : premier prix (Eco+) < marque distributeur (Marque Repère et ses gammes) < marque
 * (marque nationale ou produit standard sans marque) < haut de gamme (Nos Régions ont du Talent,
 * Label Rouge, fermier, « Prestige », « Grand cru »…). Un produit Marque Repère Label Rouge est
 * « haut de gamme » (`storeBrand` reste vrai).
 */
export function classifyQuality(p: QualityInput): ProductQuality {
  const text = upper(p.labelLong && p.labelLong !== p.label ? `${p.label} ${p.labelLong}` : p.label);
  const ean = (p.ean ?? '').trim();
  const food = p.isFood !== false && p.rayon !== 'animaux';
  const rayon = p.rayon ?? null;

  const ecoEan = /^345097/.test(ean);
  const storeEan = /^35647/.test(ean);
  const premierPrix = ecoEan || ECO_PLUS.test(text) || (food && ECO_TRAILING.test(text));
  const nrt = /^3564709/.test(ean) || NRT.test(text);
  let brand: string | undefined;
  if (nrt) brand = 'Nos Régions ont du Talent';
  else if (premierPrix) brand = 'Eco+';
  else if (/^3564707/.test(ean)) brand = 'Bio Village';
  else {
    const sub = STORE_SUBBRANDS.find(([re]) => re.test(text));
    if (sub) brand = sub[1];
    else if (storeEan || MARQUE_REPERE.test(text)) brand = 'Marque Repère';
  }
  const storeBrand = brand != null;

  const labels = new Set<QualityLabel>();
  if (BIO.test(text) || BIO_AB.test(text) || brand === 'Bio Village' || (BIO_VILLAGE_BV.test(text) && storeEan)) labels.add('bio');
  if (food) {
    if (LABEL_ROUGE.test(text) || LR.test(text)) labels.add('label_rouge');
    if (AOP_IGP.test(text)) labels.add('aop_igp');
    if (FERMIER.test(text) && (FERMIER_CONTEXT.test(text) || rayon === 'boucherie' || rayon === 'fromage') && !FERMIER_NOT.test(text)) labels.add('fermier');
    if (LOUE.test(text) && FERMIER_CONTEXT.test(text) && !FERMIER_NOT.test(text)) labels.add('fermier');
    if (PLEIN_AIR.test(text)) labels.add('plein_air');
    if (MSC.test(text)) labels.add('msc');
    if (LOCAL.test(text)) labels.add('local');
  }

  let tier: QualityTier;
  if (premierPrix) tier = 'premier_prix';
  else if (nrt || labels.has('label_rouge') || labels.has('fermier') || (food && rayon !== 'bebe' && PREMIUM_WORDS.test(text))) tier = 'premium';
  else if (storeBrand) tier = 'mdd';
  else tier = 'marque';

  const out: ProductQuality = { tier, labels: LABEL_ORDER.filter((l) => labels.has(l)) };
  if (brand) out.brand = brand;
  if (storeBrand) out.storeBrand = true;
  return out;
}

// =============================================================================
// Libellés français
// =============================================================================

export const TIER_NAMES: Record<QualityTier, string> = {
  premier_prix: 'Premier prix',
  mdd: 'Marque distributeur',
  marque: 'Marque',
  premium: 'Haut de gamme',
};

export const LABEL_NAMES: Record<QualityLabel, string> = {
  bio: 'Bio',
  label_rouge: 'Label Rouge',
  aop_igp: 'AOP/IGP',
  fermier: 'Fermier',
  plein_air: 'Plein air',
  msc: 'Pêche responsable',
  local: 'Local',
};

// =============================================================================
// Préférences du foyer
// =============================================================================

export const QUALITY_PRIORITIES: QualityPriority[] = ['prix', 'equilibre', 'qualite'];
export const BIO_PREFERENCES: BioPreference[] = ['jamais', 'fruits_legumes', 'quand_possible', 'toujours'];

/** Préférences complètes (défaut : équilibre, pas de préférence bio, aucune option). */
export interface ResolvedQualityPrefs {
  priority: QualityPriority;
  bio: BioPreference | null;
  avoidPremierPrix: boolean;
  preferLabelRouge: boolean;
  preferMdd: boolean;
}

export const DEFAULT_QUALITY_PREFS: ResolvedQualityPrefs = {
  priority: 'equilibre',
  bio: null,
  avoidPremierPrix: false,
  preferLabelRouge: false,
  preferMdd: false,
};

/** Réglage `quality` tel qu'enregistré ou reçu (clés absentes ou nulles tolérées). */
export type QualityPrefsInput = { [K in keyof QualityPreferences]?: QualityPreferences[K] | null } | null | undefined;

/** Préférences du foyer avec leurs valeurs par défaut (réglage `settings.quality` absent ou partiel). */
export function resolveQualityPrefs(q: QualityPrefsInput): ResolvedQualityPrefs {
  if (!q || typeof q !== 'object') return { ...DEFAULT_QUALITY_PREFS };
  return {
    priority: QUALITY_PRIORITIES.includes(q.priority as QualityPriority) ? (q.priority as QualityPriority) : 'equilibre',
    bio: BIO_PREFERENCES.includes(q.bio as BioPreference) ? (q.bio as BioPreference) : null,
    avoidPremierPrix: q.avoidPremierPrix === true,
    preferLabelRouge: q.preferLabelRouge === true,
    preferMdd: q.preferMdd === true,
  };
}

/** Deux réglages équivalents ont la même signature (réinitialisation des liens automatiques). */
export function qualitySignature(q: QualityPrefsInput): string {
  const p = resolveQualityPrefs(q);
  return [p.priority, p.bio ?? '-', p.avoidPremierPrix ? 1 : 0, p.preferLabelRouge ? 1 : 0, p.preferMdd ? 1 : 0].join('|');
}

/** Préférences de qualité du foyer (défauts si absentes). */
export async function loadQualityPrefs(db: Queryable, householdId: Uuid): Promise<ResolvedQualityPrefs> {
  const row = await db.maybeOne<{ quality: QualityPreferences | null }>(`SELECT settings->'quality' AS quality FROM households WHERE id = $1`, [householdId]);
  return resolveQualityPrefs(row?.quality ?? null);
}

/** La préférence bio porte-t-elle sur ce produit ? */
function bioWanted(prefs: ResolvedQualityPrefs, p: Pick<ProductSummary, 'rayon'>): BioPreference | null {
  if (!prefs.bio || prefs.bio === 'jamais') return null;
  if (prefs.bio === 'fruits_legumes') return p.rayon === 'fruits_legumes' ? 'fruits_legumes' : null;
  return prefs.bio;
}

const MEAT_WORDS =
  /POULET|PLET|VOLAILLE|PINTADE|CHAPON|DINDE|CANARD|CAILLE|LAPIN|COQUELET|POULARDE|BOEUF|(?<![A-Z])BF(?![A-Z])|VEAU|PORC|AGNEAU|MOUTON|JAMBON|SAUCISSE|LARDON|STEAK|ESCALOPE|(?<![A-Z])ROTI|ENTRECOTE|BAVETTE|FAUX[ -]FILET|BOURGUIGNON|BLANQUETTE|VIANDE|HACHE|MERGUEZ|CHIPOLATA|COTE DE|COTES DE|CUISSE|MAGRET|AIGUILLETTE/;

/** Viande ou volaille (boucherie, charcuterie, surgelés) : objet de la préférence Label Rouge. */
export function isMeatOrPoultry(p: Pick<ProductSummary, 'rayon' | 'label' | 'isFood'>): boolean {
  if (!p.isFood) return false;
  if (p.rayon === 'boucherie') return true;
  if (p.rayon !== 'charcuterie_traiteur' && p.rayon !== 'surgeles') return false;
  return MEAT_WORDS.test(upper(p.label));
}

/** Pondérations par priorité : surcoût accepté (fraction du prix) par gamme et par label. */
const PRIORITY_WEIGHTS: Record<QualityPriority, { tier: Record<QualityTier, number>; label: Partial<Record<QualityLabel, number>>; cap: number }> = {
  // « Prix » : le moins cher en caisse (seules les préférences explicites jouent).
  prix: { tier: { premier_prix: 0, mdd: 0, marque: 0, premium: 0 }, label: {}, cap: 0 },
  // « Équilibre » : le moins cher, sauf si une meilleure gamme ou un label coûte à peine plus.
  equilibre: {
    tier: { premier_prix: -0.06, mdd: 0, marque: 0, premium: 0.04 },
    label: { bio: 0.04, label_rouge: 0.04, aop_igp: 0.03, fermier: 0.03, plein_air: 0.04, msc: 0.03, local: 0.03 },
    cap: 0.1,
  },
  // « Qualité » : labels et haut de gamme favorisés, dans la limite d'un surcoût raisonnable.
  qualite: {
    tier: { premier_prix: -0.3, mdd: 0, marque: 0.05, premium: 0.25 },
    label: { bio: 0.2, label_rouge: 0.3, aop_igp: 0.2, fermier: 0.2, plein_air: 0.2, msc: 0.12, local: 0.12 },
    cap: 0.6,
  },
};

/** Surcoût accepté pour une préférence explicite satisfaite (bio, Label Rouge). */
const EXPLICIT_BONUS = { bioStrong: 0.8, bioWhenPossible: 0.35, bioNever: -0.3, labelRouge: 0.8, fermierForLabelRouge: 0.35, mdd: 0.15, avoidPremierPrix: -0.5 };
/** Surcoût maximal en caisse (centimes) par ligne : qualité générale / préférence explicite. */
export const MAX_QUALITY_EXTRA_CENTS = { priority: 600, explicit: 1500 };

/** Raison principale d'un bonus (texte de la ligne de courses). */
export type QualityReasonKind = 'bio' | 'label_rouge' | 'fermier' | 'mdd' | 'priority' | 'avoid_premier_prix';

export interface QualityBonus {
  /** Surcoût accepté (fraction du prix) : > 0 favorise le produit, < 0 le pénalise. */
  bonus: number;
  /** Part due aux préférences explicites (bio, Label Rouge, MDD) : surcoût maximal plus élevé. */
  explicit: number;
  /** Préférence explicite principale satisfaite. */
  reason: QualityReasonKind | null;
}

/**
 * Surcoût accepté pour un produit selon les préférences du foyer : un produit au bonus b est
 * préféré à un produit sans bonus tant qu'il coûte moins de (1 + b) fois son prix. Produits non
 * alimentaires : aucun bonus.
 */
export function qualityBonus(product: Pick<ProductSummary, 'label' | 'labelLong' | 'rayon' | 'isFood' | 'ean' | 'quality'>, prefs: ResolvedQualityPrefs): QualityBonus {
  if (!product.isFood) return { bonus: 0, explicit: 0, reason: null };
  const q = product.quality ?? classifyQuality(product);
  const w = PRIORITY_WEIGHTS[prefs.priority];
  let general = w.tier[q.tier];
  for (const l of q.labels) general += w.label[l] ?? 0;
  general = Math.max(-0.6, Math.min(w.cap, general));

  let explicit = 0;
  let reason: QualityReasonKind | null = null;
  const bio = bioWanted(prefs, product);
  if (bio && q.labels.includes('bio')) {
    explicit += bio === 'quand_possible' ? EXPLICIT_BONUS.bioWhenPossible : EXPLICIT_BONUS.bioStrong;
    reason = 'bio';
  } else if (prefs.bio === 'jamais' && q.labels.includes('bio')) {
    explicit += EXPLICIT_BONUS.bioNever;
  }
  if (prefs.preferLabelRouge && isMeatOrPoultry(product)) {
    if (q.labels.includes('label_rouge')) {
      explicit += EXPLICIT_BONUS.labelRouge;
      reason ??= 'label_rouge';
    } else if (q.labels.includes('fermier')) {
      explicit += EXPLICIT_BONUS.fermierForLabelRouge;
      reason ??= 'fermier';
    }
  }
  if (prefs.preferMdd && q.storeBrand && q.tier !== 'premier_prix') {
    explicit += EXPLICIT_BONUS.mdd;
    reason ??= 'mdd';
  }
  if (prefs.avoidPremierPrix && q.tier === 'premier_prix') explicit += EXPLICIT_BONUS.avoidPremierPrix;
  const bonus = Math.max(-0.6, Math.min(1, general + explicit));
  return { bonus: Math.round(bonus * 1000) / 1000, explicit: Math.round(explicit * 1000) / 1000, reason };
}

/** Bonus d'un produit vu par une préférence bio (texte : « comme vous le préférez pour… »). */
export function bioPreferenceScope(prefs: ResolvedQualityPrefs, p: Pick<ProductSummary, 'rayon'>): BioPreference | null {
  return bioWanted(prefs, p);
}

/** Gamme lisible d'un produit (« Marque Repère, bio », « haut de gamme, Label Rouge ») — prompts Gemini. */
export function qualitySummaryFr(q: ProductQuality): string {
  const parts = [q.brand && q.tier !== 'premium' ? q.brand : TIER_NAMES[q.tier].toLowerCase(), ...q.labels.map((l) => LABEL_NAMES[l])];
  return parts.join(', ');
}

/** Préférences explicites en français (« bio pour les fruits et légumes ; éviter les premiers prix »), null si aucune. */
export function describeQualityPrefs(prefs: ResolvedQualityPrefs): string | null {
  const parts: string[] = [];
  if (prefs.priority === 'qualite') parts.push('qualité privilégiée (labels, haut de gamme) dans la limite d’un surcoût raisonnable');
  if (prefs.priority === 'prix') parts.push('le moins cher');
  if (prefs.bio === 'toujours') parts.push('bio dès que possible, même plus cher');
  if (prefs.bio === 'quand_possible') parts.push('bio quand le surcoût est modéré');
  if (prefs.bio === 'fruits_legumes') parts.push('bio pour les fruits et légumes');
  if (prefs.bio === 'jamais') parts.push('pas de bio');
  if (prefs.preferLabelRouge) parts.push('Label Rouge (à défaut fermier) pour les viandes et volailles');
  if (prefs.avoidPremierPrix) parts.push('éviter les premiers prix (Eco+)');
  if (prefs.preferMdd) parts.push('marque distributeur (Marque Repère) plutôt que marques nationales');
  return parts.length ? parts.join(' ; ') : null;
}

/** Le foyer demande-t-il des produits labellisés qu'une recherche plus large aiderait à trouver ? */
export function wantsLabelledProducts(prefs: ResolvedQualityPrefs): boolean {
  return (prefs.bio != null && prefs.bio !== 'jamais') || prefs.preferLabelRouge || prefs.priority === 'qualite';
}

// =============================================================================
// Préférences attachées à une liste de produits équivalents
// =============================================================================

const PREFS_OF_LIST = new WeakMap<readonly ProductSummary[], ResolvedQualityPrefs>();

/**
 * Attache les préférences du foyer à une liste de produits équivalents (findEquivalentProducts) :
 * la liste de courses (consolidateShopping → choosePurchase) les applique sans les recevoir en
 * paramètre. Renvoie la liste elle-même.
 */
export function tagQualityPrefs<T extends readonly ProductSummary[]>(list: T, prefs: ResolvedQualityPrefs): T {
  PREFS_OF_LIST.set(list, prefs);
  return list;
}

/** Préférences attachées à une liste par tagQualityPrefs (null si aucune : choix au prix seul). */
export function taggedQualityPrefs(list: readonly ProductSummary[] | null | undefined): ResolvedQualityPrefs | null {
  return list ? PREFS_OF_LIST.get(list) ?? null : null;
}
