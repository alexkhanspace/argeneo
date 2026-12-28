/**
 * Contenu d'une recette dans un PDF : fiche complète (PDF recette, livre de recettes) et
 * version condensée (pages « jour » du PDF de la semaine).
 */
import { Text, View } from '@react-pdf/renderer';
import type { AllergenCode, IngredientDto, Nutrition, RecipeCourse, RecipeDetail, ReferenceData } from '@shared/api-types';
import { formatEuros, formatMinutes, formatNumber, NBSP } from '@/lib/format';
import { Chip, DishImage, SectionTitle, Stat } from './primitives';
import { pdfCapitalize, pdfText, truncateWords } from './text';
import { C, type PdfTheme } from './theme';

const DIFFICULTY: Record<1 | 2 | 3, string> = { 1: 'Facile', 2: 'Moyen', 3: 'Difficile' };
const COURSE_FALLBACK: Record<RecipeCourse, string> = {
  main: 'Plat',
  starter: 'Entrée',
  dessert: 'Dessert',
  side: 'Accompagnement',
  breakfast: 'Petit-déjeuner',
  snack: 'Goûter',
  soup: 'Soupe',
  salad: 'Salade',
};

/** « 4 portions », « 2,75 portions », « 1 portion ». */
export function portionsText(n: number): string {
  return `${formatNumber(n, 2)}${NBSP}${n >= 2 ? 'portions' : 'portion'}`;
}

export function courseLabel(course: RecipeCourse, reference: ReferenceData | null): string {
  return reference?.courses.find((c) => c.code === course)?.label ?? COURSE_FALLBACK[course] ?? 'Plat';
}

export function allergenLabels(codes: AllergenCode[], reference: ReferenceData | null): string[] {
  return codes.map((code) => reference?.allergens.find((a) => a.code === code)?.label ?? code);
}

function totalMinutes(r: Pick<RecipeDetail, 'totalMinutes' | 'prepMinutes' | 'cookMinutes'>): number | null {
  if (r.totalMinutes && r.totalMinutes > 0) return r.totalMinutes;
  const t = (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0);
  return t > 0 ? t : null;
}

/** Texte d'un ingrédient : « 200 g de penne (facultatif) — bien égouttées ». */
function ingredientLine(i: IngredientDto): { text: string; extra: string | null } {
  const extras: string[] = [];
  if (i.optional) extras.push('facultatif');
  if (i.note) extras.push(i.note);
  return { text: pdfText(i.display || i.name), extra: extras.length ? pdfText(extras.join(' · ')) : null };
}

function splitIngredients(list: IngredientDto[]) {
  const visible = list.filter((i) => !i.notPurchased || i.display);
  return {
    main: visible.filter((i) => !i.pantryStaple),
    staples: visible.filter((i) => i.pantryStaple),
  };
}

function nutritionLine(n: Nutrition | null): string | null {
  if (!n) return null;
  const parts: string[] = [];
  if (n.kcal) parts.push(`${Math.round(n.kcal)}${NBSP}kcal`);
  if (n.proteins !== undefined) parts.push(`protéines ${formatNumber(n.proteins, 0)}${NBSP}g`);
  if (n.carbs !== undefined) parts.push(`glucides ${formatNumber(n.carbs, 0)}${NBSP}g`);
  if (n.fat !== undefined) parts.push(`lipides ${formatNumber(n.fat, 0)}${NBSP}g`);
  if (n.fiber !== undefined) parts.push(`fibres ${formatNumber(n.fiber, 0)}${NBSP}g`);
  return parts.length ? parts.join(' · ') : null;
}

function costTexts(recipe: RecipeDetail): { total: string; perServing: string | null } | null {
  const total = recipe.scaledCostCents ?? null;
  if (total === null || total <= 0) return null;
  const approx = recipe.costCoverage < 0.8 ? '~' : '';
  const per = recipe.scaledServings > 0 ? Math.round(total / recipe.scaledServings) : null;
  return { total: `${approx}${formatEuros(total)}`, perServing: per !== null ? `${approx}${formatEuros(per)} la portion` : null };
}

// ---------------------------------------------------------------------------
// Fiche complète
// ---------------------------------------------------------------------------

