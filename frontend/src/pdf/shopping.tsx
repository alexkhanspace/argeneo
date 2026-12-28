/**
 * Liste de courses dans un PDF : articles par rayon (ordre de parcours du magasin), pastille de
 * couleur du rayon (pas d'emoji), cases à cocher, quantités et prix ; partagé par le PDF de la
 * liste et l'annexe du PDF de la semaine.
 */
import { Text, View } from '@react-pdf/renderer';
import type { RayonCode, RayonRef, ReferenceData, ShoppingItemDto, ShoppingListDetail } from '@shared/api-types';
import { formatEuros, NBSP, plural } from '@/lib/format';
import { layoutColumns, type ColumnBlock } from './columns';
import { CheckBox, Dot } from './primitives';
import { pdfText } from './text';
import { C, type PdfTheme } from './theme';

const RAYON_FALLBACK: Record<string, string> = { autre: 'Autres' };

export function rayonInfo(code: RayonCode, reference: ReferenceData | null): Pick<RayonRef, 'label' | 'color' | 'order'> {
  const ref = reference?.rayons.find((r) => r.code === code);
  return { label: ref?.label ?? RAYON_FALLBACK[code] ?? code, color: ref?.color ?? C.inkFaint, order: ref?.order ?? 999 };
}

/** Texte secondaire d'un article : quantité, produit Leclerc, note. */
function itemDetail(item: ShoppingItemDto): string {
  const parts: string[] = [];
  if (item.quantityText) parts.push(item.quantityText);
  else if (item.packages > 1) parts.push(`${item.packages}${NBSP}×`);
  if (item.product && item.product.label.toLowerCase() !== item.label.toLowerCase()) parts.push(item.product.label);
  if (item.note) parts.push(item.note);
  return pdfText(parts.join(' · '));
}

/** Hauteur estimée d'une ligne (points) pour une colonne de `width` points (légère marge de sécurité). */
function itemHeight(item: ShoppingItemDto, width: number): number {
  const textWidth = Math.max(80, width - 64);
  const labelChars = Math.max(14, Math.floor(textWidth / (9 * 0.56)));
  const detailChars = Math.max(16, Math.floor(textWidth / (7.5 * 0.53)));
  const labelLines = Math.max(1, Math.ceil(pdfText(item.label).length / labelChars));
  const detail = itemDetail(item);
  const detailLines = detail ? Math.ceil(detail.length / detailChars) : 0;
  return 6.5 + labelLines * 11.6 + detailLines * 9.7;
}

const HEADER_HEIGHT = 31;

export interface ShoppingLayout {
  pages: ColumnBlock<ShoppingItemDto>[][][];
  columnWidth: number;
}

/** Répartit les articles par rayon en colonnes et en pages. */
export function layoutShopping(list: ShoppingListDetail, reference: ReferenceData | null, opts: { columns: number; contentWidth: number; gap: number; firstCapacity: number; capacity: number }): ShoppingLayout {
  const columnWidth = (opts.contentWidth - opts.gap * (opts.columns - 1)) / opts.columns;
  const byRayon = new Map<RayonCode, ShoppingItemDto[]>();
  for (const item of list.items) {
    const arr = byRayon.get(item.rayon) ?? [];
    arr.push(item);
    byRayon.set(item.rayon, arr);
  }
  const order = list.byRayon.map((r) => r.rayon);
  for (const code of byRayon.keys()) if (!order.includes(code)) order.push(code);
  order.sort((a, b) => {
    const ia = list.byRayon.findIndex((r) => r.rayon === a);
    const ib = list.byRayon.findIndex((r) => r.rayon === b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    return rayonInfo(a, reference).order - rayonInfo(b, reference).order;
  });
  const groups = order.map((code) => ({ key: code, items: byRayon.get(code) ?? [] }));
  const pages = layoutColumns(groups, {
    columns: opts.columns,
    firstCapacity: opts.firstCapacity,
    capacity: opts.capacity,
    headerHeight: HEADER_HEIGHT,
    itemHeight: (item) => itemHeight(item, columnWidth),
  });
  return { pages, columnWidth };
}

function RayonHeader({ t, code, list, reference, continued }: { t: PdfTheme; code: RayonCode; list: ShoppingListDetail; reference: ReferenceData | null; continued: boolean }) {
  const info = rayonInfo(code, reference);
  const totals = list.byRayon.find((r) => r.rayon === code);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface2, borderRadius: 7, paddingVertical: 3.5, paddingHorizontal: 7, marginBottom: 3, marginTop: 2 }}>
      <Dot color={info.color} size={8} />
      <Text style={{ fontFamily: t.fonts.sans, fontWeight: 800, fontSize: 8.5, color: C.ink, marginLeft: 6, flex: 1 }}>
        {pdfText(info.label)}
        {continued ? <Text style={{ fontWeight: 400, color: C.inkSoft }}> (suite)</Text> : null}
      </Text>
      {!continued && totals ? (
        <Text style={{ fontSize: 7.5, color: C.inkSoft }}>
          {pdfText(`${totals.count}${NBSP}${plural(totals.count, 'article')}${totals.estimatedCents > 0 ? ` · ${formatEuros(totals.estimatedCents)}` : ''}`)}
        </Text>
      ) : null}
    </View>
  );
}

