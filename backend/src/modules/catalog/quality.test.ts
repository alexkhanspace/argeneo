import { describe, expect, it } from 'vitest';
import type { ProductSummary, QualityLabel, QualityTier, RayonCode } from '@shared/api-types';
import {
  classifyQuality,
  DEFAULT_QUALITY_PREFS,
  describeQualityPrefs,
  isMeatOrPoultry,
  qualityBonus,
  qualitySignature,
  resolveQualityPrefs,
  tagQualityPrefs,
  taggedQualityPrefs,
  type ResolvedQualityPrefs,
} from './quality';

/**
 * Libellés RÉELS de l'export Leclerc de Belfort (EAN, rayon calculé par l'import, libellé court et
 * long) : gamme, labels et marque attendus.
 */
type Row = [ean: string, rayon: RayonCode, label: string, labelLong: string | null, tier: QualityTier, labels: QualityLabel[], brand?: string];

const REAL: Row[] = [
  // Premier prix Eco+ (EAN 345097… ou mention dans le libellé, y compris tronquée)
  ['3450970060455', 'cremerie', 'CREME FR EPAISSE,15% ECO+,50CL', null, 'premier_prix', [], 'Eco+'],
  ['3450970000185', 'cremerie', 'YAOURT AROME X 12', null, 'premier_prix', [], 'Eco+'],
  ['3450970119818', 'epicerie_salee', 'VERMICELLES 1KG E+', null, 'premier_prix', [], 'Eco+'],
  ['3450971466232', 'condiments_sauces', 'SAUCE NAPOLITAINE BK 390G ECO', null, 'premier_prix', [], 'Eco+'],
  ['3450970154307', 'cremerie', 'OEUFS PLEIN AIR ECO+ X12', null, 'premier_prix', ['plein_air'], 'Eco+'],
  ['3450970001014', 'conserves', 'LENTILLES 4/4', null, 'premier_prix', [], 'Eco+'],
  ['2000000000000', 'poissonnerie', '#AGD FILET QUEUE SAUMON ECO+', null, 'premier_prix', [], 'Eco+'],
  // Alter Eco n'est pas Eco+
  ['3700214618547', 'petit_dejeuner', 'CAFE GRAIN PEROU BIO ALTER ECO', null, 'marque', ['bio']],
  // Marque Repère et ses gammes (EAN 35647… ou mention)
  ['3564706699021', 'alcools', 'AOP CORSE BLANC MR 75CL', null, 'mdd', ['aop_igp'], 'Marque Repère'],
  ['3564700009505', 'epicerie_sucree', 'PETIT BEURRE X24 M.R.', null, 'mdd', [], 'Marque Repère'],
  ['3564706728448', 'fruits_legumes', 'COEUR DE SUCRINE MARQUE REPERE', null, 'mdd', [], 'Marque Repère'],
  ['3564700839201', 'condiments_sauces', 'VINAIGRE DE VIN 25CL', null, 'mdd', [], 'Marque Repère'],
  ['2000000241180', 'cremerie', '#DC YRT A BOIRE PEC/AB FR/BA  X8 MR', null, 'mdd', [], 'Marque Repère'],
  ['3564700866306', 'fromage', 'ROQUEFORT AOP 32%MG 100G', null, 'mdd', ['aop_igp'], 'Marque Repère'],
  ['3564700013298', 'conserves', 'RATATOUILLE 750G N.JARDIN', null, 'mdd', [], 'Notre Jardin'],
  ['3564700005729', 'surgeles', 'EPINARD,BRAN NOTRE JARDIN,1KG', null, 'mdd', [], 'Notre Jardin'],
  // « Poêlée fermière » : une recette, pas un label
  ['3564700708187', 'surgeles', 'POELEE FERMIERE SURG NJ 750G', null, 'mdd', [], 'Notre Jardin'],
  ['3564700007266', 'cremerie', 'YAO BRASSE FRT 16X125G DELISSE', null, 'mdd', [], 'Délisse'],
  ['3564700542767', 'aperitif', 'TUILE BACON 170 G TOKAPI', null, 'mdd', [], 'Tokapi'],
  ['3564700407370', 'epicerie_sucree', 'GENOISE CITRON PTIT DELI,,150G', null, 'mdd', [], 'P’tit Déli'],
  ['3564706565357', 'fruits_legumes', 'POMME GRANNY PANIER PRIMEUR', 'POMME GRANNY X6 DOUCEUR VERGER', 'mdd', [], 'Douceur du Verger'],
  ['0220088000000', 'charcuterie_traiteur', 'MOUSSE CAN TRADILEGE 3KG ENV', null, 'mdd', [], 'Tradilège'],
  // Bio Village (EAN 3564707…) ; « AB » seul n'est pas fiable (« PEC/AB » = pêche/abricot, ci-dessus)
  ['3564707087384', 'cremerie', 'OEUFS BIO X10 MOYEN BIO VILLAGE', null, 'mdd', ['bio'], 'Bio Village'],
  ['3564707182676', 'petit_dejeuner', 'THE VERT BIO 36G BV       ,,36G', null, 'mdd', ['bio'], 'Bio Village'],
  ['3564707152457', 'boissons', 'JUS ORANGE ABC BIO BK 1L', null, 'mdd', ['bio'], 'Bio Village'],
  ['3564707102513', 'epicerie_sucree', 'SUCRE POUDRE PURE CANNE AB CART', null, 'mdd', ['bio'], 'Bio Village'],
  // « BIO » collé à la contenance
  ['3229820797861', 'petit_dejeuner', 'CROUSTILLANT 3 NX BIO450G', null, 'marque', ['bio']],
  ['2860294000000', 'boucherie', 'FILETS DE POULET BIO X2', null, 'marque', ['bio']],
  // Nos Régions ont du Talent : terroir haut de gamme
  ['3564709000169', 'epicerie_sucree', 'BROYE DU POITOU NRT 280G', null, 'premium', [], 'Nos Régions ont du Talent'],
  ['2000000546391', 'fromage', '#AGD NEUFCHATEL LC AOP NRT 200G', null, 'premium', ['aop_igp'], 'Nos Régions ont du Talent'],
  // Label Rouge, fermier
  ['0226997000000', 'boucherie', 'FILET POULET FERMIER BIO JNE X2', null, 'premium', ['bio', 'fermier']],
  ['0217013000000', 'boucherie', 'PLET FERMIER JNE LR LOUE', null, 'premium', ['label_rouge', 'fermier']],
  ['2658061000000', 'boucherie', 'CHAPON FERMIER D ALSACE L.ROUGE', null, 'premium', ['label_rouge', 'fermier']],
  ['2000000577128', 'cremerie', '#AGD MR OEUF FERMIER,LAB RGE X6,398', null, 'premium', ['label_rouge', 'fermier'], 'Marque Repère'],
  ['2000000550541', 'boucherie', '#AGD SAUCISSE TLSE LR BIGARD 4X100G', null, 'premium', ['label_rouge']],
  ['3339720417162', 'charcuterie_traiteur', 'ROSETTE LABEL ROUGE 12 TRAN', null, 'premium', ['label_rouge']],
  ['3428420025149', 'surgeles', 'CR GLACEE LR MYRTILLE', null, 'premium', ['label_rouge']],
  ['0242784000000', 'fromage', 'ST-NECTAIRE FERMIER AOP MEDAILL', null, 'premium', ['aop_igp', 'fermier']],
  // Loué : volailles fermières (Label Rouge ou bio), mention souvent absente du libellé
  ['2000000545950', 'boucherie', '#AGD ESCALOPE PLET BLC  LOUE.240G', null, 'premium', ['fermier']],
  // Plein air, pêche responsable, local
  ['3414280970125', 'cremerie', 'OEUF VILLAGES P.AIR LR MOY X12', null, 'premium', ['label_rouge', 'plein_air']],
  ['3275092020039', 'cremerie', 'COMTOIS PLEIN AIR X12', null, 'marque', ['plein_air']],
  ['3586410323399', 'surgeles', 'FILETS LIMANDE DU NORD MSC 300G', null, 'marque', ['msc']],
  ['2000000699363', 'poissonnerie', '#AGD TRUITE FUMEE ASC 8T MINI 220G', null, 'marque', ['msc']],
  ['3000009047119', 'fruits_legumes', 'POMME SACHET ALLIANCE LOCALE', null, 'marque', ['local']],
  // Mentions haut de gamme, AOP / IGP
  ['8002734000594', 'boulangerie', 'PANETTONE P/B PRESTIGE 1KG', null, 'premium', []],
  ['3277038430315', 'alcools', 'AOP SAINT EMILION GRAND CRU CAR', null, 'premium', ['aop_igp']],
  ['3113010175334', 'charcuterie_traiteur', 'FG CAN ENT IGPSO RESERVE 51 COQ', null, 'marque', ['aop_igp']],
  // Marques nationales et produits sans marque
  ['3660603080303', 'condiments_sauces', 'KETCHUP TOP DOWN HEINZ.570G', null, 'marque', []],
  ['3033710073467', 'petit_dejeuner', 'CAFE SOLUBLE RICORE 100G', null, 'marque', []],
  ['0230304000000', 'boucherie', 'ROTI FILET DE PORC S/OS', null, 'marque', []],
  ['3700462039033', 'fruits_legumes', 'GINGEMBRE BARQ 250 GRS', null, 'marque', []],
];

