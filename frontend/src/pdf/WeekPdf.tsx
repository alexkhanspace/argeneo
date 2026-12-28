/**
 * PDF de la semaine (A4 paysage) : grille jours × créneaux avec photos, présents et temps,
 * budget estimé ; une page par jour avec les recettes du jour (ingrédients à l'échelle du repas,
 * étapes condensées) ; la liste de courses de la semaine en annexe.
 */
import { Document, Page, Text, View } from '@react-pdf/renderer';
import type { MealDto, MealSlot, PersonDto, RecipeDetail, ReferenceData, ShoppingListDetail, WeekDetail } from '@shared/api-types';
import { addDays, daysBetween, formatDateFr, formatEuros, formatMinutes, formatNumber, formatWeekRange, NBSP, plural, slotLabel, slotLabelLong, SLOT_ORDER, todayIso } from '@/lib/format';
import { gradientFor } from '@/lib/visual';
import { DishImage, FoodArt, InitialDot, PageFooter } from './primitives';
import { portionsText, RecipeCompact } from './recipe';
import { layoutShopping, ShoppingColumns, ShoppingSummary } from './shopping';
import { shoppingSubtitle } from './ShoppingListPdf';
import { pdfCapitalize, pdfText, truncateWords } from './text';
import { A4, C, SLOT_TONE, TONES, type PdfTheme } from './theme';

export type PdfPerson = Pick<PersonDto, 'id' | 'name' | 'color' | 'isActive'>;

export interface WeekMealRecipe {
  recipe: RecipeDetail;
  photo: string | null;
}

export interface WeekPdfProps {
  t: PdfTheme;
  week: WeekDetail;
  reference: ReferenceData | null;
  householdName: string | null;
  persons: PdfPerson[];
  /** Recettes à l'échelle des repas, par identifiant de repas. */
  mealRecipes: Record<string, WeekMealRecipe>;
  /** Photos (4:3) par identifiant de recette. */
  photos: Record<string, string | null>;
  /** Liste de courses de la semaine, null si elle n'a pas encore été générée. */
  list: ShoppingListDetail | null;
}

const W = A4.height; // paysage
const H = A4.width;
const PAD_X = 32;
const CONTENT_W = W - PAD_X * 2;
const LABEL_W = 44;
const CELL_GAP = 4;

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
function personColor(p: Pick<PersonDto, 'name' | 'color'>): string {
  return p.color && HEX_RE.test(p.color) ? p.color : gradientFor(p.name).to;
}

function weekSlots(week: WeekDetail): MealSlot[] {
  const present = new Set<MealSlot>(week.slots ?? []);
  for (const d of week.days) for (const m of d.meals) present.add(m.slot);
  const list = SLOT_ORDER.filter((s) => present.has(s));
  return list.length ? list : ['lunch', 'dinner'];
}

function isToPlan(meal: MealDto): boolean {
  return meal.kind === 'recipe' && !meal.recipe && meal.status === 'planned';
}

function mealTitle(meal: MealDto): string {
  if (meal.title) return meal.title;
  if (meal.titleOverride) return meal.titleOverride;
  if (meal.recipe) return meal.recipe.title;
  if (meal.kind === 'leftovers') return meal.leftoversOf?.recipe ? `Restes : ${meal.leftoversOf.recipe.title}` : 'Restes';
  if (meal.kind === 'out') return 'Repas à l’extérieur';
  if (meal.kind === 'free') return 'Repas libre';
  return 'À planifier';
}

function mealMinutes(meal: MealDto): number | null {
  const r = meal.recipe;
  if (!r || meal.kind !== 'recipe') return null;
  if (r.totalMinutes && r.totalMinutes > 0) return r.totalMinutes;
  const tot = (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0);
  return tot > 0 ? tot : null;
}

/** Repas imprimés en détail sur les pages « jour ». */
function detailedMeals(meals: MealDto[], mealRecipes: Record<string, WeekMealRecipe>): MealDto[] {
  return meals.filter((m) => m.kind === 'recipe' && m.recipe && !(m.status === 'skipped' && m.skippedAction === 'postponed') && mealRecipes[m.id]);
}

// ---------------------------------------------------------------------------
// Page 1 : la grille
// ---------------------------------------------------------------------------

