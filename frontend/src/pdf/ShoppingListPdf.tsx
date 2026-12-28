/** PDF d'une liste de courses (A4 portrait, deux colonnes par rayon, cases à cocher). */
import { Document, Page, Text, View } from '@react-pdf/renderer';
import type { ReferenceData, ShoppingListDetail } from '@shared/api-types';
import { addDays, formatDateFr, formatIsoDay, NBSP, plural } from '@/lib/format';
import { PageFooter } from './primitives';
import { layoutShopping, ShoppingColumns, ShoppingSummary } from './shopping';
import { pdfText } from './text';
import { A4, C, type PdfTheme } from './theme';

export interface ShoppingListPdfProps {
  t: PdfTheme;
  list: ShoppingListDetail;
  reference: ReferenceData | null;
  householdName: string | null;
}

const CONTENT_WIDTH = A4.width - 80;
const GAP = 16;
const SUMMARY_WIDTH = 176;

/** « Semaine du 28 déc. au 3 janv. » ou date de création / des courses. */
export function shoppingSubtitle(list: ShoppingListDetail): string {
  const count = `${list.itemCount}${NBSP}${plural(list.itemCount, 'article')}`;
  if (list.weekStartDate) {
    return `Menus du ${formatDateFr(list.weekStartDate, 'dayMonth')} au ${formatDateFr(addDays(list.weekStartDate, 6), 'dayMonth')} · ${count}`;
  }
  if (list.status === 'done' && list.completedAt) return `Courses du ${formatDateFr(formatIsoDay(list.completedAt), 'long')} · ${count}`;
  return `Créée le ${formatDateFr(formatIsoDay(list.createdAt), 'long')} · ${count}`;
}

export function ShoppingListPdf({ t, list, reference, householdName }: ShoppingListPdfProps) {
  const layout = layoutShopping(list, reference, { columns: 2, contentWidth: CONTENT_WIDTH, gap: GAP, firstCapacity: 572, capacity: 694 });
  const checked = list.checkedCount;
  return (
    <Document title={pdfText(list.title)} author={householdName ? pdfText(householdName) : 'Kourses'} subject="Liste de courses" creator="Kourses" producer="Kourses" language="fr-FR">
      {layout.pages.map((columns, pageIndex) => (
        <Page key={pageIndex} size="A4" style={t.s.page}>
          {pageIndex === 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 16 }}>
              <View style={{ flex: 1, paddingRight: 18 }}>
                <Text style={t.s.eyebrow}>Liste de courses</Text>
                <Text style={[t.s.h1, { marginTop: 6 }]}>{pdfText(list.title)}</Text>
                <Text style={[t.s.lead, { marginTop: 6, fontSize: 11 }]}>{pdfText(shoppingSubtitle(list))}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 }}>
                  {list.byRayon.length > 0 && (
                    <Text style={{ fontSize: 8, color: C.inkSoft, marginRight: 12 }}>{pdfText(`${list.byRayon.length}${NBSP}${plural(list.byRayon.length, 'rayon')}, dans l’ordre du magasin`)}</Text>
                  )}
                  {checked > 0 && <Text style={{ fontSize: 8, color: C.basilInk, fontWeight: 600 }}>{pdfText(`${checked}${NBSP}déjà dans le caddie`)}</Text>}
                </View>
              </View>
              <ShoppingSummary t={t} list={list} width={SUMMARY_WIDTH} />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'baseline', marginBottom: 12 }}>
              <Text style={t.s.h3}>{pdfText(list.title)}</Text>
              <Text style={{ fontSize: 8, color: C.inkSoft, marginLeft: 8 }}>(suite)</Text>
            </View>
          )}
          {list.items.length === 0 ? (
            <View style={{ marginTop: 40, alignItems: 'center' }}>
              <Text style={t.s.h2}>Cette liste est vide</Text>
              <Text style={[t.s.small, { marginTop: 6 }]}>Ajoutez des articles ou générez-la depuis les menus de la semaine.</Text>
            </View>
          ) : (
            <ShoppingColumns t={t} columns={columns} columnWidth={layout.columnWidth} gap={GAP} list={list} reference={reference} />
          )}
          <PageFooter t={t} label={list.title} />
        </Page>
      ))}
    </Document>
  );
}
