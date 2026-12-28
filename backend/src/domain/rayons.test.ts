import { describe, expect, it } from 'vitest';
import type { RayonCode } from '@shared/api-types';
import { familyCode, normalizeCodelec, rayonFor, rayonFromLabel } from './rayons';

// Échantillon de codelec réels (exports Belfort) avec des libellés représentatifs.
const SAMPLE: [codelec: string, label: string, rayon: RayonCode, isFood: boolean][] = [
  ['110501010', 'PENNE RIGATE PANZANI 500G', 'epicerie_salee', true],
  ['121101010', 'RIZ LONG BLANCHI SACHET DE 1KG', 'epicerie_salee', true],
  ['100101010', 'FARINE DE BLE TYPE 55 1KG', 'epicerie_sucree', true],
  ['141201010', 'MAYONNAISE LESIEUR 175G', 'condiments_sauces', true],
  ['170101010', 'HUILE TOURNESOL 1L', 'condiments_sauces', true],
  ['215303235', 'HARICOT BEURRE TF 4/4 MR', 'conserves', true],
  ['242151010', 'CHIPS NATURE 150G', 'aperitif', true],
  ['030751030', 'CAFE 100% ARABICA COLOMBIE', 'petit_dejeuner', true],
  ['042101010', 'CORN FLAKES 750G', 'petit_dejeuner', true],
  ['060202060', 'CHOC NOIR MYRTILLE AMANDES', 'epicerie_sucree', true],
  ['011501020', 'PAIN DE CAMPAGNE', 'boulangerie', true],
  ['384205010', 'BAGUETTE TRADITION FRANCAISE', 'boulangerie', true],
  ['250601030', 'BLEDICHEF DUO EPIN.MACARONI250G', 'bebe', true],
  ['263601010', 'LAIT DE COCO BOITE 1/2.400ML', 'monde', true],
  ['401701014', 'COCA COLA ZERO 50CL', 'boissons', true],
  ['412121013', 'CAROLA BLEUE MAXI 1L5', 'boissons', true],
  ['411101010', 'BIERE BLONDE 33CL', 'alcools', true],
  ['419111119', 'IGP Pays d’Oc ROUGE 75CL', 'alcools', true],
  ['410401010', 'PIZZA 3 FROMAGES 500G SURG', 'surgeles', true],
  ['413101010', 'CR GLACEE VANILLE 1L', 'surgeles', true],
  ['432101010', 'CAMEMBERT PRESIDENT 250G', 'fromage', true],
  ['439101010', 'OEUFS FRAIS PLEIN AIR X12', 'cremerie', true],
  ['442622410', 'Y.VANILLE LA LAITIERE POT 4X125', 'cremerie', true],
  ['450101010', 'BEURRE DOUX 250G', 'cremerie', true],
  ['462101010', 'LAIT 1/2 ECREME UHT 1L', 'cremerie', true],
  ['443101010', 'ORANGE A JUS', 'fruits_legumes', true],
  ['445201510', 'OIGNON JAUNE FRANCE', 'fruits_legumes', true],
  ['459101040', 'JAMBON DE PARIS SUP DD 10T VPF', 'charcuterie_traiteur', true],
  ['464352020', 'PATE BRISEE MARIE PUR BEURRE 230G', 'charcuterie_traiteur', true],
  ['469101010', 'FILET POULET BLANC X2 300G', 'boucherie', true],
  ['296701010', 'SAUCISSE DE TOULOUSE X4 500G', 'boucherie', true],
  ['470101010', 'PAVE DE SAUMON', 'poissonnerie', true],
  ['481221010', 'CREV CUITES 80/100', 'poissonnerie', true],
  ['282101010', 'CROQUETTES CHAT POULET 2KG', 'animaux', false],
  ['491101010', 'OS DE JAMBON', 'animaux', false],
  ['501101010', 'PAPIER TOILETTE DOUX X12', 'hygiene_beaute', false],
  ['510101010', 'CREME MAINS REPARATRICE 75ML', 'hygiene_beaute', false],
  ['503101010', 'PAMPERS PANTS BB DRY T6.62P', 'bebe', false],
  ['527101010', 'LESSIVE LIQUIDE 1.5L', 'entretien', false],
  ['526101010', 'LIQUIDE VAISSELLE CITRON 750ML', 'entretien', false],
  ['605101010', 'LED2 CAPS G9 40W PLAST CLR.1P', 'maison_bazar', false],
  ['448101010', 'ORCHIDEE PHALAENOPSIS 2 TIGES', 'maison_bazar', false],
  ['691101010', 'LES MISERABLES. VOL. 1', 'papeterie_multimedia', false],
  ['853101010', 'PANTALON FEMME T.38', 'textile', false],
  ['640301010', 'BRIOCHE TRESSEE 600G', 'boulangerie', true],
  ['646301010', 'GEL HYDROALCOOLIQUE 50ML', 'parapharmacie', false],
  // Famille hétérogène : le libellé tranche
  ['406301010', 'VITTEL 50CL EAU MINERALE', 'boissons', true],
  ['468931010', 'YAOURT NATURE 125 GR', 'cremerie', true],
];

describe('rayonFor', () => {
  for (const [codelec, label, rayon, isFood] of SAMPLE) {
    it(`${codelec} ${label}`, () => {
      expect(rayonFor(codelec, label)).toEqual({ rayon, isFood });
    });
  }

  it('complète les codelec dont les zéros de tête ont été perdus', () => {
    expect(normalizeCodelec('30751030')).toBe('030751030');
    expect(rayonFor('30751030', 'CAFE MOULU 250G').rayon).toBe('petit_dejeuner');
    expect(familyCode('5105010')).toBe('00');
  });

  it('se rabat sur le libellé sans codelec', () => {
    expect(rayonFor('', 'LIQUIDE VAISSELLE CITRON 750ML')).toEqual({ rayon: 'entretien', isFood: false });
    expect(rayonFor(null, 'POMMES GOLDEN 1KG')).toEqual({ rayon: 'fruits_legumes', isFood: true });
    expect(rayonFor(null, 'Croquettes pour chat')).toEqual({ rayon: 'animaux', isFood: false });
    expect(rayonFor('', 'ZXQW 12')).toEqual({ rayon: 'autre', isFood: false });
  });

  it('ignore les codelec trop courts pour être hiérarchiques', () => {
    expect(rayonFor('547', 'CAMEMBERT AU LAIT CRU').rayon).toBe('fromage');
  });

  it('rayonFromLabel distingue alimentaire et non alimentaire', () => {
    expect(rayonFromLabel('Shampooing doux 250 ml')?.rayon).toBe('hygiene_beaute');
    expect(rayonFromLabel('Saumon fumé 4 tranches')?.rayon).toBe('poissonnerie');
    expect(rayonFromLabel('Crème fraîche épaisse 20 cl')?.rayon).toBe('cremerie');
  });
});