describe('classement qualité des libellés Leclerc réels', () => {
  it(`classe ${REAL.length} libellés réels (gamme, labels, marque)`, () => {
    expect(REAL.length).toBeGreaterThanOrEqual(40);
    const wrong: string[] = [];
    for (const [ean, rayon, label, labelLong, tier, labels, brand] of REAL) {
      const q = classifyQuality({ ean, label, labelLong, rayon, isFood: true });
      const got = `${q.tier} [${q.labels.join(',')}] ${q.brand ?? '-'}`;
      const want = `${tier} [${labels.join(',')}] ${brand ?? '-'}`;
      if (got !== want) wrong.push(`${label} : ${got} au lieu de ${want}`);
    }
    expect(wrong).toEqual([]);
  });

  it('marque distributeur : storeBrand, y compris un produit Marque Repère Label Rouge', () => {
    expect(classifyQuality({ ean: '3564700839201', label: 'VINAIGRE DE VIN 25CL', rayon: 'condiments_sauces' }).storeBrand).toBe(true);
    const lr = classifyQuality({ ean: '2000000577128', label: '#AGD MR OEUF FERMIER,LAB RGE X6,398', rayon: 'cremerie' });
    expect(lr).toMatchObject({ tier: 'premium', storeBrand: true, brand: 'Marque Repère' });
    expect(classifyQuality({ ean: '3660603080303', label: 'KETCHUP TOP DOWN HEINZ.570G' }).storeBrand).toBeUndefined();
  });

  it('non alimentaire : pas de label alimentaire (« LR » d’un antigel)', () => {
    const q = classifyQuality({ ean: '3000000000001', label: 'TECH9 LR UNIVERSEL -25 2L', rayon: 'entretien', isFood: false });
    expect(q).toEqual({ tier: 'marque', labels: [] });
  });

  it('produit personnel (sans EAN) : classé sur le libellé', () => {
    expect(classifyQuality({ label: 'Poulet fermier Label Rouge', rayon: 'boucherie' })).toEqual({ tier: 'premium', labels: ['label_rouge', 'fermier'] });
    expect(classifyQuality({ label: 'Carottes (1 kg)', rayon: 'fruits_legumes' })).toEqual({ tier: 'marque', labels: [] });
    expect(classifyQuality({ label: 'Carottes bio', rayon: 'fruits_legumes' })).toEqual({ tier: 'marque', labels: ['bio'] });
  });
});