export interface RecipeSheetProps {
  t: PdfTheme;
  recipe: RecipeDetail;
  reference: ReferenceData | null;
  /** Photo recadrée 4:3 (data URL), null = visuel de repli. */
  photo: string | null;
  /** Ancre de lien interne (sommaire du livre de recettes). */
  anchorId?: string;
  /** Appelé avec le numéro de la page où commence la fiche (sommaire). */
  onPage?: (pageNumber: number) => void;
}

const PHOTO_W = 196;
const PHOTO_H = 147;

/** Fiche recette complète (format A4 portrait). */
export function RecipeSheet({ t, recipe, reference, photo, anchorId, onPage }: RecipeSheetProps) {
  const { main, staples } = splitIngredients(recipe.ingredients);
  const half = Math.ceil(main.length / 2);
  const columns = [main.slice(0, half), main.slice(half)];
  const allergens = allergenLabels(recipe.allergens, reference);
  const cost = costTexts(recipe);
  const minutes = totalMinutes(recipe);
  const nutrition = nutritionLine(recipe.nutritionPerServing);
  const tags = recipe.tags.slice(0, 6);
  const steps = recipe.steps.filter((s) => pdfText(s.text));

  return (
    <View>
      {/* En-tête : titre, description, étiquettes et photo */}
      <View id={anchorId} style={{ flexDirection: 'row', alignItems: 'flex-start' }} wrap={false}>
        <View style={{ flex: 1, paddingRight: 18 }}>
          <Text
            style={t.s.eyebrow}
            render={
              onPage
                ? ({ pageNumber }) => {
                    onPage(pageNumber);
                    return pdfText(`Recette · ${courseLabel(recipe.course, reference)}`);
                  }
                : undefined
            }
          >
            {onPage ? undefined : pdfText(`Recette · ${courseLabel(recipe.course, reference)}`)}
          </Text>
          <Text style={[t.s.h1, { marginTop: 6 }]}>{pdfText(recipe.title)}</Text>
          {recipe.description ? <Text style={[t.s.lead, { marginTop: 8 }]}>{truncateWords(recipe.description, 360)}</Text> : null}
          {tags.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 }}>
              {tags.map((tag) => (
                <Chip key={tag} t={t} tone="neutral">
                  {pdfCapitalize(tag)}
                </Chip>
              ))}
            </View>
          )}
        </View>
        <DishImage t={t} seed={recipe.title} src={photo} width={PHOTO_W} height={PHOTO_H} radius={16} />
      </View>

      {/* Repères : portions, temps, difficulté, coût */}
      <View
        wrap={false}
        style={{ flexDirection: 'row', flexWrap: 'wrap', backgroundColor: C.surface2, borderRadius: 12, paddingTop: 10, paddingBottom: 4, paddingHorizontal: 14, marginTop: 16 }}
      >
        <Stat t={t} label="Pour" value={portionsText(recipe.scaledServings)} tone="tomato" />
        {recipe.prepMinutes ? <Stat t={t} label="Préparation" value={formatMinutes(recipe.prepMinutes)} /> : null}
        {recipe.cookMinutes ? <Stat t={t} label="Cuisson" value={formatMinutes(recipe.cookMinutes)} /> : null}
        {minutes && recipe.prepMinutes && recipe.cookMinutes ? <Stat t={t} label="Total" value={formatMinutes(minutes)} /> : null}
        {!recipe.prepMinutes && !recipe.cookMinutes && minutes ? <Stat t={t} label="Temps" value={formatMinutes(minutes)} /> : null}
        {recipe.difficulty ? <Stat t={t} label="Difficulté" value={DIFFICULTY[recipe.difficulty]} /> : null}
        {cost ? <Stat t={t} label="Coût estimé" value={cost.total} tone="basil" /> : null}
        {cost?.perServing ? <Stat t={t} label="Par portion" value={cost.perServing.replace(' la portion', '')} tone="basil" /> : null}
      </View>

      {/* Allergènes */}
      <View
        wrap={false}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          marginTop: 8,
          borderRadius: 10,
          paddingVertical: 6,
          paddingHorizontal: 12,
          backgroundColor: allergens.length ? C.tomatoSoft : C.basilSoft,
        }}
      >
        <Text style={{ fontWeight: 800, fontSize: 8, color: allergens.length ? C.tomatoInk : C.basilInk, letterSpacing: 0.6, textTransform: 'uppercase' }}>Allergènes</Text>
        <Text style={{ fontSize: 9, color: C.ink, marginLeft: 8, flex: 1 }}>{allergens.length ? pdfText(allergens.join(' · ')) : 'Aucun des 14 allergènes réglementaires déclaré.'}</Text>
      </View>

      {/* Ingrédients (deux colonnes) */}
      <View style={{ marginTop: 18 }}>
        <SectionTitle t={t} aside={pdfText(`pour ${portionsText(recipe.scaledServings)}`)}>
          Ingrédients
        </SectionTitle>
        {main.length === 0 && staples.length === 0 ? (
          <Text style={t.s.small}>Aucun ingrédient renseigné.</Text>
        ) : (
          <View style={{ flexDirection: 'row' }}>
            {columns.map((col, ci) => (
              <View key={ci} style={{ flex: 1, paddingRight: ci === 0 ? 14 : 0, paddingLeft: ci === 1 ? 4 : 0 }}>
                {col.map((ing) => {
                  const line = ingredientLine(ing);
                  return (
                    <View key={ing.id} wrap={false} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 3.2, borderBottomWidth: 0.6, borderBottomColor: C.line }}>
                      <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: C.tomato, marginTop: 4.2, marginRight: 7 }} />
                      <Text style={{ flex: 1, fontSize: 9.5, lineHeight: 1.35 }}>
                        {line.text}
                        {line.extra ? <Text style={{ color: C.inkSoft, fontSize: 8.5 }}>{` (${line.extra})`}</Text> : null}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        )}
        {staples.length > 0 && (
          <Text style={{ fontSize: 8.5, color: C.inkSoft, marginTop: 7 }}>
            <Text style={{ fontWeight: 600, color: C.ink }}>Basiques du placard : </Text>
            {pdfText(staples.map((s) => s.display || s.name).join(', '))}
          </Text>
        )}
      </View>

      {/* Étapes */}
      <View style={{ marginTop: 18 }}>
        <SectionTitle t={t} tone="basil" aside={steps.length ? pdfText(`${steps.length} ${steps.length > 1 ? 'étapes' : 'étape'}`) : undefined}>
          Préparation
        </SectionTitle>
        {steps.length === 0 ? (
          <Text style={t.s.small}>Aucune étape renseignée.</Text>
        ) : (
          steps.map((step, i) => (
            <View key={i} wrap={false} style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 7 }}>
              <View style={{ width: 17, height: 17, borderRadius: 8.5, backgroundColor: C.tomato, alignItems: 'center', justifyContent: 'center', marginRight: 9, marginTop: 0.5 }}>
                <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize: 9, color: '#ffffff', lineHeight: 1 }}>{i + 1}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 10, lineHeight: 1.5 }}>{pdfText(step.text)}</Text>
                {step.minutes ? <Text style={{ fontSize: 8, color: C.basilInk, fontWeight: 600, marginTop: 1 }}>{pdfText(formatMinutes(step.minutes))}</Text> : null}
              </View>
            </View>
          ))
        )}
      </View>

      {(nutrition || recipe.sourceNote) && (
        <View wrap={false} style={{ marginTop: 10, borderTopWidth: 0.75, borderTopColor: C.line, paddingTop: 8 }}>
          {nutrition ? (
            <Text style={{ fontSize: 8.5, color: C.inkSoft }}>
              <Text style={{ fontWeight: 600, color: C.ink }}>Par portion (estimation) : </Text>
              {pdfText(nutrition)}
            </Text>
          ) : null}
          {recipe.sourceNote ? (
            <Text style={{ fontSize: 8.5, color: C.inkSoft, marginTop: nutrition ? 3 : 0 }}>
              <Text style={{ fontWeight: 600, color: C.ink }}>Note : </Text>
              {pdfText(recipe.sourceNote)}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Version condensée (pages du PDF de la semaine)
// ---------------------------------------------------------------------------

export interface RecipeCompactProps {
  t: PdfTheme;
  recipe: RecipeDetail;
  photo: string | null;
  /** « Midi », « Soir »… */
  slotLabel: string;
  slotColor: string;
  /** Présents (« Alex, Camille, Léa »). */
  present: string;
  /** Avertissements du repas (allergies, temps). */
  warnings: string[];
  /** Largeur disponible (points). */
  width: number;
}

/** Recette condensée : ingrédients à l'échelle du repas et étapes abrégées. */
export function RecipeCompact({ t, recipe, photo, slotLabel, slotColor, present, warnings, width }: RecipeCompactProps) {
  const { main, staples } = splitIngredients(recipe.ingredients);
  const minutes = totalMinutes(recipe);
  const steps = recipe.steps.filter((s) => pdfText(s.text));
  const twoColumns = width > 330 && main.length > 6;
  const half = Math.ceil(main.length / 2);
  const ingredientColumns = twoColumns ? [main.slice(0, half), main.slice(half)] : [main];
  const maxStepChars = steps.length > 8 ? 150 : steps.length > 5 ? 200 : 260;
  const meta = [portionsText(recipe.scaledServings), minutes ? formatMinutes(minutes) : null, recipe.difficulty ? DIFFICULTY[recipe.difficulty] : null].filter(Boolean).join(' · ');

  return (
    <View style={{ width }}>
      <View wrap={false} style={{ flexDirection: 'row', alignItems: 'center' }}>
        <DishImage t={t} seed={recipe.title} src={photo} width={64} height={48} radius={9} />
        <View style={{ flex: 1, marginLeft: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ backgroundColor: slotColor, borderRadius: 6, paddingVertical: 1.5, paddingHorizontal: 6 }}>
              <Text style={{ fontSize: 6.5, fontWeight: 800, color: '#ffffff', letterSpacing: 0.8, textTransform: 'uppercase' }}>{pdfText(slotLabel)}</Text>
            </View>
            <Text style={{ fontSize: 7.5, color: C.inkSoft, marginLeft: 6 }}>{pdfText(meta)}</Text>
          </View>
          <Text style={[t.s.h3, { marginTop: 3, fontSize: 13.5 }]}>{pdfText(recipe.title)}</Text>
          {present ? <Text style={{ fontSize: 7.5, color: C.inkSoft, marginTop: 1 }}>{pdfText(`À table : ${present}`)}</Text> : null}
        </View>
      </View>

      {warnings.length > 0 && (
        <View wrap={false} style={{ marginTop: 6, backgroundColor: C.tomatoSoft, borderRadius: 7, paddingVertical: 4, paddingHorizontal: 8 }}>
          {warnings.slice(0, 3).map((w, i) => (
            <Text key={i} style={{ fontSize: 7.5, color: C.tomatoInk }}>
              {pdfText(`! ${w}`)}
            </Text>
          ))}
        </View>
      )}

      <Text style={{ fontSize: 7, fontWeight: 800, letterSpacing: 0.9, color: C.tomatoInk, textTransform: 'uppercase', marginTop: 9, marginBottom: 3 }}>Ingrédients</Text>
      <View style={{ flexDirection: 'row' }}>
        {ingredientColumns.map((col, ci) => (
          <View key={ci} style={{ flex: 1, paddingRight: ci === 0 && twoColumns ? 10 : 0 }}>
            {col.map((ing) => {
              const line = ingredientLine(ing);
              return (
                <View key={ing.id} wrap={false} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 1.4 }}>
                  <View style={{ width: 3.5, height: 3.5, borderRadius: 1.75, backgroundColor: C.tomato, marginTop: 3.6, marginRight: 5 }} />
                  <Text style={{ flex: 1, fontSize: 8, lineHeight: 1.3 }}>
                    {line.text}
                    {line.extra ? <Text style={{ color: C.inkSoft }}>{` (${line.extra})`}</Text> : null}
                  </Text>
                </View>
              );
            })}
          </View>
        ))}
      </View>
      {staples.length > 0 && <Text style={{ fontSize: 7.5, color: C.inkSoft, marginTop: 3 }}>{pdfText(`Du placard : ${staples.map((s) => s.display || s.name).join(', ')}`)}</Text>}

      <Text style={{ fontSize: 7, fontWeight: 800, letterSpacing: 0.9, color: C.basilInk, textTransform: 'uppercase', marginTop: 9, marginBottom: 3 }}>Étapes</Text>
      {steps.length === 0 ? (
        <Text style={{ fontSize: 8, color: C.inkSoft }}>Aucune étape renseignée.</Text>
      ) : (
        steps.map((step, i) => (
          <View key={i} wrap={false} style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 3 }}>
            <Text style={{ width: 13, fontFamily: t.fonts.display, fontWeight: 600, fontSize: 8.5, color: C.tomatoInk }}>{i + 1}.</Text>
            <Text style={{ flex: 1, fontSize: 8, lineHeight: 1.35 }}>{truncateWords(step.text, maxStepChars)}</Text>
          </View>
        ))
      )}
    </View>
  );
}
