import { describe, expect, it } from 'vitest';
import {
  addMonths,
  findDateInText,
  findDatesInText,
  foldAligned,
  inferYear,
  longDateFr,
  nextDayOfMonth,
  nextWeekday,
  parseSmallNumberFr,
  resolveFrenchDate,
  upcomingCalendar,
} from './dates';

// Lundi 28 décembre 2026 : passage d'année en vue.
const MON = '2026-12-28';

describe('resolveFrenchDate — dates relatives (lundi 28 décembre 2026)', () => {
  const cases: [string, string | null][] = [
    // jour du mois
    ['le 5', '2027-01-05'],
    ['le 28', '2026-12-28'],
    ['le 31', '2026-12-31'],
    ['le 1er', '2027-01-01'],
    ['le premier', '2027-01-01'],
    ['le cinq', '2027-01-05'],
    ['le vingt-deux', '2027-01-22'],
    ['le 5 du mois prochain', '2027-01-05'],
    ['mardi 5', '2027-01-05'],
    ['le mardi 5', '2027-01-05'],
    // jours de la semaine : le prochain, jamais aujourd'hui
    ['mardi', '2026-12-29'],
    ['jeudi', '2026-12-31'],
    ['vendredi', '2027-01-01'],
    ['dimanche', '2027-01-03'],
    ['lundi', '2027-01-04'],
    ['lundi prochain', '2027-01-04'],
    ['ce lundi', '2026-12-28'],
    ['mardi en huit', '2027-01-05'],
    ['jeudi soir', '2026-12-31'],
    // relatifs
    ["aujourd'hui", '2026-12-28'],
    ['aujourd’hui', '2026-12-28'],
    ['ce soir', '2026-12-28'],
    ['demain', '2026-12-29'],
    ['après-demain', '2026-12-30'],
    ['apres demain', '2026-12-30'],
    ['hier', '2026-12-27'],
    ['avant-hier', '2026-12-26'],
    ['dans 3 jours', '2026-12-31'],
    ['dans trois jours', '2026-12-31'],
    ['dans 4 jours', '2027-01-01'],
    ["d'ici 10 jours", '2027-01-07'],
    ['dans une semaine', '2027-01-04'],
    ['dans huit jours', '2027-01-04'],
    ['dans quinze jours', '2027-01-11'],
    ['dans 2 semaines', '2027-01-11'],
    ['dans un mois', '2027-01-28'],
    ['J+2', '2026-12-30'],
    // fins de période
    ['fin de semaine', '2027-01-03'],
    ['fin de la semaine', '2027-01-03'],
    ["d'ici la fin de la semaine", '2027-01-03'],
    ['fin de semaine prochaine', '2027-01-10'],
    ['ce week-end', '2027-01-02'],
    ['le weekend', '2027-01-02'],
    ['semaine prochaine', '2027-01-04'],
    ['fin du mois', '2026-12-31'],
    ['fin du mois prochain', '2027-01-31'],
    ['début du mois prochain', '2027-01-01'],
    // jour + mois, année déduite (décembre → janvier)
    ['5 janvier', '2027-01-05'],
    ['le 5 janvier', '2027-01-05'],
    ['5 janv.', '2027-01-05'],
    ['1er février', '2027-02-01'],
    ['le cinq janvier', '2027-01-05'],
    ['20 décembre', '2026-12-20'],
    ['31 décembre', '2026-12-31'],
    ['15 mars 2028', '2028-03-15'],
    ['fin janvier', '2027-01-31'],
    ['mi-janvier', '2027-01-15'],
    ['début février', '2027-02-01'],
    ['fin du mois de février', '2027-02-28'],
    // numériques jour/mois
    ['05/01', '2027-01-05'],
    ['5/1', '2027-01-05'],
    ['05.01', '2027-01-05'],
    ['DLC 05/01', '2027-01-05'],
    ['DLC : 05/01', '2027-01-05'],
    ['le 05/01/2027', '2027-01-05'],
    ['05/01/27', '2027-01-05'],
    ['20/12', '2026-12-20'],
    ['2027-01-10', '2027-01-10'],
    // DDM au mois
    ['12/2027', '2027-12-31'],
    ['DDM 02/2028', '2028-02-29'],
    ['décembre 2028', '2028-12-31'],
    // formules de péremption autour de la date
    ['à consommer avant mardi', '2026-12-29'],
    ["à consommer jusqu'au 3 janvier", '2027-01-03'],
    ['périme le 5', '2027-01-05'],
    ['avant le 2', '2027-01-02'],
    ['pour demain', '2026-12-29'],
    // non compris : rien n'est deviné
    ['bientôt', null],
    ["n'importe quoi", null],
    ['le 5 et le 6', null],
    ['1/2', null],
    ['31/02', null],
    ['le 32', null],
    ['', null],
    ['mardi et jeudi', null],
    ['yaourts le 5', null],
  ];
  it.each(cases)('« %s » -> %s', (expr, expected) => {
    expect(resolveFrenchDate(expr, MON)).toBe(expected);
  });
});

