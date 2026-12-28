/**
 * Livre de recettes (A4 portrait) : couverture « Nos recettes — <foyer> », sommaire par type de
 * plat (liens internes + numéros de page), puis une recette par page pour ses portions par défaut.
 */
import { Document, Link, Page, Text, View } from '@react-pdf/renderer';
import type { RecipeCourse, RecipeDetail, ReferenceData } from '@shared/api-types';
import { formatDateFr, NBSP, plural, todayIso } from '@/lib/format';
import { Brand, DishImage, PageFooter } from './primitives';
import { courseLabel, RecipeSheet } from './recipe';
import { pdfCapitalize, pdfText } from './text';
import { C, type PdfTheme } from './theme';

/** Ordre des chapitres du livre. */
const COURSE_ORDER: RecipeCourse[] = ['starter', 'soup', 'salad', 'main', 'side', 'dessert', 'breakfast', 'snack'];

const CHAPTER_LABEL: Record<RecipeCourse, string> = {
  starter: 'Entrées',
  soup: 'Soupes',
  salad: 'Salades',
  main: 'Plats',
  side: 'Accompagnements',
  dessert: 'Desserts',
  breakfast: 'Petits-déjeuners',
  snack: 'Goûters',
};

export interface BookEntry {
  recipe: RecipeDetail;
  photo: string | null;
}

/** Recettes regroupées par chapitre, dans l'ordre du livre (titres triés à la française). */
export function bookChapters(entries: BookEntry[]): { course: RecipeCourse; entries: BookEntry[] }[] {
  const byCourse = new Map<RecipeCourse, BookEntry[]>();
  for (const e of entries) {
    const list = byCourse.get(e.recipe.course) ?? [];
    list.push(e);
    byCourse.set(e.recipe.course, list);
  }
  const order = [...COURSE_ORDER, ...[...byCourse.keys()].filter((c) => !COURSE_ORDER.includes(c))];
  return order
    .filter((c) => byCourse.has(c))
    .map((course) => ({ course, entries: (byCourse.get(course) ?? []).sort((a, b) => a.recipe.title.localeCompare(b.recipe.title, 'fr', { sensitivity: 'base' })) }));
}

export const anchorOf = (id: string) => `recette-${id}`;

export interface RecipeBookPdfProps {
  t: PdfTheme;
  householdName: string;
  entries: BookEntry[];
  reference: ReferenceData | null;
  /** Numéros de page des recettes (2ᵉ passe) ; null au premier rendu. */
  pageNumbers: Record<string, number> | null;
  /** Relevé des numéros de page pendant le premier rendu. */
  onRecipePage?: (recipeId: string, pageNumber: number) => void;
}

function Cover({ t, householdName, entries }: { t: PdfTheme; householdName: string; entries: BookEntry[] }) {
  const tiles = entries.filter((e) => e.photo).concat(entries.filter((e) => !e.photo)).slice(0, 6);
  const tileW = 148;
  const tileH = 111;
  const rotations = [-4, 3, -2, 4, -3, 2];
  const offsets = [0, 18, 6, 14, 2, 20];
  const count = entries.length;
  return (
    <Page size="A4" style={{ fontFamily: t.fonts.sans, backgroundColor: C.canvas, color: C.ink, padding: 0 }}>
      {/* Formes de fond */}
      <View style={{ position: 'absolute', top: -120, right: -140, width: 420, height: 420, borderRadius: 210, backgroundColor: C.tomatoSoft }} />
      <View style={{ position: 'absolute', bottom: -160, left: -120, width: 460, height: 460, borderRadius: 230, backgroundColor: C.saffronSoft }} />
      <View style={{ position: 'absolute', top: 300, left: -60, width: 160, height: 160, borderRadius: 80, backgroundColor: C.basilSoft }} />

      <View style={{ paddingTop: 56, paddingHorizontal: 50 }}>
        <Brand t={t} size={15} />
      </View>

      {/* Mosaïque de plats */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', paddingHorizontal: 30, marginTop: 96 }}>
        {tiles.map((e, i) => (
          <View
            key={e.recipe.id}
            style={{
              margin: 6,
              marginTop: 6 + offsets[i % offsets.length],
              transform: `rotate(${rotations[i % rotations.length]}deg)`,
              padding: 5,
              backgroundColor: '#ffffff',
              borderRadius: 18,
            }}
          >
            <DishImage t={t} seed={e.recipe.title} src={e.photo} width={tileW} height={tileH} radius={14} />
          </View>
        ))}
      </View>

      <View style={{ position: 'absolute', left: 50, right: 50, bottom: 88 }}>
        <Text style={{ fontFamily: t.fonts.sans, fontWeight: 800, fontSize: 9, letterSpacing: 2, color: C.tomatoInk, textTransform: 'uppercase' }}>Livre de recettes</Text>
        <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize: 58, lineHeight: 1, color: C.ink, marginTop: 10 }}>Nos recettes</Text>
        <Text style={{ fontFamily: t.fonts.display, fontWeight: 400, fontSize: 24, color: C.inkSoft, marginTop: 8 }}>{pdfText(`— ${householdName}`)}</Text>
        <Text style={{ fontSize: 10, color: C.inkSoft, marginTop: 18 }}>
          {pdfText(`${count}${NBSP}${plural(count, 'recette')} · ${pdfCapitalize(formatDateFr(todayIso(), 'monthYear'))}`)}
        </Text>
      </View>
    </Page>
  );
}