function ItemRow({ item }: { item: ShoppingItemDto }) {
  const detail = itemDetail(item);
  return (
    <View wrap={false} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 2.6, paddingHorizontal: 4, borderBottomWidth: 0.5, borderBottomColor: C.line }}>
      <View style={{ marginTop: 1.4, marginRight: 7 }}>
        <CheckBox size={9} checked={item.checked} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 9, fontWeight: 600, lineHeight: 1.3, color: item.checked ? C.inkFaint : C.ink, textDecoration: item.checked ? 'line-through' : 'none' }}>{pdfText(item.label)}</Text>
        {detail ? <Text style={{ fontSize: 7.5, color: C.inkSoft, lineHeight: 1.28 }}>{detail}</Text> : null}
      </View>
      <Text style={{ fontSize: 8.5, fontWeight: 600, color: item.estimatedCents === null ? C.inkFaint : C.ink, marginLeft: 6, marginTop: 0.5 }}>
        {item.estimatedCents === null ? '—' : pdfText(formatEuros(item.estimatedCents))}
      </Text>
    </View>
  );
}

/** Colonnes d'une page de liste de courses. */
export function ShoppingColumns({ t, columns, columnWidth, gap, list, reference }: { t: PdfTheme; columns: ColumnBlock<ShoppingItemDto>[][]; columnWidth: number; gap: number; list: ShoppingListDetail; reference: ReferenceData | null }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      {columns.map((blocks, ci) => (
        <View key={ci} style={{ width: columnWidth, marginLeft: ci === 0 ? 0 : gap }}>
          {blocks.map((block, bi) => (
            <View key={`${block.key}-${bi}`} style={{ marginBottom: 6 }}>
              <RayonHeader t={t} code={block.key as RayonCode} list={list} reference={reference} continued={block.continued} />
              {block.items.map((item) => (
                <ItemRow key={item.id} item={item} />
              ))}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** Synthèse chiffrée : total, budget, alimentaire / non alimentaire, articles sans prix. */
export function ShoppingSummary({ t, list, width }: { t: PdfTheme; list: ShoppingListDetail; width: number }) {
  const budget = list.budgetCents ?? null;
  const total = list.estimatedCents;
  const ratio = budget && budget > 0 ? total / budget : null;
  const barColor = ratio === null ? C.basil : ratio <= 0.8 ? C.basil : ratio <= 1 ? C.saffron : C.tomato;
  const status = budget && budget > 0 ? (total > budget ? `Dépassement de ${formatEuros(total - budget)}` : `Reste ${formatEuros(budget - total)} sur ${formatEuros(budget, { auto: true })}`) : 'Aucun budget défini';
  return (
    <View style={{ width, backgroundColor: C.surface2, borderRadius: 12, padding: 12 }}>
      <Text style={{ fontWeight: 800, fontSize: 7, letterSpacing: 1, color: C.inkFaint, textTransform: 'uppercase' }}>Total estimé</Text>
      <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize: 24, color: C.ink, marginTop: 2 }}>{pdfText(formatEuros(total))}</Text>
      {ratio !== null && (
        <View style={{ height: 5, borderRadius: 2.5, backgroundColor: C.surface3, marginTop: 6 }}>
          <View style={{ width: `${Math.min(100, Math.round(ratio * 100))}%`, height: 5, borderRadius: 2.5, backgroundColor: barColor }} />
        </View>
      )}
      <Text style={{ fontSize: 8, color: ratio !== null && ratio > 1 ? C.tomatoInk : C.inkSoft, marginTop: 4, fontWeight: 600 }}>{pdfText(status)}</Text>
      <Text style={{ fontSize: 7.5, color: C.inkSoft, marginTop: 4 }}>
        {pdfText(list.nonFoodEstimatedCents > 0 ? `Alimentaire ${formatEuros(list.foodEstimatedCents)} · non alimentaire ${formatEuros(list.nonFoodEstimatedCents)}` : 'Uniquement de l’alimentaire')}
      </Text>
      {list.unpricedCount ? (
        <Text style={{ fontSize: 7.5, color: C.inkFaint, marginTop: 2 }}>{pdfText(`${list.unpricedCount}${NBSP}${plural(list.unpricedCount, 'article')} sans prix (non compté${list.unpricedCount > 1 ? 's' : ''})`)}</Text>
      ) : null}
    </View>
  );
}