function MealCell({ t, meal, persons, photos, width, height }: { t: PdfTheme; meal: MealDto; persons: PdfPerson[]; photos: Record<string, string | null>; width: number; height: number }) {
  const toPlan = isToPlan(meal);
  const skipped = meal.status === 'skipped';
  const cooked = meal.status === 'cooked';
  const imgW = width - 8;
  const imgH = Math.round(Math.max(30, Math.min(110, height * 0.56)));
  const minutes = mealMinutes(meal);
  const present = persons.filter((p) => meal.presentPersonIds.includes(p.id));
  const shown = present.slice(0, 5);
  const visualRecipe = meal.recipe ?? (meal.kind === 'leftovers' ? (meal.leftoversOf?.recipe ?? null) : null);
  const meta = [minutes ? formatMinutes(minutes) : null, meal.servings > 0 && meal.kind === 'recipe' && meal.recipe ? `${formatNumber(meal.servings, 2)}${NBSP}p.` : null].filter(Boolean).join(' · ');

  if (toPlan) {
    return (
      <View style={{ width, height, borderRadius: 9, borderWidth: 1, borderStyle: 'dashed', borderColor: C.lineStrong, alignItems: 'center', justifyContent: 'center', padding: 6 }}>
        <Text style={{ fontSize: 7.5, color: C.inkFaint, textAlign: 'center' }}>À planifier</Text>
      </View>
    );
  }

  return (
    <View style={{ width, height, borderRadius: 9, borderWidth: 0.75, borderColor: C.line, backgroundColor: C.white, padding: 4, opacity: skipped ? 0.55 : 1 }}>
      {visualRecipe ? (
        <DishImage t={t} seed={visualRecipe.title} src={photos[visualRecipe.id] ?? null} width={imgW} height={imgH} radius={6} />
      ) : (
        <FoodArt t={t} seed={meal.kind === 'out' ? 'resto dehors' : 'repas libre'} label={meal.kind === 'out' ? 'Resto' : 'Libre'} width={imgW} height={imgH} radius={6} />
      )}
      <Text style={{ fontFamily: t.fonts.sans, fontWeight: 600, fontSize: 8, lineHeight: 1.22, marginTop: 4, color: C.ink, maxLines: 3, textOverflow: 'ellipsis' }}>{pdfText(mealTitle(meal))}</Text>
      {meta ? <Text style={{ fontSize: 6.8, color: C.inkSoft, marginTop: 1.5 }}>{pdfText(meta)}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 'auto' }}>
        {shown.map((p, i) => (
          <View key={p.id} style={{ marginLeft: i === 0 ? 0 : -2.5 }}>
            <InitialDot t={t} name={p.name} color={personColor(p)} size={10} />
          </View>
        ))}
        {present.length > shown.length && <Text style={{ fontSize: 6.5, color: C.inkSoft, marginLeft: 2 }}>+{present.length - shown.length}</Text>}
        {meal.guests > 0 && <Text style={{ fontSize: 6.5, color: C.inkSoft, marginLeft: 3 }}>{pdfText(`+${meal.guests} inv.`)}</Text>}
        <View style={{ flex: 1 }} />
        {cooked && <Text style={{ fontSize: 6, fontWeight: 800, color: C.basilInk, textTransform: 'uppercase' }}>Cuisiné</Text>}
        {skipped && <Text style={{ fontSize: 6, fontWeight: 800, color: C.tomatoInk, textTransform: 'uppercase' }}>{meal.skippedAction === 'postponed' ? 'Reporté' : 'Annulé'}</Text>}
      </View>
    </View>
  );
}

