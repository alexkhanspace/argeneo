/**
 * Génération des PDF dans le navigateur (aucune charge serveur). Ce module et tout ce qu'il
 * importe (@react-pdf/renderer, polices, documents) forment un morceau chargé à la demande :
 * les boutons l'importent dynamiquement au clic.
 *
 * Chaque fonction lit des données fraîches (le PDF doit refléter l'état actuel), charge les
 * photos, met en page et renvoie le fichier et son nom.
 */
import type { QueryClient } from '@tanstack/react-query';
import { pdf } from '@react-pdf/renderer';
import type {
  HouseholdDto,
  MealDto,
  PersonDto,
  RecipeDetail,
  RecipeSummary,
  ReferenceData,
  ShoppingListDetail,
  ShoppingListSummary,
  WeekDetail,
} from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';
import { formatIsoDay, isIsoDate, mondayOf, NBSP, plural } from '@/lib/format';
import { ensurePdfFonts } from './fonts';
import { loadPhoto, mapLimit } from './images';
import { RecipeBookPdf, type BookEntry } from './RecipeBookPdf';
import { RecipePdf } from './RecipePdf';
import { ShoppingListPdf } from './ShoppingListPdf';
import { fileSlug } from './text';
import { buildTheme, type PdfTheme } from './theme';
import { WeekPdf, type WeekMealRecipe } from './WeekPdf';

export interface PdfFile {
  blob: Blob;
  filename: string;
}

export type ProgressFn = (message: string) => void;

/** Photos des fiches et des repas (ratio 4:3). */
const PHOTO = { w: 196, h: 147 } as const;
const CONCURRENCY = 6;

interface Base {
  t: PdfTheme;
  reference: ReferenceData | null;
  household: HouseholdDto | null;
}

async function loadBase(qc: QueryClient): Promise<Base> {
  const [fonts, reference, household] = await Promise.all([
    ensurePdfFonts(),
    qc.ensureQueryData({ queryKey: qk.reference(), queryFn: () => api.get<ReferenceData>('/reference'), staleTime: Infinity }).catch(() => null),
    qc.ensureQueryData({ queryKey: qk.household(), queryFn: () => api.get<HouseholdDto>('/household') }).catch(() => null),
  ]);
  return { t: buildTheme(fonts), reference, household };
}

/** Mise en page ; une erreur interne de react-pdf devient un message compréhensible. */
async function render(element: Parameters<typeof pdf>[0]): Promise<Blob> {
  try {
    return await pdf(element).toBlob();
  } catch (err) {
    console.error('Génération du PDF impossible', err);
    throw new Error('La mise en page du PDF a échoué. Réessayez dans un instant.');
  }
}

