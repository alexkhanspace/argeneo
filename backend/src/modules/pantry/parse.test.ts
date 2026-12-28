import { describe, expect, it } from 'vitest';
import { FakeGemini } from '../../services/gemini';
import { calendarPrompt, extractQuantity, guessLocation, normalizeGeminiItems, pantryUnit, parsePantryInput, parsePantryTextRules, splitSegments, tidyLabel } from './parse';

const MON = '2026-12-28';

const brief = (text: string) =>
  parsePantryTextRules(text, MON).map((i) => ({ label: i.label, q: i.quantity ?? null, u: i.unit ?? null, loc: i.location, date: i.expiryDate ?? null, kind: i.expiryKind ?? null }));

describe('parsePantryTextRules — analyseur de repli', () => {
  it('exemple du cahier des charges', () => {
    expect(brief('Les yaourts périment le 5, le poulet à consommer avant mardi, le jambon jeudi')).toEqual([
      { label: 'Yaourts', q: null, u: null, loc: 'frigo', date: '2027-01-05', kind: 'dlc' },
      { label: 'Poulet', q: null, u: null, loc: 'frigo', date: '2026-12-29', kind: 'dlc' },
      { label: 'Jambon', q: null, u: null, loc: 'frigo', date: '2026-12-31', kind: 'dlc' },
    ]);
  });

  it('une ligne par produit, quantités et unités', () => {
    expect(brief('6 yaourts nature DLC 05/01\n500 g de steak haché demain\nun litre de lait dans 3 jours\n2 filets de poulet qui périment après-demain')).toEqual([
      { label: 'Yaourts nature', q: 6, u: 'piece', loc: 'frigo', date: '2027-01-05', kind: 'dlc' },
      { label: 'Steak haché', q: 500, u: 'g', loc: 'frigo', date: '2026-12-29', kind: 'dlc' },
      { label: 'Lait', q: 1, u: 'l', loc: 'frigo', date: '2026-12-31', kind: 'dlc' },
      { label: 'Filets de poulet', q: 2, u: 'piece', loc: 'frigo', date: '2026-12-30', kind: 'dlc' },
    ]);
  });

  it('« et » : une date dite à la fin vaut pour les produits précédents', () => {
    expect(brief('les yaourts et la crème fraîche le 5')).toEqual([
      { label: 'Yaourts', q: null, u: null, loc: 'frigo', date: '2027-01-05', kind: 'dlc' },
      { label: 'Crème fraîche', q: null, u: null, loc: 'frigo', date: '2027-01-05', kind: 'dlc' },
    ]);
    // …mais pas aux produits cités après.
    expect(brief('le poulet mardi et les yaourts').map((i) => i.date)).toEqual(['2026-12-29', null]);
  });

  it('emplacement dit ou deviné, DDM pour l’épicerie sèche', () => {
    expect(brief("deux paquets de jambon au frigo jusqu'au 2 janvier ; un sac de petits pois surgelés fin janvier ; Pâtes DDM 12/2027, riz")).toEqual([
      { label: 'Jambon', q: 2, u: 'sachet', loc: 'frigo', date: '2027-01-02', kind: 'dlc' },
      { label: 'Petits pois surgelés', q: 1, u: 'sachet', loc: 'congelateur', date: '2027-01-31', kind: 'dlc' },
      { label: 'Pâtes', q: null, u: null, loc: 'placard', date: '2027-12-31', kind: 'ddm' },
      { label: 'Riz', q: null, u: null, loc: 'placard', date: null, kind: null },
    ]);
    expect(brief('le reste de bolognaise au congélateur dans 2 mois')[0]).toMatchObject({ label: 'Reste de bolognaise', loc: 'congelateur', date: '2027-02-28' });
  });

  it('emplacement annoncé en tête (« Au congélateur : … ; au placard : … »)', () => {
    expect(brief('Au congélateur : des épinards fin février ; au placard : les pâtes DDM 12/2027')).toEqual([
      { label: 'Épinards', q: null, u: null, loc: 'congelateur', date: '2027-02-28', kind: 'dlc' },
      { label: 'Pâtes', q: null, u: null, loc: 'placard', date: '2027-12-31', kind: 'ddm' },
    ]);
  });

  it('DDM dite explicitement sur un produit frais', () => {
    expect(brief('fromage râpé DDM le 15 janvier')[0]).toMatchObject({ label: 'Fromage râpé', kind: 'ddm', date: '2027-01-15' });
  });

  it('formules courantes retirées du libellé', () => {
    expect(brief('il reste du fromage râpé à finir avant samedi')[0]).toMatchObject({ label: 'Fromage râpé', date: '2027-01-02' });
    expect(brief('le lait expire le 3 janvier')[0]).toMatchObject({ label: 'Lait', date: '2027-01-03' });
    expect(brief('Les œufs périment dans une semaine. Le beurre fin du mois.')).toMatchObject([
      { label: 'Œufs', date: '2027-01-04' },
      { label: 'Beurre', date: '2026-12-31' },
    ]);
    expect(brief('j’ai des lardons qui sont bons jusqu’au 6')[0]).toMatchObject({ label: 'Lardons', date: '2027-01-06' });
  });

  it('virgule décimale et unités collées', () => {
    expect(brief('1,5 kg de pommes de terre, 1L de lait le 31')).toEqual([
      { label: 'Pommes de terre', q: 1.5, u: 'kg', loc: 'placard', date: null, kind: null },
      { label: 'Lait', q: 1, u: 'l', loc: 'frigo', date: '2026-12-31', kind: 'dlc' },
    ]);
  });

  it('ignore les segments sans produit et les textes vides', () => {
    expect(brief('')).toEqual([]);
    expect(brief(' , ; \n ')).toEqual([]);
    expect(brief('le 5')).toEqual([]);
  });

  it('garde l’expression de date comprise (dateText) et une origine manuelle', () => {
    const [item] = parsePantryTextRules('Yaourts le 5', MON);
    expect(item.dateText).toBe('le 5');
    expect(item.addedVia).toBe('manual');
  });
});

