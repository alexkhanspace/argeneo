/**
 * Mise en colonnes d'une liste groupée (articles par rayon) sur plusieurs pages, sans couper
 * un en-tête de groupe de son premier article. react-pdf ne gère pas les colonnes de texte :
 * on répartit à l'avance d'après une estimation de hauteur de chaque ligne.
 */

export interface Group<T> {
  key: string;
  items: T[];
}

export interface ColumnBlock<T> {
  key: string;
  items: T[];
  /** Suite d'un groupe commencé dans la colonne précédente. */
  continued: boolean;
}

export interface ColumnLayoutOptions<T> {
  columns: number;
  /** Hauteur disponible par colonne sur la première page (points). */
  firstCapacity: number;
  /** Hauteur disponible par colonne sur les pages suivantes. */
  capacity: number;
  /** Hauteur d'un en-tête de groupe (marge comprise). */
  headerHeight: number;
  /** Hauteur estimée d'une ligne. */
  itemHeight: (item: T) => number;
}

/** Pages → colonnes → blocs. Toujours au moins une page (éventuellement vide). */
export function layoutColumns<T>(groups: Group<T>[], opts: ColumnLayoutOptions<T>): ColumnBlock<T>[][][] {
  const pages: ColumnBlock<T>[][][] = [];
  let page: ColumnBlock<T>[][] = [];
  let column: ColumnBlock<T>[] = [];
  let remaining = opts.firstCapacity;

  const pageCapacity = () => (pages.length === 0 ? opts.firstCapacity : opts.capacity);
  const nextColumn = () => {
    page.push(column);
    column = [];
    if (page.length >= opts.columns) {
      pages.push(page);
      page = [];
    }
    remaining = pageCapacity();
  };

  for (const group of groups) {
    if (group.items.length === 0) continue;
    let index = 0;
    let continued = false;
    while (index < group.items.length) {
      const first = opts.itemHeight(group.items[index]);
      // L'en-tête et au moins une ligne doivent tenir ensemble (sauf colonne vide : on force).
      if (remaining < opts.headerHeight + first && column.length > 0) {
        nextColumn();
        continue;
      }
      const block: ColumnBlock<T> = { key: group.key, items: [], continued };
      remaining -= opts.headerHeight;
      while (index < group.items.length) {
        const h = opts.itemHeight(group.items[index]);
        if (block.items.length > 0 && h > remaining) break;
        block.items.push(group.items[index]);
        remaining -= h;
        index++;
      }
      column.push(block);
      if (index < group.items.length) {
        continued = true;
        nextColumn();
      }
    }
  }
  if (column.length > 0) page.push(column);
  if (page.length > 0) pages.push(page);
  if (pages.length === 0) pages.push([]);
  return pages;
}
