import type {
  AllergenCode,
  DietFlag,
  IngredientInput,
  MealSlot,
  Nutrition,
  RayonCode,
  RecipeCourse,
  RecipeDetail,
  RecipeDraft,
  RecipeFrequency,
  RecipeInput,
  RecipeOrigin,
  UnitCode,
} from '@shared/api-types';
import { parseFrNumber, parseIngredientLine } from './ingredientText';

/**
 * Modèle du formulaire de recette (édition, création, brouillon IA) et conversions
 * RecipeDetail / RecipeDraft → formulaire → RecipeInput.
 */

let uidCounter = 0;
/** Identifiant local stable d'une ligne (clé React, réordonnancement). */
export function rowUid(prefix = 'r'): string {
  uidCounter += 1;
  return `${prefix}${Date.now().toString(36)}${uidCounter.toString(36)}`;
}

export interface IngredientRow {
  uid: string;
  name: string;
  /** Saisie brute (« 1,5 », « 1/2 »). */
  quantity: string;
  unit: UnitCode | '';
  optional: boolean;
  /** undefined = laissé au serveur (produit de base deviné d'après le nom). */
  pantryStaple?: boolean;
  note: string;
  gramsPerPiece: number | null;
  rayonHint: RayonCode | null;
  /** Libellé d'origine (gardé tant que la ligne n'est pas modifiée). */
  display: string | null;
  /** Quantité, unité ou nom modifiés : le libellé sera régénéré par le serveur. */
  touched: boolean;
}

export interface StepRow {
  uid: string;
  text: string;
  minutes: string;
}

export interface RecipeFormState {
  title: string;
  emoji: string;
  description: string;
  servings: number;
  prepMinutes: string;
  cookMinutes: string;
  difficulty: 1 | 2 | 3 | null;
  course: RecipeCourse;
  mealSlots: MealSlot[];
  tags: string[];
  cuisine: string;
  frequency: RecipeFrequency | null;
  ingredients: IngredientRow[];
  steps: StepRow[];
  allergens: AllergenCode[];
  dietFlags: DietFlag[];
  sourceNote: string;
  origin: RecipeOrigin;
  isFavorite: boolean;
  nutritionPerServing: Nutrition | null;
}

export function emptyIngredient(partial: Partial<IngredientRow> = {}): IngredientRow {
  return {
    uid: rowUid('i'),
    name: '',
    quantity: '',
    unit: '',
    optional: false,
    pantryStaple: undefined,
    note: '',
    gramsPerPiece: null,
    rayonHint: null,
    display: null,
    touched: true,
    ...partial,
  };
}

export function emptyStep(text = ''): StepRow {
  return { uid: rowUid('s'), text, minutes: '' };
}

/** Quantité → texte de saisie (« 1,5 », « 0,25 »). */
function qtyText(q: number | null | undefined): string {
  if (q === null || q === undefined || !Number.isFinite(q)) return '';
  return String(Math.round(q * 1000) / 1000).replace('.', ',');
}

function minutesText(m: number | null | undefined): string {
  return m === null || m === undefined || !Number.isFinite(m) ? '' : String(m);
}

export function emptyForm(servings = 4): RecipeFormState {
  return {
    title: '',
    emoji: '',
    description: '',
    servings: Math.min(50, Math.max(1, Math.round(servings))),
    prepMinutes: '',
    cookMinutes: '',
    difficulty: 1,
    course: 'main',
    mealSlots: ['lunch', 'dinner'],
    tags: [],
    cuisine: '',
    frequency: null,
    ingredients: [emptyIngredient(), emptyIngredient(), emptyIngredient()],
    steps: [emptyStep(), emptyStep()],
    allergens: [],
    dietFlags: [],
    sourceNote: '',
    origin: 'family',
    isFavorite: false,
    nutritionPerServing: null,
  };
}

function ingredientRowFrom(i: IngredientInput): IngredientRow {
  return {
    uid: rowUid('i'),
    name: i.name ?? '',
    quantity: qtyText(i.quantity),
    unit: i.unit ?? '',
    optional: !!i.optional,
    pantryStaple: i.pantryStaple,
    note: i.note ?? '',
    gramsPerPiece: i.gramsPerPiece ?? null,
    rayonHint: i.rayonHint ?? null,
    display: i.display ?? null,
    touched: false,
  };
}