describe('resolveFrenchDate — autres jours de référence', () => {
  it('« le 5 » le 5 du mois = aujourd’hui ; le 6 = mois suivant', () => {
    expect(resolveFrenchDate('le 5', '2027-01-05')).toBe('2027-01-05');
    expect(resolveFrenchDate('le 5', '2027-01-06')).toBe('2027-02-05');
  });

  it('« le 31 » saute les mois trop courts', () => {
    expect(resolveFrenchDate('le 31', '2027-02-10')).toBe('2027-03-31');
    expect(resolveFrenchDate('le 30', '2027-01-31')).toBe('2027-03-30');
  });

  it('jour de la semaine identique à aujourd’hui : la semaine suivante', () => {
    expect(resolveFrenchDate('mercredi', '2026-12-30')).toBe('2027-01-06');
    expect(resolveFrenchDate('ce mercredi', '2026-12-30')).toBe('2026-12-30');
  });

  it('week-end et fin de semaine un samedi / un dimanche', () => {
    expect(resolveFrenchDate('ce week-end', '2027-01-02')).toBe('2027-01-02');
    expect(resolveFrenchDate('ce week-end', '2027-01-03')).toBe('2027-01-03');
    expect(resolveFrenchDate('le week-end prochain', '2027-01-02')).toBe('2027-01-09');
    expect(resolveFrenchDate('fin de semaine', '2027-01-03')).toBe('2027-01-03');
    expect(resolveFrenchDate('fin de semaine', '2027-01-02')).toBe('2027-01-03');
  });

  it('début janvier : « 28 décembre » est l’an passé (produit périmé)', () => {
    expect(resolveFrenchDate('28 décembre', '2027-01-03')).toBe('2026-12-28');
    expect(resolveFrenchDate('28/12', '2027-01-03')).toBe('2026-12-28');
    expect(resolveFrenchDate('5 janvier', '2027-01-03')).toBe('2027-01-05');
  });

  it('fin d’année : « 3 janvier » est l’an prochain, « 1er décembre » reste passé', () => {
    expect(resolveFrenchDate('3 janvier', '2026-12-31')).toBe('2027-01-03');
    expect(resolveFrenchDate('1er décembre', '2026-12-31')).toBe('2026-12-01');
    expect(resolveFrenchDate('fin du mois', '2026-12-31')).toBe('2026-12-31');
    expect(resolveFrenchDate('début du mois prochain', '2026-12-31')).toBe('2027-01-01');
  });

  it('années bissextiles et fins de mois', () => {
    expect(resolveFrenchDate('fin février', '2028-02-10')).toBe('2028-02-29');
    expect(resolveFrenchDate('29 février', '2028-02-10')).toBe('2028-02-29');
    expect(resolveFrenchDate('dans un mois', '2027-01-31')).toBe('2027-02-28');
  });

  it('jour de référence invalide : null', () => {
    expect(resolveFrenchDate('demain', '2026-13-01')).toBeNull();
  });
});