function BudgetBox({ t, week, width }: { t: PdfTheme; week: WeekDetail; width: number }) {
  const est = week.estimatedCostCents;
  const budget = week.budgetCents;
  const ratio = est !== null && budget ? est / budget : null;
  const color = ratio === null ? C.basil : ratio <= 0.8 ? C.basil : ratio <= 1 ? C.saffron : C.tomato;
  const planned = week.mealCount;
  return (
    <View style={{ width, backgroundColor: C.surface2, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <View>
          <Text style={{ fontWeight: 800, fontSize: 6.5, letterSpacing: 1, color: C.inkFaint, textTransform: 'uppercase' }}>Coût estimé des repas</Text>
          <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize: 20, color: C.ink, marginTop: 1 }}>{est !== null ? pdfText(formatEuros(est)) : '—'}</Text>
        </View>
        <Text style={{ fontSize: 8, color: C.inkSoft, marginBottom: 3 }}>{budget ? pdfText(`budget ${formatEuros(budget, { auto: true })}`) : 'aucun budget'}</Text>
      </View>
      {ratio !== null && (
        <View style={{ height: 5, borderRadius: 2.5, backgroundColor: C.surface3, marginTop: 5 }}>
          <View style={{ width: `${Math.min(100, Math.round(ratio * 100))}%`, height: 5, borderRadius: 2.5, backgroundColor: color }} />
        </View>
      )}
      <Text style={{ fontSize: 7.5, color: ratio !== null && ratio > 1 ? C.tomatoInk : C.inkSoft, marginTop: 4 }}>
        {pdfText(
          [
            budget && est !== null ? (est > budget ? `Dépassement de ${formatEuros(est - budget)}` : `Reste ${formatEuros(budget - est)}`) : null,
            `${planned}${NBSP}${plural(planned, 'repas prévu', 'repas prévus')}`,
            week.cookedCount ? `${week.cookedCount}${NBSP}${plural(week.cookedCount, 'cuisiné')}` : null,
          ]
            .filter(Boolean)
            .join(' · '),
        )}
      </Text>
    </View>
  );
}

function GridPage({ t, week, persons, photos, householdName }: { t: PdfTheme; week: WeekDetail; persons: PdfPerson[]; photos: Record<string, string | null>; householdName: string | null }) {
  const slots = weekSlots(week);
  const days = week.days;
  const dayW = (CONTENT_W - LABEL_W) / 7;
  const cellW = dayW - CELL_GAP;
  const active = persons.filter((p) => p.isActive);
  const info: string[] = [];
  if (week.absences.length) {
    info.push(
      `Absences : ${week.absences
        .map((a) => `${a.personName ?? 'Quelqu’un'} (${a.startDate === a.endDate ? formatDateFr(a.startDate, 'dayShort') : `${formatDateFr(a.startDate, 'dayShort')} – ${formatDateFr(a.endDate, 'dayShort')}`})`)
        .join(', ')}`,
    );
  }
  if (week.usesExpiringItems.length) {
    info.push(`À finir en priorité : ${week.usesExpiringItems.map((i) => i.label + (i.expiryDate ? ` (${formatDateFr(i.expiryDate, 'dayShort')})` : '')).join(', ')}`);
  }
  const infoH = info.length ? 12 + info.length * 11 : 0;
  const headerH = 78;
  const dayHeaderH = 26;
  const available = H - 30 - 44 - headerH - dayHeaderH - infoH;
  const rowH = Math.min(196, Math.floor(available / slots.length) - CELL_GAP);
  const today = todayIso();

  return (
    <Page size="A4" orientation="landscape" style={t.s.pageLandscape}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', height: headerH }}>
        <View style={{ flex: 1, paddingRight: 16 }}>
          <Text style={t.s.eyebrow}>Menus de la semaine</Text>
          <Text style={[t.s.h1, { fontSize: 28, marginTop: 4 }]}>{pdfText(formatWeekRange(week.startDate))}</Text>
          <Text style={[t.s.lead, { fontSize: 10.5, marginTop: 3 }]}>
            {pdfText([householdName, active.length ? `${active.length}${NBSP}${plural(active.length, 'personne')} à table` : null].filter(Boolean).join(' · '))}
          </Text>
        </View>
        <BudgetBox t={t} week={week} width={236} />
      </View>

      {/* En-têtes des jours */}
      <View style={{ flexDirection: 'row', height: dayHeaderH, alignItems: 'flex-end', paddingBottom: 4 }}>
        <View style={{ width: LABEL_W }} />
        {days.map((d) => {
          const isToday = d.date === today;
          return (
            <View key={d.date} style={{ width: cellW, marginRight: CELL_GAP, borderRadius: 7, paddingVertical: 3, paddingHorizontal: 5, backgroundColor: isToday ? C.tomatoSoft : C.surface2 }}>
              <Text style={{ fontWeight: 800, fontSize: 7.5, color: isToday ? C.tomatoInk : C.ink }}>
                {pdfCapitalize(formatDateFr(d.date, 'weekdayShort'))} <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize: 9 }}>{formatDateFr(d.date, 'dayMonth').split(' ')[0]}</Text>
              </Text>
            </View>
          );
        })}
      </View>

      {/* Lignes des créneaux */}
      {slots.map((slot) => {
        const tone = TONES[SLOT_TONE[slot]];
        return (
          <View key={slot} style={{ flexDirection: 'row', marginBottom: CELL_GAP }}>
            <View style={{ width: LABEL_W, height: rowH, paddingRight: 6, justifyContent: 'center' }}>
              <View style={{ backgroundColor: tone.soft, borderRadius: 7, paddingVertical: 4, paddingHorizontal: 3, alignItems: 'center' }}>
                <Text style={{ fontWeight: 800, fontSize: 7, color: tone.ink, textAlign: 'center' }}>{pdfText(slotLabel(slot))}</Text>
              </View>
            </View>
            {days.map((d) => {
              const meal = d.meals.find((m) => m.slot === slot);
              return (
                <View key={d.date} style={{ marginRight: CELL_GAP }}>
                  {meal ? (
                    <MealCell t={t} meal={meal} persons={persons} photos={photos} width={cellW} height={rowH} />
                  ) : (
                    <View style={{ width: cellW, height: rowH, borderRadius: 9, backgroundColor: C.surface2 }} />
                  )}
                </View>
              );
            })}
          </View>
        );
      })}

      {info.length > 0 && (
        <View style={{ marginTop: 4, borderTopWidth: 0.75, borderTopColor: C.line, paddingTop: 5 }}>
          {info.map((line, i) => (
            <Text key={i} style={{ fontSize: 7.5, color: C.inkSoft, maxLines: 1, textOverflow: 'ellipsis' }}>
              {truncateWords(line, 210)}
            </Text>
          ))}
        </View>
      )}
      <PageFooter t={t} label={`Semaine du ${formatWeekRange(week.startDate)}`} landscape />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Pages « jour »