/** Formulaire pré-rempli depuis un brouillon (dictée, texte, idée de Gemini) ou une recette. */
export function formFromInput(r: RecipeInput | RecipeDraft, fallbackServings = 4): RecipeFormState {
  const ingredients = (r.ingredients ?? []).map(ingredientRowFrom);
  const steps = (r.steps ?? []).map((s) => ({ uid: rowUid('s'), text: typeof s === 'string' ? s : s.text, minutes: typeof s === 'string' ? '' : minutesText(s.minutes) }));
  return {
    title: r.title ?? '',
    emoji: r.emoji ?? '',
    description: r.description ?? '',
    servings: r.servings && r.servings >= 1 ? Math.min(50, Math.round(r.servings)) : fallbackServings,
    prepMinutes: minutesText(r.prepMinutes),
    cookMinutes: minutesText(r.cookMinutes),
    difficulty: r.difficulty ?? null,
    course: r.course ?? 'main',
    mealSlots: r.mealSlots?.length ? [...r.mealSlots] : ['lunch', 'dinner'],
    tags: [...(r.tags ?? [])],
    cuisine: r.cuisine ?? '',
    frequency: r.frequency ?? null,
    ingredients: ingredients.length ? ingredients : [emptyIngredient(), emptyIngredient()],
    steps: steps.length ? steps : [emptyStep()],
    allergens: [...(r.allergens ?? [])],
    dietFlags: [...(r.dietFlags ?? [])],
    sourceNote: r.sourceNote ?? '',
    origin: r.origin ?? 'family',
    isFavorite: !!r.isFavorite,
    nutritionPerServing: r.nutritionPerServing ?? null,
  };
}

/** Formulaire d'une recette existante (quantités pour ses portions de base). */
export function formFromDetail(d: RecipeDetail): RecipeFormState {
  return formFromInput(
    {
      title: d.title,
      description: d.description,
      emoji: d.emoji,
      servings: d.servings,
      prepMinutes: d.prepMinutes,
      cookMinutes: d.cookMinutes,
      difficulty: d.difficulty,
      course: d.course,
      mealSlots: d.mealSlots,
      tags: d.tags,
      cuisine: d.cuisine,
      steps: d.steps,
      allergens: d.allergens,
      dietFlags: d.dietFlags,
      origin: d.origin,
      sourceNote: d.sourceNote,
      frequency: d.frequency,
      isFavorite: d.isFavorite,
      nutritionPerServing: d.nutritionPerServing,
      ingredients: d.ingredients.map((i) => ({
        name: i.name,
        display: i.display,
        quantity: i.quantity,
        unit: i.unit,
        gramsPerPiece: i.gramsPerPiece,
        optional: i.optional,
        pantryStaple: i.pantryStaple,
        rayonHint: i.rayonHint,
        note: i.note,
      })),
    },
    d.servings,
  );
}

/** Lignes d'ingrédients à partir d'un texte libre (une ligne par ingrédient). */
export function rowsFromLines(lines: string[]): IngredientRow[] {
  return lines
    .map((l) => parseIngredientLine(l))
    .filter((p) => p.name)
    .map((p) =>
      emptyIngredient({
        name: p.name,
        quantity: qtyText(p.quantity),
        unit: p.unit ?? '',
        note: p.note ?? '',
        optional: p.optional,
      }),
    );
}

/** Quantité saisie → nombre (null si vide), NaN si illisible. */
export function parseQuantityInput(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = parseFrNumber(t);
  return n === null ? Number.NaN : n;
}

function parseMinutes(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n) : Number.NaN;
}

export type FormErrors = Partial<Record<'title' | 'servings' | 'prepMinutes' | 'cookMinutes' | 'ingredients' | 'steps' | 'mealSlots', string>> & {
  /** Erreurs par ligne d'ingrédient (uid → message). */
  rows?: Record<string, string>;
  stepRows?: Record<string, string>;
};

