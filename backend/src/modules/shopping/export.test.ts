import { describe, expect, it } from 'vitest';
import type { ProductSummary, ShoppingItemDto, ShoppingListDetail } from '@shared/api-types';
import { articleLabel, csvField, exportFilename, shoppingListToCsv, shoppingListToText, weekRangeFr } from './export';

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

const product = (label: string): ProductSummary => ({
  id: 1,
  ean: '3000',
  label,
  labelLong: null,
  rayon: 'epicerie_salee',
  isFood: true,
  imageUrl: null,
  priceCents: 129,
  priceSource: 'drive',
  packQty: 500,
  packUnit: 'g',
  packCount: 1,
  unitPriceCents: 258,
  unitPriceUnit: 'kg',
  available: true,
});

let n = 0;
const item = (p: Partial<ShoppingItemDto> & Pick<ShoppingItemDto, 'label' | 'rayon'>): ShoppingItemDto => ({
  id: `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`,
  product: null,
  ingredientKey: null,
  neededQty: null,
  baseUnit: null,
  quantityText: null,
  packages: 1,
  priceCents: null,
  estimatedCents: null,
  isFood: true,
  source: 'manual',
  usedFor: [],
  checked: false,
  note: null,
  ...p,
});

function list(items: ShoppingItemDto[], extra: Partial<ShoppingListDetail> = {}): ShoppingListDetail {
  const estimated = items.reduce((s, i) => s + (i.estimatedCents ?? 0), 0);
  return {
    id: '11111111-1111-1111-1111-111111111111',
    title: 'Courses de la semaine du 4\u00a0janv.',
    status: 'active',
    weekStartDate: '2027-01-04',
    itemCount: items.length,
    checkedCount: items.filter((i) => i.checked).length,
    estimatedCents: estimated,
    createdAt: '2026-12-28T09:00:00.000Z',
    completedAt: null,
    items,
    byRayon: [],
    budgetCents: 9000,
    foodEstimatedCents: items.filter((i) => i.isFood).reduce((s, i) => s + (i.estimatedCents ?? 0), 0),
    nonFoodEstimatedCents: items.filter((i) => !i.isFood).reduce((s, i) => s + (i.estimatedCents ?? 0), 0),
    unpricedCount: items.filter((i) => i.estimatedCents == null).length,
    ...extra,
  };
}

const SAMPLE = list([
  item({ label: 'Lessive', rayon: 'entretien', isFood: false, priceCents: 899, estimatedCents: 899 }),
  item({ label: 'Penne', rayon: 'epicerie_salee', product: product('PENNE RIGATE 500G'), quantityText: '2\u00a0paquets · 750\u00a0g nécessaires', packages: 2, priceCents: 129, estimatedCents: 258, source: 'menu' }),
  item({ label: 'Carottes', rayon: 'fruits_legumes', checked: true, packages: 2 }),
  item({ label: 'PENNE RIGATE 500G', rayon: 'epicerie_salee', product: product('PENNE RIGATE 500G'), priceCents: 129, estimatedCents: 129, note: 'pour le pique-nique' }),
]);

describe('export texte', () => {
  it('groupe par rayon dans l’ordre de parcours, avec cases, quantités et prix', () => {
    const text = plain(shoppingListToText(SAMPLE));
    expect(text.split('\n')).toEqual([
      '🛒 Courses de la semaine du 4 janv.',
      'Menu de la semaine du 4 au 10 janvier · 4 articles · 12,86 € estimés',
      '',
      '🥕 Fruits & légumes',
      '☑ Carottes — × 2',
      '',
      '🍝 Épicerie salée',
      '☐ Penne [PENNE RIGATE 500G] — 2 paquets · 750 g nécessaires — 2,58 €',
      '☐ PENNE RIGATE 500G — 1,29 € · pour le pique-nique',
      '',
      '🧽 Entretien',
      '☐ Lessive — 8,99 €',
      '',
      'Total estimé : 12,86 € (alimentaire : 3,87 € · non alimentaire : 8,99 €)',
      '1 article sans prix (non compté)',
      'Budget de la semaine : 90 €',
      'Déjà dans le caddie : 1 sur 4',
      '',
      '— Liste préparée avec Kourses',
      '',
    ]);
  });

  it('liste vide et liste sans semaine', () => {
    const text = plain(shoppingListToText(list([], { weekStartDate: null, title: 'Courses du 28 déc.', budgetCents: null })));
    expect(text).toContain('🛒 Courses du 28 déc.\n0 article\n\nLa liste est vide.');
    expect(text).not.toContain('Total estimé');
  });

  it('plage de semaine et nom de fichier', () => {
    expect(plain(weekRangeFr('2027-01-04'))).toBe('du 4 au 10 janvier');
    expect(plain(weekRangeFr('2026-12-28'))).toBe('du 28 décembre au 3 janvier');
    expect(plain(weekRangeFr('2027-02-22'))).toBe('du 22 au 28 février');
    expect(plain(weekRangeFr('2027-03-01'))).toBe('du 1er au 7 mars');
    expect(exportFilename(SAMPLE, 'txt')).toBe('kourses-courses-2027-01-04.txt');
    expect(exportFilename({ weekStartDate: null, createdAt: '2026-12-28T23:30:00.000Z' }, 'csv')).toBe('kourses-courses-2026-12-29.csv');
  });
});

describe('libellé exporté', () => {
  it('ajoute le produit entre crochets, sauf produit personnel au libellé équivalent', () => {
    const custom = { ...product('Ail (3 têtes, 150 g)'), custom: true };
    expect(articleLabel({ label: 'Ail', product: custom })).toBe('Ail (3 têtes, 150 g)');
    expect(articleLabel({ label: 'Courgette', product: { ...product('Courgettes (1 kg)'), custom: true } })).toBe('Courgettes (1 kg)');
    expect(articleLabel({ label: 'Salade verte', product: { ...product('Salade laitue (pièce)'), custom: true } })).toBe('Salade verte [Salade laitue (pièce)]');
    expect(articleLabel({ label: 'Penne', product: product('PENNE RIGATE 500G') })).toBe('Penne [PENNE RIGATE 500G]');
    expect(articleLabel({ label: 'Lessive', product: product('LESSIVE') })).toBe('Lessive');
    expect(articleLabel({ label: 'Ampoules', product: null })).toBe('Ampoules');
  });
});

describe('export CSV', () => {
  it('« ; », BOM, CRLF, montants à la française, échappement', () => {
    const csv = shoppingListToCsv(SAMPLE);
    expect(csv.startsWith('\ufeffrayon;article;quantité;paquets;prix unitaire;total;coché\r\n')).toBe(true);
    const rows = csv.slice(1).split('\r\n');
    expect(rows).toEqual([
      'rayon;article;quantité;paquets;prix unitaire;total;coché',
      'Fruits & légumes;Carottes;;2;;;oui',
      'Épicerie salée;Penne [PENNE RIGATE 500G];2 paquets · 750 g nécessaires;2;1,29;2,58;non',
      'Épicerie salée;PENNE RIGATE 500G;;1;1,29;1,29;non',
      'Entretien;Lessive;;1;8,99;8,99;non',
      '',
    ]);
    expect(csvField('a;b')).toBe('"a;b"');
    expect(csvField('dit "oui"')).toBe('"dit ""oui"""');
    expect(csvField('ligne\nsuivante')).toBe('"ligne\nsuivante"');
    expect(csvField(null)).toBe('');
  });
});