function TableOfContents({ t, chapters, pageNumbers, reference }: { t: PdfTheme; chapters: ReturnType<typeof bookChapters>; pageNumbers: Record<string, number> | null; reference: ReferenceData | null }) {
  return (
    <Page size="A4" style={t.s.page}>
      <Text style={t.s.eyebrow}>Sommaire</Text>
      <Text style={[t.s.h1, { marginTop: 6, marginBottom: 18 }]}>Au menu de ce livre</Text>
      {chapters.map((chapter) => (
        <View key={chapter.course} style={{ marginBottom: 14 }}>
          <View wrap={false} style={{ flexDirection: 'row', alignItems: 'baseline', borderBottomWidth: 1.2, borderBottomColor: C.tomato, paddingBottom: 3, marginBottom: 4 }}>
            <Text style={t.s.h3}>{pdfText(CHAPTER_LABEL[chapter.course] ?? courseLabel(chapter.course, reference))}</Text>
            <Text style={{ fontSize: 8, color: C.inkFaint, marginLeft: 6 }}>{pdfText(`${chapter.entries.length}${NBSP}${plural(chapter.entries.length, 'recette')}`)}</Text>
          </View>
          {chapter.entries.map((e) => (
            <Link key={e.recipe.id} src={`#${anchorOf(e.recipe.id)}`} style={{ textDecoration: 'none', color: C.ink }}>
              <View wrap={false} style={{ flexDirection: 'row', alignItems: 'flex-end', paddingVertical: 3.5 }}>
                <Text style={{ fontSize: 10.5, color: C.ink }}>{pdfText(e.recipe.title)}</Text>
                <View style={{ flex: 1, borderBottomWidth: 0.9, borderBottomColor: C.lineStrong, borderBottomStyle: 'dotted', marginHorizontal: 6, marginBottom: 3 }} />
                <Text style={{ width: 26, textAlign: 'right', fontFamily: t.fonts.display, fontWeight: 600, fontSize: 10.5, color: C.tomatoInk }}>
                  {pageNumbers?.[e.recipe.id] ? String(pageNumbers[e.recipe.id]) : ''}
                </Text>
              </View>
            </Link>
          ))}
        </View>
      ))}
      <PageFooter t={t} label="Livre de recettes" />
    </Page>
  );
}

export function RecipeBookPdf({ t, householdName, entries, reference, pageNumbers, onRecipePage }: RecipeBookPdfProps) {
  const chapters = bookChapters(entries);
  return (
    <Document title={pdfText(`Nos recettes — ${householdName}`)} author={pdfText(householdName)} subject="Livre de recettes" creator="Kourses" producer="Kourses" language="fr-FR">
      <Cover t={t} householdName={householdName} entries={entries} />
      <TableOfContents t={t} chapters={chapters} pageNumbers={pageNumbers} reference={reference} />
      {chapters.flatMap((chapter) =>
        chapter.entries.map((e) => (
          <Page key={e.recipe.id} size="A4" style={t.s.page}>
            <RecipeSheet
              t={t}
              recipe={e.recipe}
              reference={reference}
              photo={e.photo}
              anchorId={anchorOf(e.recipe.id)}
              onPage={onRecipePage ? (n) => onRecipePage(e.recipe.id, n) : undefined}
            />
            <PageFooter t={t} label={`${CHAPTER_LABEL[chapter.course] ?? ''} · ${e.recipe.title}`} />
          </Page>
        )),
      )}
    </Document>
  );
}