describe('briques de l’analyseur', () => {
  it('splitSegments', () => {
    expect(splitSegments('a, b ; c\nd et e. F')).toEqual([['a'], ['b'], ['c'], ['d', 'e'], ['F']]);
    expect(splitSegments('1,5 kg de farine')).toEqual([['1,5 kg de farine']]);
    expect(splitSegments('- lait\n- œufs')).toEqual([['lait'], ['œufs']]);
  });

  it('extractQuantity', () => {
    expect(extractQuantity('6 yaourts')).toEqual({ quantity: 6, unit: 'piece', rest: 'yaourts' });
    expect(extractQuantity('500 g de steak')).toEqual({ quantity: 500, unit: 'g', rest: 'steak' });
    expect(extractQuantity("une boîte d'œufs")).toEqual({ quantity: 1, unit: 'boite', rest: 'œufs' });
    expect(extractQuantity('trois pots de crème')).toEqual({ quantity: 3, unit: 'pot', rest: 'crème' });
    expect(extractQuantity('steak haché x4')).toEqual({ quantity: 4, unit: 'piece', rest: 'steak haché' });
    expect(extractQuantity('lait 2 bouteilles')).toEqual({ quantity: 2, unit: 'boite', rest: 'lait' });
    expect(extractQuantity('jambon')).toEqual({ quantity: null, unit: null, rest: 'jambon' });
  });

  it('pantryUnit', () => {
    expect(pantryUnit('paquets')).toBe('sachet');
    expect(pantryUnit('Briques')).toBe('boite');
    expect(pantryUnit('litre')).toBe('l');
    expect(pantryUnit('filet')).toBeNull();
    expect(pantryUnit('yaourts')).toBeNull();
    expect(pantryUnit(null)).toBeNull();
  });

  it('guessLocation', () => {
    expect(guessLocation('Glace vanille')).toBe('congelateur');
    expect(guessLocation('Haricots verts surgelés')).toBe('congelateur');
    expect(guessLocation('Spaghetti')).toBe('placard');
    expect(guessLocation('Thon en boîte')).toBe('placard');
    expect(guessLocation('Yaourts nature')).toBe('frigo');
    expect(guessLocation('Blancs de poulet')).toBe('frigo');
  });

  it('tidyLabel', () => {
    expect(tidyLabel('  « yaourts  nature » , ')).toBe('Yaourts nature');
    expect(tidyLabel('x'.repeat(300))).toHaveLength(120);
  });

  it('calendarPrompt : aujourd’hui et 14 jours datés', () => {
    const p = calendarPrompt(MON);
    expect(p).toContain("Aujourd'hui : lundi 28 décembre 2026 (2026-12-28).");
    expect(p).toContain('- mardi 29 décembre 2026 = 2026-12-29');
    expect(p).toContain('- vendredi 1er janvier 2027 = 2027-01-01');
    expect(p).toContain('- lundi 11 janvier 2027 = 2027-01-11');
    expect(p.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(14);
  });
});

describe('normalizeGeminiItems', () => {
  it('résout l’expression de date de façon déterministe et nettoie la sortie', () => {
    const items = normalizeGeminiItems(
      {
        items: [
          // Gemini se trompe de date : l'expression « le 5 » fait foi.
          { label: ' yaourts ', quantity: 4, unit: 'pots', location: 'frigo', expiryDate: '2026-01-05', dateText: 'le 5', expiryKind: 'dlc' },
          // Expression non comprise : la date de Gemini (plausible) est gardée.
          { label: 'Poulet', quantity: null, unit: null, location: 'frigo', expiryDate: '2027-01-08', dateText: 'vendredi de la semaine prochaine', expiryKind: null },
          // Date absurde, emplacement inconnu, unité sans quantité.
          { label: 'Spaghetti', quantity: null, unit: 'g', location: 'cave', expiryDate: '1999-01-01', dateText: null, expiryKind: 'xyz' },
          { label: '   ', quantity: 1, unit: null, location: null, expiryDate: null, dateText: null, expiryKind: null },
        ],
      },
      MON,
      'voice',
    );
    expect(items).toEqual([
      { label: 'Yaourts', quantity: 4, unit: 'pot', location: 'frigo', expiryDate: '2027-01-05', expiryKind: 'dlc', dateText: 'le 5', addedVia: 'voice' },
      { label: 'Poulet', quantity: null, unit: null, location: 'frigo', expiryDate: '2027-01-08', expiryKind: 'dlc', dateText: 'vendredi de la semaine prochaine', addedVia: 'voice' },
      { label: 'Spaghetti', quantity: null, unit: null, location: 'placard', expiryDate: null, expiryKind: null, dateText: null, addedVia: 'voice' },
    ]);
  });
});

describe('parsePantryInput', () => {
  it('texte avec Gemini : calendrier dans le prompt, label pantry.parse', async () => {
    const gemini = new FakeGemini().on('pantry.parse', () => ({
      transcript: 'ignoré pour un texte',
      items: [{ label: 'Yaourts', quantity: null, unit: null, location: 'frigo', expiryDate: '2027-01-05', dateText: 'le 5', expiryKind: 'dlc' }],
    }));
    const res = await parsePantryInput({ text: 'Les yaourts périment le 5', today: MON }, { gemini });
    expect(res).toMatchObject({ transcript: 'Les yaourts périment le 5', source: 'gemini', notice: null });
    expect(res.items).toHaveLength(1);
    const call = gemini.calls[0].opts as { parts: string; system: string };
    expect(call.parts).toContain('lundi 28 décembre 2026');
    expect(call.parts).toContain('- lundi 11 janvier 2027 = 2027-01-11');
    expect(call.parts).toContain('Les yaourts périment le 5');
  });

  it('texte : repli à règles si Gemini échoue', async () => {
    const gemini = new FakeGemini(); // aucune réponse prévue -> 503
    const res = await parsePantryInput({ text: 'le jambon jeudi', today: MON }, { gemini });
    expect(res.source).toBe('rules');
    expect(res.notice).toMatch(/analyse simplifiée/);
    expect(res.items).toMatchObject([{ label: 'Jambon', expiryDate: '2026-12-31' }]);
  });

  it('texte vide : 400', async () => {
    await expect(parsePantryInput({ text: '   ', today: MON }, { gemini: new FakeGemini() })).rejects.toMatchObject({ status: 400 });
  });
});