/** Validation alignée sur le serveur (messages en français). */
export function validateForm(s: RecipeFormState): FormErrors {
  const e: FormErrors = {};
  const title = s.title.trim();
  if (!title) e.title = 'Donnez un titre à la recette.';
  else if (title.length > 120) e.title = '120 caractères au maximum.';
  if (!Number.isInteger(s.servings) || s.servings < 1 || s.servings > 50) e.servings = 'Entre 1 et 50 portions.';
  for (const key of ['prepMinutes', 'cookMinutes'] as const) {
    const m = parseMinutes(s[key]);
    if (m !== null && (Number.isNaN(m) || m < 0 || m > 1440)) e[key] = 'Un nombre de minutes entre 0 et 1440.';
  }
  if (!s.mealSlots.length) e.mealSlots = 'Choisissez au moins un moment de la journée.';
  const rows: Record<string, string> = {};
  const filled = s.ingredients.filter((r) => r.name.trim() || r.quantity.trim());
  for (const r of filled) {
    if (!r.name.trim()) rows[r.uid] = 'Indiquez l’ingrédient.';
    else if (r.name.trim().length > 120) rows[r.uid] = '120 caractères au maximum.';
    else {
      const q = parseQuantityInput(r.quantity);
      if (q !== null && (Number.isNaN(q) || q <= 0)) rows[r.uid] = 'Quantité illisible (ex. 200, 1,5 ou 1/2).';
      else if (q !== null && q > 100_000) rows[r.uid] = 'Quantité trop grande.';
    }
  }
  if (Object.keys(rows).length) e.rows = rows;
  if (filled.length > 60) e.ingredients = '60 ingrédients au maximum.';
  const stepRows: Record<string, string> = {};
  const steps = s.steps.filter((st) => st.text.trim());
  for (const st of steps) {
    if (st.text.trim().length > 2000) stepRows[st.uid] = '2000 caractères au maximum.';
    const m = parseMinutes(st.minutes);
    if (m !== null && (Number.isNaN(m) || m < 0 || m > 1440)) stepRows[st.uid] = 'Durée en minutes entre 0 et 1440.';
  }
  if (Object.keys(stepRows).length) e.stepRows = stepRows;
  if (steps.length > 40) e.steps = '40 étapes au maximum.';
  return e;
}

export function hasErrors(e: FormErrors): boolean {
  return Object.entries(e).some(([, v]) => (typeof v === 'string' ? !!v : !!v && Object.keys(v).length > 0));
}

/** Formulaire → corps de POST/PUT /recipes. */
export function formToInput(s: RecipeFormState): RecipeInput {
  const ingredients: IngredientInput[] = s.ingredients
    .filter((r) => r.name.trim())
    .map((r) => {
      const q = parseQuantityInput(r.quantity);
      const out: IngredientInput = {
        name: r.name.trim(),
        quantity: q === null || Number.isNaN(q) ? null : q,
        unit: r.unit || null,
        optional: r.optional,
        note: r.note.trim() || null,
        gramsPerPiece: r.touched ? null : r.gramsPerPiece,
        rayonHint: r.rayonHint,
      };
      if (r.pantryStaple !== undefined) out.pantryStaple = r.pantryStaple;
      if (!r.touched && r.display) out.display = r.display;
      return out;
    });
  const prep = parseMinutes(s.prepMinutes);
  const cook = parseMinutes(s.cookMinutes);
  return {
    title: s.title.trim(),
    description: s.description.trim() || null,
    emoji: s.emoji.trim() || null,
    servings: s.servings,
    prepMinutes: prep === null || Number.isNaN(prep) ? null : prep,
    cookMinutes: cook === null || Number.isNaN(cook) ? null : cook,
    difficulty: s.difficulty,
    course: s.course,
    mealSlots: s.mealSlots,
    tags: s.tags,
    cuisine: s.cuisine.trim() || null,
    steps: s.steps
      .filter((st) => st.text.trim())
      .map((st) => {
        const m = parseMinutes(st.minutes);
        return m === null || Number.isNaN(m) ? { text: st.text.trim() } : { text: st.text.trim(), minutes: m };
      }),
    allergens: s.allergens,
    dietFlags: s.dietFlags,
    origin: s.origin,
    sourceNote: s.sourceNote.trim() || null,
    frequency: s.frequency,
    isFavorite: s.isFavorite,
    nutritionPerServing: s.nutritionPerServing,
    ingredients,
  };
}

/** Empreinte du formulaire (détection des modifications non enregistrées). */
export function formFingerprint(s: RecipeFormState): string {
  return JSON.stringify(formToInput(s));
}
