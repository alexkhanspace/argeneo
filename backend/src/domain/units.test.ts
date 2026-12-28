import { describe, expect, it } from 'vitest';
import {
  convertBase,
  costOfQuantity,
  defaultGramsPerPiece,
  formatBaseQuantity,
  ingredientKey,
  normalizeUnit,
  packagesFor,
  parseFrNumber,
  scaleQuantity,
  toBase,
} from './units';

describe('normalizeUnit', () => {
  it('reconnaît les écritures courantes', () => {
    expect(normalizeUnit('grammes')).toBe('g');
    expect(normalizeUnit('Kg')).toBe('kg');
    expect(normalizeUnit('c. à soupe')).toBe('cas');
    expect(normalizeUnit('cuillère à café')).toBe('cac');
    expect(normalizeUnit('cl')).toBe('cl');
    expect(normalizeUnit('Litres')).toBe('l');
    expect(normalizeUnit('pièces')).toBe('piece');
    expect(normalizeUnit('gousses')).toBe('gousse');
    expect(normalizeUnit('boîte')).toBe('boite');
    expect(normalizeUnit('truc')).toBeNull();
    expect(normalizeUnit(null)).toBeNull();
  });
});

describe('toBase / convertBase', () => {
  it('convertit vers les unités de base', () => {
    expect(toBase(1.5, 'kg')).toEqual({ qty: 1500, unit: 'g' });
    expect(toBase(20, 'cl')).toEqual({ qty: 200, unit: 'ml' });
    expect(toBase(2, 'cas')).toEqual({ qty: 30, unit: 'ml' });
    expect(toBase(3, null)).toEqual({ qty: 3, unit: 'piece' });
    expect(toBase(null, 'g')).toBeNull();
  });
  it('g <-> ml à densité 1, pièce via poids moyen', () => {
    expect(convertBase(200, 'ml', 'g')).toBe(200);
    expect(convertBase(2, 'piece', 'g', 100)).toBe(200);
    expect(convertBase(300, 'g', 'piece', 150)).toBe(2);
    expect(convertBase(2, 'piece', 'g')).toBeNull();
  });
});

describe('coûts et conditionnements', () => {
  const penne = { priceCents: 89, packQty: 500, packUnit: 'g' as const };
  it('coût proportionnel', () => {
    expect(costOfQuantity({ qty: 250, unit: 'g' }, penne)).toBe(45);
    expect(costOfQuantity({ qty: 2, unit: 'piece' }, penne)).toBeNull();
    expect(costOfQuantity({ qty: 2, unit: 'piece' }, { priceCents: 199, packQty: 1000, packUnit: 'g' }, 100)).toBe(40);
  });
  it('nombre de paquets avec tolérance', () => {
    expect(packagesFor({ qty: 250, unit: 'g' }, penne)).toBe(1);
    expect(packagesFor({ qty: 520, unit: 'g' }, penne)).toBe(1);
    expect(packagesFor({ qty: 600, unit: 'g' }, penne)).toBe(2);
    expect(packagesFor({ qty: 1000, unit: 'g' }, penne)).toBe(2);
    expect(packagesFor({ qty: 7, unit: 'piece' }, { priceCents: 300, packQty: 6, packUnit: 'piece' })).toBe(2);
    expect(packagesFor({ qty: 6, unit: 'piece' }, { priceCents: 300, packQty: 6, packUnit: 'piece' })).toBe(1);
  });
});

describe('divers', () => {
  it('parseFrNumber', () => {
    expect(parseFrNumber('1,5')).toBe(1.5);
    expect(parseFrNumber('1/2')).toBe(0.5);
    expect(parseFrNumber('½')).toBe(0.5);
    expect(parseFrNumber('2 1/2')).toBe(2.5);
    expect(parseFrNumber('abc')).toBeNull();
  });
  it('scaleQuantity', () => {
    expect(scaleQuantity(200, 4, 2)).toBe(100);
    expect(scaleQuantity(null, 4, 2)).toBeNull();
  });
  it('formatBaseQuantity', () => {
    expect(formatBaseQuantity(1500, 'g')).toBe('1,5 kg');
    expect(formatBaseQuantity(250, 'g')).toBe('250 g');
    expect(formatBaseQuantity(250, 'ml')).toBe('25 cl');
    expect(formatBaseQuantity(1000, 'ml')).toBe('1 L');
    expect(formatBaseQuantity(3, 'piece')).toBe('3');
  });
  it('ingredientKey', () => {
    expect(ingredientKey('Pommes de terre')).toBe('pomme de terre');
    expect(ingredientKey('des Oignons')).toBe('oignon');
    expect(ingredientKey("Gousses d'ail")).toBe("gousse d'ail");
    expect(ingredientKey('Crème fraîche (épaisse)')).toBe('creme fraiche');
    expect(ingredientKey('Riz')).toBe('riz');
    expect(ingredientKey('Noix')).toBe('noix');
    expect(ingredientKey('Poireaux')).toBe('poireau');
    expect(ingredientKey('Œufs')).toBe('oeuf');
    expect(ingredientKey('bœuf haché')).toBe('boeuf hache');
  });
  it('defaultGramsPerPiece', () => {
    expect(defaultGramsPerPiece('oignon')).toBe(100);
    expect(defaultGramsPerPiece('oeuf')).toBe(60);
    expect(defaultGramsPerPiece('pomme de terre')).toBe(150);
    expect(defaultGramsPerPiece('xyz')).toBeNull();
  });
});
