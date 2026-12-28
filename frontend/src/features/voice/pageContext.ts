import { matchPath, useLocation } from 'react-router-dom';
import type { IsoDate, VoiceContext } from '@shared/api-types';
import { isIsoDate, mondayOf, todayIso } from '@/lib/format';

/** Page courante -> code transmis à l'assistant (`VoiceContext.page`). */
export type VoicePage = 'home' | 'week' | 'shopping' | 'pantry' | 'recipes' | 'recipe' | 'memory' | 'history' | 'household' | 'catalog' | 'settings' | 'other';

export interface VoicePageContext {
  page: VoicePage;
  weekStart: IsoDate;
  recipeId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function pageContextFor(pathname: string, today: IsoDate = todayIso()): VoicePageContext {
  const weekStart = mondayOf(today);
  const week = matchPath('/semaine/:start', pathname);
  if (week) {
    const start = week.params.start;
    return { page: 'week', weekStart: start && isIsoDate(start) ? mondayOf(start) : weekStart };
  }
  const recipe = matchPath('/recettes/:id', pathname) ?? matchPath('/recettes/:id/modifier', pathname);
  if (recipe?.params.id && UUID_RE.test(recipe.params.id)) return { page: 'recipe', weekStart, recipeId: recipe.params.id };
  const first = pathname.split('/')[1] ?? '';
  const map: Record<string, VoicePage> = {
    '': 'home',
    semaine: 'week',
    courses: 'shopping',
    placard: 'pantry',
    recettes: 'recipes',
    memoire: 'memory',
    historique: 'history',
    foyer: 'household',
    catalogue: 'catalog',
    reglages: 'settings',
  };
  return { page: map[first] ?? 'other', weekStart };
}

/** Contexte de la page affichée (recalculé à chaque navigation). */
export function useVoicePageContext(): VoicePageContext {
  const { pathname } = useLocation();
  return pageContextFor(pathname);
}

/** Contexte envoyé à POST /voice/interpret. */
export function toVoiceContext(ctx: VoicePageContext): VoiceContext {
  const out: VoiceContext = { page: ctx.page, weekStart: ctx.weekStart, today: todayIso() };
  if (ctx.recipeId) out.recipeId = ctx.recipeId;
  return out;
}

const COMMON = ['Il n’y a plus de lait', 'On n’est pas là jeudi soir', 'Retiens que Paul n’aime pas les champignons'];

/** Exemples de phrases adaptés à la page courante. */
export const VOICE_EXAMPLES: Record<VoicePage, string[]> = {
  home: ['Qu’est-ce qu’on mange ce soir ?', 'Ajoute du liquide vaisselle', 'Ce soir on n’a pas fait les lasagnes, on les décale à demain', 'Le lait expire le 3 janvier'],
  week: ['Ce soir on n’a pas fait le gratin, on le décale à demain', 'Trouve un plat plus rapide pour mercredi', 'Léa n’est pas là ce week-end', 'Prépare les menus de la semaine prochaine avec plus de légumes'],
  shopping: ['Ajoute du lait, des œufs et du papier toilette', 'Il manque du beurre', 'Budget 120 euros', 'Pense à acheter de la lessive'],
  pantry: ['Les yaourts périment le 5, le poulet à consommer avant mardi', 'Le jambon est bon jusqu’à jeudi', 'J’ai mis deux steaks au congélateur, ils sont bons jusqu’au 20'],
  recipes: ['Voilà comment on fait le chili : bœuf haché, haricots rouges, tomates, oignons, épices, une heure à feu doux', 'Ajoute la recette du gratin de mamie', 'Retiens que les enfants adorent les pâtes au pesto'],
  recipe: ['Il manque la crème', 'On a fait cette recette ce soir, les enfants ont adoré', 'Trouve un plat moins cher pour demain soir'],
  memory: ['Retiens que le vendredi c’est pizza maison', 'Retiens que Paul n’aime pas les champignons', 'Note que nous faisons les courses le samedi'],
  history: ['Ce soir on a mangé les lasagnes', 'C’était trop salé', ...COMMON.slice(0, 1)],
  household: ['Léa n’est pas là du 12 au 16', 'Budget 150 euros', 'Retiens que Tom est allergique aux arachides'],
  catalog: ['Ajoute du café et des filtres', 'Il n’y a plus de sel', 'Pense à prendre des piles'],
  settings: ['Budget 120 euros', ...COMMON],
  other: COMMON,
};