describe('findDatesInText', () => {
  it('trouve chaque date avec sa position dans le texte d’origine', () => {
    const text = 'Les yaourts périment le 5, le poulet à consommer avant mardi, le jambon jeudi';
    const found = findDatesInText(text, MON);
    expect(found.map((f) => [f.text, f.date])).toEqual([
      ['le 5', '2027-01-05'],
      ['mardi', '2026-12-29'],
      ['jeudi', '2026-12-31'],
    ]);
    for (const f of found) expect(text.slice(f.start, f.end)).toBe(f.text);
  });

  it('garde l’expression la plus longue (« le 5 janvier 2027 » plutôt que « le 5 »)', () => {
    expect(findDateInText('lait le 5 janvier 2027', MON)).toMatchObject({ text: 'le 5 janvier 2027', date: '2027-01-05' });
  });

  it('ne confond pas les quantités avec des dates', () => {
    expect(findDateInText('1/2 litre de lait', MON)).toBeNull();
    expect(findDateInText('1.5 kg de pommes', MON)).toBeNull();
    expect(findDateInText('le 2 kg de farine', MON)).toBeNull();
    expect(findDateInText('6 yaourts', MON)).toBeNull();
    expect(findDateInText('dans 2-3 jours', MON)?.text).not.toBe('2-3');
  });

  it('positions justes malgré les accents et apostrophes typographiques', () => {
    const text = 'Crème fraîche à consommer jusqu’au 3 janvier';
    const f = findDateInText(text, MON)!;
    expect(text.slice(f.start, f.end)).toBe('jusqu’au 3 janvier');
    expect(f.date).toBe('2027-01-03');
  });
});

describe('outils de calendrier', () => {
  it('foldAligned conserve la longueur', () => {
    const s = 'Œufs à la crème fraîche — l’été ! 🍓';
    expect(foldAligned(s)).toHaveLength(s.length);
    expect(foldAligned('Éclair À LA CRÈME')).toBe('eclair a la creme');
  });

  it('nombres en lettres', () => {
    expect(parseSmallNumberFr('cinq')).toBe(5);
    expect(parseSmallNumberFr('vingt et un')).toBe(21);
    expect(parseSmallNumberFr('trente-et-un')).toBe(31);
    expect(parseSmallNumberFr('dix-sept')).toBe(17);
    expect(parseSmallNumberFr('1er')).toBe(1);
    expect(parseSmallNumberFr('dix-deux')).toBeNull();
    expect(parseSmallNumberFr('beaucoup')).toBeNull();
  });

  it('nextWeekday, nextDayOfMonth, addMonths, inferYear', () => {
    expect(nextWeekday(MON, 1)).toBe('2027-01-04');
    expect(nextWeekday(MON, 2)).toBe('2026-12-29');
    expect(nextDayOfMonth(MON, 28)).toBe('2026-12-28');
    expect(nextDayOfMonth(MON, 27)).toBe('2027-01-27');
    expect(nextDayOfMonth(MON, 0)).toBeNull();
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2026-12-15', 2)).toBe('2027-02-15');
    expect(inferYear(MON, 1, 5)).toBe('2027-01-05');
    expect(inferYear(MON, 11, 15)).toBe('2026-11-15');
    expect(inferYear(MON, 10, 1)).toBe('2027-10-01');
  });

  it('calendrier des 14 prochains jours (prompt Gemini)', () => {
    const cal = upcomingCalendar(MON, 14);
    expect(cal).toHaveLength(15);
    expect(cal[0]).toEqual({ date: MON, label: 'lundi 28 décembre 2026' });
    expect(cal[4]).toEqual({ date: '2027-01-01', label: 'vendredi 1er janvier 2027' });
    expect(cal[14].date).toBe('2027-01-11');
    expect(longDateFr('2027-01-05')).toBe('mardi 5 janvier 2027');
  });
});