function product(p: Partial<ProductSummary> & { id: number; label: string }): ProductSummary {
  return {
    ean: `300${p.id}`,
    labelLong: null,
    rayon: 'epicerie_salee',
    isFood: true,
    imageUrl: null,
    priceCents: 100,
    priceSource: 'drive',
    packQty: null,
    packUnit: null,
    packCount: null,
    unitPriceCents: null,
    unitPriceUnit: null,
    available: true,
    ...p,
  };
}

const prefs = (over: Partial<ResolvedQualityPrefs> = {}): ResolvedQualityPrefs => ({ ...DEFAULT_QUALITY_PREFS, ...over });

describe('préférences du foyer', () => {
  it('valeurs par défaut : équilibre, sans préférence bio ni option', () => {
    expect(resolveQualityPrefs(null)).toEqual({ priority: 'equilibre', bio: null, avoidPremierPrix: false, preferLabelRouge: false, preferMdd: false });
    expect(resolveQualityPrefs({ priority: 'qualite', bio: 'fruits_legumes', preferLabelRouge: true })).toEqual({
      priority: 'qualite',
      bio: 'fruits_legumes',
      avoidPremierPrix: false,
      preferLabelRouge: true,
      preferMdd: false,
    });
    // Valeur enregistrée invalide : ignorée.
    expect(resolveQualityPrefs({ priority: 'luxe' as never, bio: 'parfois' as never }).priority).toBe('equilibre');
    expect(qualitySignature(null)).toBe(qualitySignature({ priority: 'equilibre' }));
    expect(qualitySignature({ priority: 'prix' })).not.toBe(qualitySignature(null));
    expect(describeQualityPrefs(prefs())).toBeNull();
    expect(describeQualityPrefs(prefs({ bio: 'fruits_legumes', avoidPremierPrix: true }))).toBe('bio pour les fruits et légumes ; éviter les premiers prix (Eco+)');
  });

  it('bio pour les fruits et légumes : bonus sur les carottes bio, pas sur les pâtes bio', () => {
    const p = prefs({ bio: 'fruits_legumes' });
    const carottesBio = product({ id: 1, label: 'CAROTTES BIO VILLAGE 1KG', rayon: 'fruits_legumes', ean: '3564707000001' });
    const penneBio = product({ id: 2, label: 'PENNE RIGATE BIO 500G', rayon: 'epicerie_salee' });
    expect(qualityBonus(carottesBio, p)).toMatchObject({ reason: 'bio' });
    expect(qualityBonus(carottesBio, p).bonus).toBeGreaterThan(0.8);
    expect(qualityBonus(penneBio, p).reason).toBeNull();
    expect(qualityBonus(penneBio, p).bonus).toBeLessThan(0.1);
    // « jamais » : le bio est pénalisé.
    expect(qualityBonus(penneBio, prefs({ bio: 'jamais' })).bonus).toBeLessThan(0);
  });

  it('Label Rouge pour les viandes et volailles seulement', () => {
    const p = prefs({ preferLabelRouge: true });
    const pouletLr = product({ id: 3, label: 'POULET JAUNE LABEL ROUGE 1,5KG', rayon: 'boucherie' });
    const pouletFermier = product({ id: 4, label: 'POULET FERMIER 1,4KG', rayon: 'boucherie' });
    const glaceLr = product({ id: 5, label: 'CR GLACEE LR MYRTILLE', rayon: 'surgeles' });
    expect(isMeatOrPoultry(pouletLr)).toBe(true);
    expect(isMeatOrPoultry(glaceLr)).toBe(false);
    expect(isMeatOrPoultry(product({ id: 6, label: 'LARDONS FUMES 200G', rayon: 'charcuterie_traiteur' }))).toBe(true);
    expect(qualityBonus(pouletLr, p)).toMatchObject({ reason: 'label_rouge' });
    expect(qualityBonus(pouletFermier, p)).toMatchObject({ reason: 'fermier' });
    expect(qualityBonus(pouletFermier, p).bonus).toBeLessThan(qualityBonus(pouletLr, p).bonus);
    expect(qualityBonus(glaceLr, p).reason).toBeNull();
  });

  it('premier prix évité, marque distributeur préférée, non alimentaire neutre', () => {
    const eco = product({ id: 7, label: 'PENNE 1KG ECO+', ean: '3450970000001' });
    const mr = product({ id: 8, label: 'PENNE RIGATE 1KG MR', ean: '3564700000001' });
    expect(qualityBonus(eco, prefs({ avoidPremierPrix: true })).bonus).toBeLessThanOrEqual(-0.5);
    expect(qualityBonus(eco, prefs({ priority: 'prix' })).bonus).toBe(0);
    expect(qualityBonus(mr, prefs({ preferMdd: true }))).toMatchObject({ reason: 'mdd', bonus: 0.15 });
    expect(qualityBonus(eco, prefs({ preferMdd: true })).reason).toBeNull();
    const lessive = product({ id: 9, label: 'LESSIVE BIO 2L', rayon: 'entretien', isFood: false });
    expect(qualityBonus(lessive, prefs({ bio: 'toujours', priority: 'qualite' }))).toEqual({ bonus: 0, explicit: 0, reason: null });
  });

  it('priorité qualité : labels et haut de gamme favorisés, plafonnés', () => {
    const p = prefs({ priority: 'qualite' });
    const nrt = product({ id: 10, label: 'COMTE AOP 18 MOIS NRT 250G', ean: '3564709000002', rayon: 'fromage' });
    const eco = product({ id: 11, label: 'EMMENTAL RAPE 500G ECO+', ean: '3450970000003', rayon: 'fromage' });
    expect(qualityBonus(nrt, p).bonus).toBe(0.45);
    expect(qualityBonus(eco, p).bonus).toBe(-0.3);
    expect(qualityBonus(nrt, prefs({ priority: 'prix' })).bonus).toBe(0);
  });

  it('préférences attachées à une liste d’équivalents', () => {
    const list = [product({ id: 12, label: 'X' })];
    expect(taggedQualityPrefs(list)).toBeNull();
    const p = prefs({ priority: 'prix' });
    expect(tagQualityPrefs(list, p)).toBe(list);
    expect(taggedQualityPrefs(list)).toBe(p);
    expect(taggedQualityPrefs([...list])).toBeNull();
  });
});
