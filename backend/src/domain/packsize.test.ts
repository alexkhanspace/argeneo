import { describe, expect, it } from 'vitest';
import { normalizeLabel, parsePackSize } from './packsize';

type Expected = [qty: number, unit: 'g' | 'ml' | 'piece', count?: number];

const CASES: [string, Expected | null][] = [
  ['PENNE RIGATE PANZANI 500G', [500, 'g', 1]],
  ['>PENNE RIGATE PANZANI 1KG', [1000, 'g', 1]],
  ["HUILE D'OLIVE VIERGE EXTRA 1.1L", [1100, 'ml', 1]],
  ['LAIT DE COCO BK 200ML ECO,,200G', [200, 'g', 1]],
  ['LAIT DE COCO BOITE 1/2.400ML', [400, 'ml', 1]],
  ['NOUILLES ASIAT BOEUF 3X65,,195G', [195, 'g', 3]],
  ['COMP GOUR POM ALL DDV 12X90G MR', [1080, 'g', 12]],
  ['FUZETEA ZS PCH ROSE PET 1.25L', [1250, 'ml', 1]],
  ['#AGD OASIS TROPICAL 6 x 33 CL', [1980, 'ml', 6]],
  ['PAINS WRAP X6', [6, 'piece']],
  ["TOASTS BRIOCHES EPI D'OR X13", [13, 'piece']],
  ['CHOCOLAT GALAK 2X100G', [200, 'g', 2]],
  ['JB THE VERT DETOX BIO* 30G,,30G', [30, 'g', 1]],
  ['CROUTONS SOUPE AIL 80G    ,,80G', [80, 'g', 1]],
  ['BICARBONATE LA BALEINE 80,,800G', [800, 'g', 1]],
  ['SAUCE SOJA SUCREE BIO 150.150ML', [150, 'ml', 1]],
  ['PATES PENNE RIGATE      500 G', [500, 'g', 1]],
  ['10 CAPSUL ALU DE CAFE RISTRETTO', [10, 'piece']],
  ['#AGD BOULETTE AU BOEUF BIGARD 15X25G', [375, 'g', 15]],
  ['LE PATE HENAFF.3x78G', [234, 'g', 3]],
  ['PATE DE PORC 1/10 78G', [78, 'g', 1]],
  ['MR,N.J.POMME DE TERRE  4/4,800', [800, 'g', 1]],
  ['6 BARRES CEREALES CHOCO/BANANE', [6, 'piece']],
  ['OEUFS FRAIS X12', [12, 'piece']],
  // Non alimentaire
  ['SERPILL TISSEE BLANCHE 60X100', null],
  ['ENVELOP 110X220 X100', [100, 'piece']],
  ['LED2 CAPS G9 40W PLAST CLR.1P', [1, 'piece']],
  // Cas réels supplémentaires
  ['CREME FLEURETTE 15%MG 38CL', [380, 'ml', 1]],
  ['HACHE VRAC 20%MG 1 KG BIGARD', [1000, 'g', 1]],
  ['SKIP LIQ FRAICHEUR 3X4.3x1.638L', [4914, 'ml', 3]],
  ['DEO F BILLE DERM CTR L2.2x50ML', [100, 'ml', 2]],
  ['PAMPERS PANTS BB DRY T6.62P', [62, 'piece']],
  ['SODA COLA 6X1.5L JEANS', [9000, 'ml', 6]],
  ['LAIT 1/2 ECREME BOUTEILLE.6x1L', [6000, 'ml', 6]],
  ['MOULINE AUB.COURG.RIZ 200GX2', [400, 'g', 2]],
  ['LU RIZ BASMATI 5X90G C16 ,,450G', [450, 'g', 5]],
  ['CHAMPI EMINCES EPAIS 1/2 400G', [400, 'g', 1]],
  ['#AGD GAMBAS CUITES ASC ATEL EL/EQ 500 grs', [500, 'g', 1]],
  ['TOMATES FARCIES BIGARD 8X.1.2KG', [1200, 'g', 8]],
  ['MAXI FLAN DECOUPE 27CM.1.8KG', [1800, 'g', 1]],
  ['1ER P.PATE FOIE,3X1/10,240G', [240, 'g', 3]],
  ['BONDUELLE HARICOTS VERTS 1/2', [400, 'g', 1]],
  ['EAU MINERALE VOLVIC PET 6X1,5L', [9000, 'ml', 6]],
  ['AOP CREMANT ALSACE RS WOLF 37.5CL', [375, 'ml', 1]],
  ['BISCOTTES X34 S/SEL EPI OR 300G', [300, 'g', 34]],
  ['INFUSION NUIT BIO 20 SACHETS', [20, 'piece']],
  ['KG LOUE DINDE L.R. PAC S/FILM', [1000, 'g', 1]],
  ['4 EPICES MOULUES', null],
  ['LAIT 1/2 ECREME', null],
  ['BOURGOGNE ALIGOTE 2017', null],
  ['TV 55\' UHD SMART 55NU8E', null],
];

