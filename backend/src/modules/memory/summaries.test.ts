import { describe, expect, it } from 'vitest';
import { EVENT_TYPES } from './schemas';
import { agreeFr, dateRangeFr, deFr, formatIntFr, guessGenderNumberFr, listFr, mealWhenFr, NBSP, normalizeTextFr, weekLabelFr } from './format';
import { emptyLookups, summarizeEvent, type SummaryLookups } from './summaries';

/** Écrit les attentes lisiblement : « : » et guillemets avec espaces insécables. */
function fr(s: string): string {
  return s.replace(/ ([:;!?])/g, `${NBSP}$1`).replace(/« /g, `«${NBSP}`).replace(/ »/g, `${NBSP}»`);
}

/** Mardi 29 décembre 2026, 20 h à Paris. */
const TUESDAY_EVENING = '2026-12-29T19:00:00.000Z';
/** Jeudi 31 décembre 2026, 21 h à Paris. */
const THURSDAY_EVENING = '2026-12-31T20:00:00.000Z';
/** Samedi 2 janvier 2027, 11 h à Paris. */
const SATURDAY = '2027-01-02T10:00:00.000Z';

function sum(type: string, payload: Record<string, unknown>, createdAt = TUESDAY_EVENING, lk?: SummaryLookups): string {
  return summarizeEvent({ type, payload, createdAt }, lk);
}

describe('format — rédaction française', () => {
  it('accorde les participes avec le titre du plat', () => {
    expect(agreeFr('Lasagnes', 'cuisiné')).toBe('cuisinées');
    expect(agreeFr('Poulet rôti', 'cuisiné')).toBe('cuisiné');
    expect(agreeFr('Quiche lorraine', 'cuisiné')).toBe('cuisinée');
    expect(agreeFr('Légumes rôtis', 'cuisiné')).toBe('cuisinés');
    expect(agreeFr('Hachis parmentier', 'cuisiné')).toBe('cuisiné');
    expect(agreeFr('Couscous royal', 'non cuisiné')).toBe('non cuisiné');
    expect(agreeFr('Pizza maison', 'reporté')).toBe('reportée');
    expect(agreeFr('Spaghettis bolognaise', 'déplacé')).toBe('déplacés');
    expect(agreeFr('Crumble aux pommes', 'cuisiné')).toBe('cuisiné');
    expect(agreeFr('La blanquette de veau', 'cuisiné')).toBe('cuisinée');
    expect(agreeFr('Les crêpes de mamie', 'cuisiné')).toBe('cuisinées');
    expect(agreeFr('Repas', 'non cuisiné')).toBe('non cuisiné');
    expect(agreeFr(null, 'cuisiné')).toBe('cuisiné');
    expect(guessGenderNumberFr('🍝 Pâtes carbonara')).toEqual({ feminine: true, plural: true });
  });

  it('formate dates, périodes et listes', () => {
    expect(dateRangeFr('2027-01-02', '2027-01-05', '2026-12-28')).toBe('du 2 au 5 janv.');
    expect(dateRangeFr('2026-12-30', '2027-01-02', '2026-12-28')).toBe('du 30 déc. au 2 janv.');
    expect(dateRangeFr('2027-01-01', '2027-01-01', '2026-12-28')).toBe('le 1er janv.');
    expect(dateRangeFr('2025-01-02', '2025-01-05', '2026-12-28')).toBe('du 2 au 5 janv. 2025');
    expect(dateRangeFr('2024-12-30', '2025-01-02', '2026-12-28')).toBe('du 30 déc. 2024 au 2 janv. 2025');
    expect(weekLabelFr('2027-01-04', '2027-01-02')).toBe('semaine du 4 au 10 janv.');
    expect(mealWhenFr('2026-12-29', 'dinner', '2026-12-29')).toBe('mardi soir');
    expect(mealWhenFr('2027-01-12', 'lunch', '2026-12-29')).toBe('mardi 12 janv. midi');
    expect(listFr(['Léa', 'Paul', 'Zoé'])).toBe('Léa, Paul et Zoé');
    expect(deFr('Antoine')).toBe("d'Antoine");
    expect(deFr('beurre')).toBe('de beurre');
    expect(deFr('huile')).toBe("d'huile");
    expect(formatIntFr(12900)).toBe('12\u202f900');
    expect(normalizeTextFr("  L'été, c'est « BARBECUE » !")).toBe('l ete c est barbecue');
  });
});