function clampServings(n: number | null | undefined): number | undefined {
  if (n === null || n === undefined || !Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(200, Math.max(0.25, Math.round(n * 100) / 100));
}

// ---------------------------------------------------------------------------
// Recette
// ---------------------------------------------------------------------------

export async function buildRecipePdf(qc: QueryClient, recipeId: string, servings?: number, onProgress?: ProgressFn): Promise<PdfFile> {
  onProgress?.('Préparation de la recette…');
  const [base, recipe] = await Promise.all([loadBase(qc), api.get<RecipeDetail>(`/recipes/${recipeId}`, { servings: clampServings(servings) })]);
  const photo = await loadPhoto(recipe.imageUrl, PHOTO.w, PHOTO.h);
  onProgress?.('Mise en page…');
  const blob = await render(<RecipePdf t={base.t} recipe={recipe} reference={base.reference} photo={photo} householdName={base.household?.name ?? null} />);
  return { blob, filename: `kourses-recette-${fileSlug(recipe.title)}.pdf` };
}

// ---------------------------------------------------------------------------
// Semaine
// ---------------------------------------------------------------------------

function mealServings(meal: MealDto): number | undefined {
  const s = meal.servings > 0 ? meal.servings : (meal.recipe?.servings ?? 0);
  return clampServings(s);
}

export async function buildWeekPdf(qc: QueryClient, weekStart: string, onProgress?: ProgressFn): Promise<PdfFile> {
  const day = weekStart.slice(0, 10);
  if (!isIsoDate(day)) throw new Error('Semaine invalide.');
  const monday = mondayOf(day);
  onProgress?.('Lecture des menus…');
  const [base, week, persons, lists] = await Promise.all([
    loadBase(qc),
    api.get<WeekDetail>(`/weeks/${monday}`),
    api.get<PersonDto[]>('/persons').catch(() => [] as PersonDto[]),
    api.get<ShoppingListSummary[]>('/shopping/lists', { limit: 50 }).catch(() => [] as ShoppingListSummary[]),
  ]);

  // Liste de courses de la semaine : l'active d'abord, sinon la plus récente.
  const forWeek = lists.filter((l) => l.weekStartDate === week.startDate);
  const summary = forWeek.find((l) => l.status === 'active') ?? forWeek[0] ?? null;

  // Recettes à l'échelle de chaque repas (une requête par couple recette × portions).
  const meals = week.days.flatMap((d) => d.meals).filter((m) => m.kind === 'recipe' && m.recipe && !(m.status === 'skipped' && m.skippedAction === 'postponed'));
  const keyOf = (m: MealDto) => `${m.recipe?.id}|${mealServings(m) ?? ''}`;
  const unique = [...new Map(meals.map((m) => [keyOf(m), m])).values()];
  onProgress?.(`Chargement de ${unique.length}${NBSP}${plural(unique.length, 'recette')}…`);
  const [details, list] = await Promise.all([
    mapLimit(unique, CONCURRENCY, (m) => api.get<RecipeDetail>(`/recipes/${m.recipe?.id}`, { servings: mealServings(m) })),
    summary ? api.get<ShoppingListDetail>(`/shopping/lists/${summary.id}`).catch(() => null) : Promise.resolve(null),
  ]);
  const byKey = new Map(unique.map((m, i) => [keyOf(m), details[i]]));

  // Photos : recettes des repas et plats d'origine des restes.
  const images = new Map<string, string | null>();
  for (const d of week.days) {
    for (const m of d.meals) {
      const r = m.recipe ?? (m.kind === 'leftovers' ? (m.leftoversOf?.recipe ?? null) : null);
      if (r && !images.has(r.id)) images.set(r.id, r.imageUrl);
    }
  }
  onProgress?.('Chargement des photos…');
  const imageEntries = [...images.entries()];
  const loaded = await mapLimit(imageEntries, CONCURRENCY, ([, url]) => loadPhoto(url, PHOTO.w, PHOTO.h));
  const photos: Record<string, string | null> = Object.fromEntries(imageEntries.map(([id], i) => [id, loaded[i]]));

  const mealRecipes: Record<string, WeekMealRecipe> = {};
  for (const m of meals) {
    const recipe = byKey.get(keyOf(m));
    if (recipe) mealRecipes[m.id] = { recipe, photo: photos[recipe.id] ?? null };
  }

  onProgress?.('Mise en page…');
  const blob = await render(
    <WeekPdf
      t={base.t}
      week={week}
      reference={base.reference}
      householdName={base.household?.name ?? null}
      persons={persons.map((p) => ({ id: p.id, name: p.name, color: p.color, isActive: p.isActive }))}
      mealRecipes={mealRecipes}
      photos={photos}
      list={list}
    />,
  );
  return { blob, filename: `kourses-semaine-${week.startDate}.pdf` };
}

// ---------------------------------------------------------------------------
// Liste de courses
// ---------------------------------------------------------------------------

export async function buildShoppingListPdf(qc: QueryClient, listId: string, onProgress?: ProgressFn): Promise<PdfFile> {
  onProgress?.('Lecture de la liste…');
  const [base, list] = await Promise.all([loadBase(qc), api.get<ShoppingListDetail>(`/shopping/lists/${listId}`)]);
  onProgress?.('Mise en page…');
  const blob = await render(<ShoppingListPdf t={base.t} list={list} reference={base.reference} householdName={base.household?.name ?? null} />);
  const day = list.weekStartDate ?? formatIsoDay(list.createdAt);
  return { blob, filename: `kourses-courses-${day}.pdf` };
}

// ---------------------------------------------------------------------------
// Livre de recettes
// ---------------------------------------------------------------------------

export async function buildRecipeBookPdf(qc: QueryClient, onProgress?: ProgressFn): Promise<PdfFile> {
  onProgress?.('Lecture des recettes…');
  const [base, summaries] = await Promise.all([loadBase(qc), api.get<RecipeSummary[]>('/recipes', { sort: 'title' })]);
  if (summaries.length === 0) throw new Error('Aucune recette à mettre dans le livre : ajoutez-en d’abord.');

  let done = 0;
  const total = summaries.length;
  const details = await mapLimit(summaries, CONCURRENCY, async (s) => {
    const detail = await api.get<RecipeDetail>(`/recipes/${s.id}`);
    done += 1;
    onProgress?.(`Chargement des recettes (${done}/${total})…`);
    return detail;
  });
  onProgress?.('Chargement des photos…');
  const photos = await mapLimit(details, CONCURRENCY, (r) => loadPhoto(r.imageUrl, PHOTO.w, PHOTO.h));
  const entries: BookEntry[] = details.map((recipe, i) => ({ recipe, photo: photos[i] }));
  const householdName = base.household?.name?.trim() || 'notre famille';

  // 1re passe (sans photos : même mise en page, plus rapide) pour relever la page de chaque recette.
  onProgress?.('Mise en page du sommaire…');
  const pages: Record<string, number> = {};
  await render(
    <RecipeBookPdf
      t={base.t}
      householdName={householdName}
      entries={entries.map((e) => ({ ...e, photo: null }))}
      reference={base.reference}
      pageNumbers={null}
      onRecipePage={(id, n) => {
        if (pages[id] === undefined || n < pages[id]) pages[id] = n;
      }}
    />,
  );
  onProgress?.('Mise en page des recettes…');
  const blob = await render(<RecipeBookPdf t={base.t} householdName={householdName} entries={entries} reference={base.reference} pageNumbers={pages} />);
  return { blob, filename: 'kourses-livre-de-recettes.pdf' };
}