describe('parsePackSize', () => {
  for (const [label, expected] of CASES) {
    it(label, () => {
      const r = parsePackSize(label);
      if (expected === null) {
        expect(r).toBeNull();
        return;
      }
      expect(r).not.toBeNull();
      expect(r!.packQty).toBeCloseTo(expected[0], 3);
      expect(r!.packUnit).toBe(expected[1]);
      if (expected[2] !== undefined) expect(r!.packCount).toBe(expected[2]);
    });
  }

  it('utilise le libellé long quand le court est illisible', () => {
    expect(parsePackSize('SNACKS CURL CACAHUETE', 'SNACKS CACAHUETES 55G MR')).toEqual({ packQty: 55, packUnit: 'g', packCount: 1 });
  });

  it('complète les libellés tronqués (alimentaire uniquement)', () => {
    expect(parsePackSize('STICKS/BRETZELS 100ANS TUBO 300')).toEqual({ packQty: 300, packUnit: 'g', packCount: 1 });
    expect(parsePackSize('STICKS/BRETZELS 100ANS TUBO 300', null, { food: false })).toBeNull();
    expect(parsePackSize('L2V SKYR NAT 4X110')).toEqual({ packQty: 440, packUnit: 'g', packCount: 4 });
    expect(parsePackSize('CONF. FIGUES BONNE MAMAN ,,370')).toEqual({ packQty: 370, packUnit: 'g', packCount: 1 });
    expect(parsePackSize('20 MADELEINES,LONGUE CHOCO,250')).toEqual({ packQty: 250, packUnit: 'g', packCount: 20 });
    expect(parsePackSize('CAROLA BLEUE MAXI 1L5')).toEqual({ packQty: 1500, packUnit: 'ml', packCount: 1 });
    expect(parsePackSize('BT 1 PINTA MORILLES 1K2 SV MC')).toEqual({ packQty: 1200, packUnit: 'g', packCount: 1 });
  });

  it("n'invente pas de poids pour une boisson au libellé tronqué", () => {
    expect(parsePackSize('AOP Bordeaux Mouton Cad RG 150', null, { drink: true })).toBeNull();
    expect(parsePackSize('DESPERADOS TROPICAL PACK 12X33', null, { drink: true })).toEqual({ packQty: 12, packUnit: 'piece', packCount: 12 });
  });

  it('ignore les libellés vides', () => {
    expect(parsePackSize('', null)).toBeNull();
    expect(parsePackSize(null)).toBeNull();
  });

  it('normalise accents, casse et virgules décimales', () => {
    expect(normalizeLabel('Crème  fraîche 1,5 L')).toBe('CREME FRAICHE 1.5 L');
    expect(normalizeLabel('SUCRE 750,,750G')).toBe('SUCRE 750,,750G');
  });
});