describe('summarizeEvent — une phrase française par type', () => {
  it('meal_cooked', () => {
    expect(sum('meal_cooked', { mealId: 'x', title: 'Lasagnes', date: '2026-12-29', slot: 'dinner', cooked: true })).toBe('Lasagnes cuisinées mardi soir');
    expect(sum('meal_cooked', { title: 'Poulet rôti', date: '2026-12-29', slot: 'lunch' })).toBe('Poulet rôti cuisiné mardi midi');
    expect(sum('meal_cooked', { title: 'Lasagnes', date: '2026-12-29', slot: 'dinner', cooked: false })).toBe('Lasagnes (mardi soir) de nouveau prévues');
  });

  it('meal_skipped (reporté, annulé)', () => {
    expect(
      sum('meal_skipped', { date: '2026-12-31', slot: 'lunch', reason: 'Pas eu le temps', action: 'postpone', targetDate: '2027-01-01', targetSlot: 'lunch' }, THURSDAY_EVENING),
    ).toBe('Repas de jeudi midi non cuisiné (pas eu le temps) — reporté à vendredi');
    expect(
      sum('meal_skipped', { title: 'Lasagnes', date: '2026-12-31', slot: 'dinner', action: 'postpone', targetDate: '2027-01-01', targetSlot: 'lunch' }, THURSDAY_EVENING),
    ).toBe('Lasagnes de jeudi soir non cuisinées — reportées à vendredi midi');
    expect(sum('meal_skipped', { title: 'Gratin dauphinois', date: '2026-12-31', slot: 'dinner', action: 'cancel', pantryItemsCreated: 3 }, THURSDAY_EVENING)).toBe(
      'Gratin dauphinois de jeudi soir non cuisiné — annulé, 3 produits mis au placard',
    );
  });

  it('meal_moved', () => {
    expect(
      sum('meal_moved', { title: 'Quiche lorraine', fromDate: '2026-12-29', fromSlot: 'dinner', toDate: '2026-12-31', toSlot: 'dinner', swappedWithTitle: 'Lasagnes' }),
    ).toBe('Quiche lorraine déplacée de mardi soir à jeudi soir (échange avec Lasagnes)');
  });

  it('meal_feedback', () => {
    expect(sum('meal_feedback', { title: 'Lasagnes', rating: 4, personName: 'Léa', comment: 'Les enfants ont adoré' })).toBe(
      fr('Avis de Léa sur Lasagnes : adoré, à refaire souvent — « Les enfants ont adoré »'),
    );
    expect(sum('meal_feedback', { title: 'Soupe de potiron', rating: 1 })).toBe(fr('Avis sur Soupe de potiron : pas aimé'));
  });

  it('menu_generated', () => {
    expect(sum('menu_generated', { weekStart: '2027-01-04', generatedBy: 'gemini', mealCount: 12 }, SATURDAY)).toBe("Menu de la semaine du 4 au 10 janv. généré par l'IA (12 repas)");
    expect(sum('menu_generated', { weekStart: '2027-01-04', generatedBy: 'heuristic', partial: true, regeneratedCount: 2 }, SATURDAY)).toBe(
      '2 repas régénérés automatiquement (semaine du 4 au 10 janv.)',
    );
  });

  it('recipe_created / recipe_updated', () => {
    expect(sum('recipe_created', { recipeId: 'r', title: 'Chili con carne', origin: 'gemini' })).toBe(fr("Nouvelle recette suggérée par l'IA : Chili con carne"));
    expect(sum('recipe_created', { title: 'Gratin de la grand-mère', origin: 'family', via: 'voice' })).toBe(fr('Nouvelle recette : Gratin de la grand-mère (dictée au micro)'));
    expect(sum('recipe_created', { count: 16, starterPack: true })).toBe('16 recettes ajoutées (pack de démarrage)');
    expect(sum('recipe_updated', { title: 'Chili con carne', archived: true })).toBe(fr('Recette archivée : Chili con carne'));
    expect(sum('recipe_updated', { title: 'Chili con carne', archived: false })).toBe(fr('Recette restaurée : Chili con carne'));
    expect(sum('recipe_updated', { title: 'Chili con carne', image: 'generated' })).toBe('Photo générée pour Chili con carne');
    expect(sum('recipe_updated', { title: 'Chili con carne' })).toBe(fr('Recette modifiée : Chili con carne'));
  });

  it('list_generated / list_completed / item_missing', () => {
    expect(sum('list_generated', { weekStart: '2027-01-04', itemCount: 32, estimatedCents: 8740 }, SATURDAY)).toBe(
      fr('Liste de courses générée pour la semaine du 4 au 10 janv. : 32 articles, 87,40\u00a0€ estimés'),
    );
    expect(sum('list_completed', { actualTotalCents: 8740 })).toBe(fr('Liste de courses terminée : 87,40\u00a0€'));
    expect(sum('list_completed', { estimatedCents: 8510, checkedCount: 23 })).toBe(fr('Liste de courses terminée : 85,10\u00a0€ estimés (23 articles cochés)'));
    expect(sum('item_missing', { label: 'Beurre' })).toBe(fr('Manque signalé : beurre'));
    expect(sum('item_missing', { items: [{ label: 'LAIT DEMI ECREME' }, { label: 'Crème fraîche' }] })).toBe(fr('Manques signalés : lait demi ecreme et crème fraîche'));
  });

  it('pantry_added / pantry_used / pantry_thrown', () => {
    expect(sum('pantry_added', { count: 3 })).toBe('3 produits ajoutés au placard');
    expect(sum('pantry_added', { items: [{ label: 'Yaourts' }, { label: 'Jambon' }, { label: 'Poulet' }] })).toBe(fr('3 produits ajoutés au placard : yaourts, jambon et poulet'));
    expect(sum('pantry_added', { count: 2, via: 'skipped_meal' })).toBe('2 produits ajoutés au placard (repas annulé)');
    expect(sum('pantry_added', { label: 'Lait', location: 'frigo' })).toBe(fr('Ajouté au frigo : lait'));
    expect(sum('pantry_used', { label: 'Yaourts nature' })).toBe(fr('Produit du placard utilisé : yaourts nature'));
    expect(sum('pantry_thrown', { label: 'Jambon', expiryDate: '2026-12-20' })).toBe(fr('Produit jeté : jambon (date dépassée)'));
    expect(sum('pantry_thrown', { count: 2 })).toBe('2 produits jetés');
  });

  it('absence_added', () => {
    expect(sum('absence_added', { personNames: ['Léa'], startDate: '2027-01-02', endDate: '2027-01-05' })).toBe('Absence de Léa du 2 au 5 janv.');
    expect(sum('absence_added', { personNames: ['Antoine', 'Léa'], startDate: '2026-12-31', endDate: '2026-12-31', slots: ['lunch'] })).toBe(
      "Absence d'Antoine et Léa le 31 déc. (midi)",
    );
  });

  it('voice_command / memory_added / expense_added / catalog_imported', () => {
    expect(sum('voice_command', { transcript: "Il n'y a plus de lait", status: 'confirmed', actions: [{ type: 'report_missing' }] })).toBe(
      fr("Commande vocale : « Il n'y a plus de lait » — 1 action effectuée"),
    );
    expect(sum('voice_command', { transcript: 'Ajoute du pain', status: 'rejected' })).toBe(fr('Commande vocale annulée : « Ajoute du pain »'));
    expect(sum('memory_added', { text: 'Léa ne mange pas de champignons', source: 'user' })).toBe(fr('Retenu : « Léa ne mange pas de champignons »'));
    expect(sum('memory_added', { text: fr('La recette « Lasagnes » plaît beaucoup'), source: 'system' })).toBe(
      fr('Suggestion retenue : « La recette “Lasagnes” plaît beaucoup »'),
    );
    expect(sum('memory_added', { text: 'Le vendredi, c’est pizza', source: 'voice' })).toBe(fr('Retenu à la voix : « Le vendredi, c’est pizza »'));
    expect(sum('expense_added', { amountCents: 8740, store: 'Leclerc', date: '2026-12-26' })).toBe('Dépense de 87,40\u00a0€ chez Leclerc (ticket du 26 déc.)');
    expect(sum('expense_added', { amountCents: 1250, store: 'Marché', date: '2026-12-29' })).toBe('Dépense de 12,50\u00a0€ chez Marché');
    expect(sum('catalog_imported', { source: 'drive', rowsImported: 12900 })).toBe(fr('Catalogue drive importé : 12\u202f900 produits'));
    expect(sum('catalog_imported', { source: 'magasin', rowsImported: 190000, newProducts: 120, priceChanges: 1 })).toBe(
      fr('Catalogue magasin importé : 190\u202f000 produits (120 nouveaux, 1 prix modifié)'),
    );
  });

  it('comprend les charges utiles réelles des modules semaine, placard, voix et recettes', () => {
    // weeks/planner.ts
    expect(
      sum('menu_generated', { weekStart: '2027-01-04', generatedBy: 'heuristic', mealCount: 14, mealIds: null, corrected: 0, newRecipes: ['Curry de lentilles'] }, SATURDAY),
    ).toBe('Menu de la semaine du 4 au 10 janv. généré automatiquement (14 repas, dont 1 nouvelle recette)');
    expect(sum('menu_generated', { weekStart: '2027-01-04', generatedBy: 'gemini', mealCount: 2, mealIds: ['a', 'b'], newRecipes: [] }, SATURDAY)).toBe(
      "2 repas régénérés par l'IA (semaine du 4 au 10 janv.)",
    );
    // weeks/meals.ts
    expect(
      sum(
        'meal_skipped',
        {
          mealId: 'm',
          recipeId: 'r',
          title: 'Lasagnes',
          date: '2026-12-31',
          slot: 'dinner',
          action: 'cancelled',
          reason: 'Pas faim',
          targetMealId: null,
          targetDate: null,
          targetSlot: null,
          displacedMealId: null,
          pantryItems: 4,
        },
        THURSDAY_EVENING,
      ),
    ).toBe('Lasagnes de jeudi soir non cuisinées (pas faim) — annulées, 4 produits mis au placard');
    expect(
      sum('meal_moved', {
        fromMealId: 'a',
        toMealId: 'b',
        title: 'Lasagnes',
        recipeId: 'r',
        from: { date: '2026-12-29', slot: 'dinner' },
        to: { date: '2026-12-31', slot: 'lunch' },
        swappedWith: 'out',
      }),
    ).toBe("Lasagnes déplacées de mardi soir à jeudi midi (échange avec un repas à l'extérieur)");
    expect(sum('meal_moved', { title: 'Lasagnes', from: { date: '2026-12-29', slot: 'dinner' }, to: { date: '2026-12-30', slot: 'dinner' }, swappedWith: 'Quiche lorraine' })).toBe(
      'Lasagnes déplacées de mardi soir à mercredi soir (échange avec Quiche lorraine)',
    );
    expect(sum('memory_added', { text: 'Paul adore les lasagnes', personId: null, source: 'feedback' })).toBe(fr("Retenu d'après un avis : « Paul adore les lasagnes »"));
    // pantry/service.ts
    expect(
      sum('pantry_added', {
        count: 2,
        via: ['voice'],
        items: [
          { pantryItemId: 'a', label: 'Yaourts', expiryDate: '2027-01-05', location: 'frigo' },
          { pantryItemId: 'b', label: 'Poulet', expiryDate: null, location: 'frigo' },
        ],
      }),
    ).toBe(fr('2 produits ajoutés au frigo (à la voix) : yaourts et poulet'));
    expect(
      sum('pantry_added', {
        count: 2,
        via: ['manual', 'voice'],
        items: [
          { label: 'Riz', location: 'placard' },
          { label: 'Glaces', location: 'congelateur' },
        ],
      }),
    ).toBe(fr('2 produits ajoutés au placard : riz et glaces'));
    expect(sum('pantry_thrown', { pantryItemId: 'a', label: 'Crème fraîche', location: 'frigo', expiryDate: '2026-12-27', daysLeft: -2 })).toBe(
      fr('Produit jeté : crème fraîche (date dépassée)'),
    );
    // voice/service.ts
    expect(sum('voice_command', { voiceLogId: 'v', status: 'confirmed', transcript: 'On n’est pas là jeudi soir', actionTypes: ['set_absence'], actionCount: 1 })).toBe(
      fr('Commande vocale : « On n’est pas là jeudi soir » — 1 action effectuée'),
    );
    // recipes/starter.ts
    expect(sum('recipe_created', { title: 'Pack de démarrage (16 recettes)', origin: 'import', starterPack: true, count: 16, recipeIds: [] })).toBe(
      '16 recettes ajoutées (pack de démarrage)',
    );
  });

  it('complète les informations manquantes avec les lookups', () => {
    const lk = emptyLookups();
    lk.meals.set('m1', { date: '2026-12-29', slot: 'dinner', title: 'Tartiflette', skippedReason: 'Rentrés tard', skippedAction: 'postponed' });
    lk.meals.set('m2', { date: '2026-12-30', slot: 'dinner', title: 'Tartiflette', skippedReason: null, skippedAction: null });
    lk.persons.set('p1', 'Léa');
    expect(sum('meal_cooked', { mealId: 'm1' }, TUESDAY_EVENING, lk)).toBe('Tartiflette cuisinée mardi soir');
    expect(sum('meal_skipped', { mealId: 'm1', movedToMealId: 'm2' }, TUESDAY_EVENING, lk)).toBe('Tartiflette de mardi soir non cuisinée (rentrés tard) — reportée à mercredi');
    expect(sum('absence_added', { personIds: ['p1'], startDate: '2026-12-30', endDate: '2026-12-30' }, TUESDAY_EVENING, lk)).toBe('Absence de Léa le 30 déc.');
  });

  it('ne renvoie jamais de phrase vide, même sans charge utile', () => {
    for (const type of [...EVENT_TYPES, 'type_inconnu']) {
      const s = summarizeEvent({ type, payload: {}, createdAt: TUESDAY_EVENING });
      expect(s.length, type).toBeGreaterThan(3);
      expect(s.charAt(0), type).toBe(s.charAt(0).toLocaleUpperCase('fr'));
      expect(s, type).not.toMatch(/undefined|null|NaN/);
    }
    expect(summarizeEvent({ type: 'meal_cooked', payload: null, createdAt: 'pas une date' })).toBe('Repas cuisiné');
  });
});