// ---------------------------------------------------------------------------

function DayPage({ t, date, meals, persons, mealRecipes, photos, weekStart }: { t: PdfTheme; date: string; meals: MealDto[]; persons: PdfPerson[]; mealRecipes: Record<string, WeekMealRecipe>; photos: Record<string, string | null>; weekStart: string }) {
  const detailed = detailedMeals(meals, mealRecipes);
  const others = meals.filter((m) => !detailed.includes(m) && !isToPlan(m));
  const n = Math.max(1, detailed.length);
  const gap = 22;
  const colW = (CONTENT_W - gap * (n - 1)) / n;
  const cost = detailed.reduce((sum, m) => sum + (m.estimatedCostCents ?? 0), 0);
  const dayIndex = daysBetween(weekStart, date) + 1;
  return (
    <Page size="A4" orientation="landscape" style={t.s.pageLandscape}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginBottom: 12, borderBottomWidth: 1.2, borderBottomColor: C.tomato, paddingBottom: 6 }}>
        <View style={{ flex: 1 }}>
          <Text style={t.s.eyebrow}>{pdfText(`Jour ${dayIndex} sur 7`)}</Text>
          <Text style={[t.s.h1, { fontSize: 24, marginTop: 3 }]}>{pdfCapitalize(formatDateFr(date, 'day') + ' ' + formatDateFr(date, 'dayMonth').split(' ').slice(1).join(' '))}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontSize: 8.5, color: C.inkSoft }}>
            {pdfText(`${detailed.length}${NBSP}${plural(detailed.length, 'recette')}${cost > 0 ? ` · ~${formatEuros(cost)}` : ''}`)}
          </Text>
          {others.map((m) => (
            <Text key={m.id} style={{ fontSize: 7.5, color: C.inkSoft, marginTop: 1 }}>
              {pdfText(`${slotLabelLong(m.slot)} : ${mealTitle(m)}`)}
            </Text>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        {detailed.map((m, i) => {
          const entry = mealRecipes[m.id];
          const present = persons.filter((p) => m.presentPersonIds.includes(p.id)).map((p) => p.name);
          if (m.guests > 0) present.push(`${m.guests}${NBSP}${plural(m.guests, 'invité')}`);
          const tone = TONES[SLOT_TONE[m.slot]];
          return (
            <View key={m.id} style={{ width: colW, marginLeft: i === 0 ? 0 : gap }}>
              <RecipeCompact
                t={t}
                recipe={entry.recipe}
                photo={photos[entry.recipe.id] ?? entry.photo}
                slotLabel={slotLabelLong(m.slot)}
                slotColor={tone.solid === C.saffron ? C.saffronInk : tone.solid}
                present={present.join(', ')}
                warnings={m.warnings}
                width={colW}
              />
            </View>
          );
        })}
      </View>
      <PageFooter t={t} label={`${pdfCapitalize(formatDateFr(date, 'day'))} · ${portionsText(detailed.reduce((s, m) => s + m.servings, 0))} au total`} landscape />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Annexe : liste de courses
// ---------------------------------------------------------------------------

function ShoppingAnnex({ t, list, reference, weekStart }: { t: PdfTheme; list: ShoppingListDetail | null; reference: ReferenceData | null; weekStart: string }) {
  if (!list || list.items.length === 0) {
    return (
      <Page size="A4" orientation="landscape" style={t.s.pageLandscape}>
        <Text style={t.s.eyebrow}>Annexe</Text>
        <Text style={[t.s.h1, { fontSize: 24, marginTop: 3 }]}>Liste de courses</Text>
        <View style={{ marginTop: 40, alignItems: 'center' }}>
          <Text style={t.s.h2}>{list ? 'La liste de cette semaine est vide' : 'Pas encore de liste pour cette semaine'}</Text>
          <Text style={[t.s.small, { marginTop: 6, textAlign: 'center' }]}>
            {pdfText(`Dans Kourses, ouvrez « Courses » puis générez la liste depuis les menus du ${formatDateFr(weekStart, 'dayMonth')} au ${formatDateFr(addDays(weekStart, 6), 'dayMonth')}.`)}
          </Text>
        </View>
        <PageFooter t={t} label="Liste de courses" landscape />
      </Page>
    );
  }
  const gap = 14;
  const layout = layoutShopping(list, reference, { columns: 3, contentWidth: CONTENT_W, gap, firstCapacity: 384, capacity: 466 });
  return (
    <>
      {layout.pages.map((columns, pageIndex) => (
        <Page key={pageIndex} size="A4" orientation="landscape" style={t.s.pageLandscape}>
          {pageIndex === 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12 }}>
              <View style={{ flex: 1, paddingRight: 16 }}>
                <Text style={t.s.eyebrow}>Annexe</Text>
                <Text style={[t.s.h1, { fontSize: 24, marginTop: 3 }]}>Liste de courses</Text>
                <Text style={[t.s.lead, { fontSize: 10, marginTop: 3 }]}>{pdfText(shoppingSubtitle(list))}</Text>
              </View>
              <ShoppingSummary t={t} list={list} width={236} />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', marginBottom: 10 }}>
              <Text style={t.s.h3}>Liste de courses</Text>
              <Text style={{ fontSize: 8, color: C.inkSoft, marginLeft: 8 }}>(suite)</Text>
            </View>
          )}
          <ShoppingColumns t={t} columns={columns} columnWidth={layout.columnWidth} gap={gap} list={list} reference={reference} />
          <PageFooter t={t} label="Liste de courses" landscape />
        </Page>
      ))}
    </>
  );
}

export function WeekPdf({ t, week, reference, householdName, persons, mealRecipes, photos, list }: WeekPdfProps) {
  const dayPages = week.days.filter((d) => detailedMeals(d.meals, mealRecipes).length > 0);
  return (
    <Document
      title={pdfText(`Menus de la semaine du ${formatWeekRange(week.startDate)}`)}
      author={householdName ? pdfText(householdName) : 'Kourses'}
      subject="Menus de la semaine"
      creator="Kourses"
      producer="Kourses"
      language="fr-FR"
    >
      <GridPage t={t} week={week} persons={persons} photos={photos} householdName={householdName} />
      {dayPages.map((d) => (
        <DayPage key={d.date} t={t} date={d.date} meals={d.meals} persons={persons} mealRecipes={mealRecipes} photos={photos} weekStart={week.startDate} />
      ))}
      <ShoppingAnnex t={t} list={list} reference={reference} weekStart={week.startDate} />
    </Document>
  );
}
