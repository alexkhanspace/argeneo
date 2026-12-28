import { useEffect, useRef } from 'react';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  CatalogImportDto,
  CatalogStats,
  CreateProductRequest,
  FreshPackResponse,
  Paged,
  PriceSource,
  ProductDetail,
  ProductSearchQuery,
  ProductSummary,
  UpdateProductRequest,
} from '@shared/api-types';
import { api } from '@/api/client';
import { qk } from '@/api/queryKeys';

/**
 * Hooks du module catalogue (produits Leclerc, produits personnels, imports CSV).
 *
 *   const search = useProductSearch({ q: 'penne', food: true });
 *   const items = search.data?.pages.flatMap((p) => p.items) ?? [];
 *   if (search.hasNextPage) search.fetchNextPage();
 */

/** Filtres d'une recherche (la page est gérée par la pagination infinie). */
export type ProductFilters = Omit<ProductSearchQuery, 'page'>;

/** Taille de page par défaut des recherches. */
export const PRODUCT_PAGE_SIZE = 30;

/** Retire les filtres vides pour que deux recherches équivalentes partagent le même cache. */
function normalizeFilters(f: ProductFilters): ProductFilters {
  const out: ProductFilters = {};
  const q = f.q?.trim();
  if (q) out.q = q;
  if (f.rayon) out.rayon = f.rayon;
  if (f.food !== undefined) out.food = f.food;
  if (f.availableOnly !== undefined && f.availableOnly !== true) out.availableOnly = f.availableOnly;
  if (f.custom !== undefined) out.custom = f.custom;
  out.pageSize = f.pageSize ?? PRODUCT_PAGE_SIZE;
  return out;
}

/** Produits d'un résultat paginé infini, dans l'ordre. */
export function flattenPages(data: { pages: Paged<ProductSummary>[] } | undefined): ProductSummary[] {
  if (!data) return [];
  const seen = new Set<number>();
  const out: ProductSummary[] = [];
  for (const page of data.pages) {
    for (const p of page.items) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}

/**
 * Recherche paginée « infinie » dans le catalogue (produits personnels inclus).
 * Les résultats précédents restent affichés pendant le chargement d'une nouvelle recherche.
 */
export function useProductSearch(filters: ProductFilters, opts: { enabled?: boolean } = {}) {
  const f = normalizeFilters(filters);
  return useInfiniteQuery({
    queryKey: qk.products({ ...f, mode: 'infinite' }),
    queryFn: ({ pageParam, signal }) => api.get<Paged<ProductSummary>>('/catalog/products', { ...f, page: pageParam }, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
    staleTime: 60_000,
  });
}

/** Fiche complète d'un produit (offres, historique des prix, nutrition). */
export function useProduct(id: number | null | undefined) {
  const valid = typeof id === 'number' && Number.isInteger(id) && id > 0;
  return useQuery({
    queryKey: qk.product(valid ? id : 0),
    queryFn: ({ signal }) => api.get<ProductDetail>(`/catalog/products/${id}`, undefined, signal),
    enabled: valid,
  });
}

/**
 * Invalide tout ce qui dépend des prix ou des produits : catalogue, listes de courses,
 * recettes (coûts estimés), semaines (budget), correspondances ingrédient → produit.
 */
export function invalidateProductDependents(qc: QueryClient): void {
  const prefixes = new Set<unknown>([qk.recipe('')[0], qk.week('')[0], qk.ingredientMatch('')[0]]);
  void qc.invalidateQueries({ queryKey: qk.products() });
  void qc.invalidateQueries({ queryKey: qk.catalogStats() });
  void qc.invalidateQueries({ queryKey: qk.shopping() });
  void qc.invalidateQueries({ queryKey: qk.recipes() });
  void qc.invalidateQueries({ queryKey: qk.weeks() });
  void qc.invalidateQueries({ predicate: (q) => prefixes.has(q.queryKey[0]) });
}

/** Correction d'un produit (contenance, rayon ; libellé et prix pour un produit personnel). */
export function useUpdateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateProductRequest & { id: number }) => api.patch<ProductDetail>(`/catalog/products/${id}`, body),
    onSuccess: (detail) => {
      qc.setQueryData(qk.product(detail.id), detail);
      invalidateProductDependents(qc);
    },
  });
}

/** Création d'un produit personnel du foyer (vrac, coupe, produit introuvable dans l'export). */
export function useCreateCustomProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProductRequest) => api.post<ProductDetail>('/catalog/products', body),
    onSuccess: (detail) => {
      qc.setQueryData(qk.product(detail.id), detail);
      void qc.invalidateQueries({ queryKey: qk.products() });
      void qc.invalidateQueries({ queryKey: qk.catalogStats() });
    },
  });
}

/** Suppression d'un produit personnel. */
export function useDeleteProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.del(`/catalog/products/${id}`),
    onSuccess: (_void, id) => {
      qc.removeQueries({ queryKey: qk.product(id) });
      invalidateProductDependents(qc);
    },
  });
}

/** Compléter un produit avec Open Food Facts (nutrition, allergènes, Nutri-Score, photo). */
export function useEnrichProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.post<ProductDetail>(`/catalog/products/${id}/enrich`),
    onSuccess: (detail) => {
      qc.setQueryData(qk.product(detail.id), detail);
      void qc.invalidateQueries({ queryKey: qk.products() });
      void qc.invalidateQueries({ queryKey: qk.catalogStats() });
    },
  });
}

/** Ajoute les produits frais courants à prix indicatifs (idempotent). */
export function useFreshPack() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<FreshPackResponse>('/catalog/fresh-pack'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.products() });
      void qc.invalidateQueries({ queryKey: qk.catalogStats() });
    },
  });
}

/** État du catalogue (nombre de produits, dernière mise à jour par source, rayons). */
export function useCatalogStats() {
  return useQuery({
    queryKey: qk.catalogStats(),
    queryFn: ({ signal }) => api.get<CatalogStats>('/catalog/stats', undefined, signal),
    staleTime: 60_000,
  });
}

/** Intervalle de suivi d'un import en cours (ms). */
const IMPORT_POLL_MS = 1000;

/** Rafraîchit les données du catalogue quand un import passe de « en cours » à terminé. */
function useImportCompletion(imports: CatalogImportDto[] | undefined) {
  const qc = useQueryClient();
  const running = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!imports) return;
    let finished = false;
    for (const imp of imports) {
      if (imp.status === 'running') running.current.add(imp.id);
      else if (running.current.delete(imp.id)) finished = true;
    }
    if (finished) {
      void qc.invalidateQueries({ queryKey: qk.catalogImports() });
      invalidateProductDependents(qc);
    }
  }, [imports, qc]);
}

/** Historique des imports (20 plus récents), rafraîchi toutes les 3 s tant qu'un import tourne (le détail se suit avec useCatalogImport). */
export function useCatalogImports() {
  const query = useQuery({
    queryKey: qk.catalogImports(),
    queryFn: ({ signal }) => api.get<CatalogImportDto[]>('/catalog/imports', undefined, signal),
    refetchInterval: (q) => (q.state.data?.some((i) => i.status === 'running') ? IMPORT_POLL_MS * 3 : false),
  });
  useImportCompletion(query.data);
  return query;
}

/** Suivi d'un import précis (polling tant que `status` = running). */
export function useCatalogImport(id: string | null | undefined) {
  const query = useQuery({
    queryKey: [...qk.catalogImports(), id ?? ''] as const,
    queryFn: ({ signal }) => api.get<CatalogImportDto>(`/catalog/imports/${id}`, undefined, signal),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data?.status === 'running' ? IMPORT_POLL_MS : false),
  });
  useImportCompletion(query.data ? [query.data] : undefined);
  return query;
}

/** Envoi d'un export CSV Leclerc (owner uniquement) ; le traitement continue en tâche de fond (202). */
export function useImportCatalog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ file, source }: { file: File; source: PriceSource | 'auto' }) => {
      const form = new FormData();
      // Le champ « source » précède le fichier : le serveur le lit avant de recevoir le flux.
      // « auto » : export complet (colonne « site ») dont chaque ligne indique sa source.
      if (source !== 'auto') form.append('source', source);
      form.append('file', file, file.name);
      return api.upload<CatalogImportDto>('/catalog/import', form);
    },
    onSuccess: (created) => {
      qc.setQueryData<CatalogImportDto[]>(qk.catalogImports(), (prev) => [created, ...(prev ?? []).filter((i) => i.id !== created.id)]);
      qc.setQueryData([...qk.catalogImports(), created.id], created);
      void qc.invalidateQueries({ queryKey: qk.catalogImports(), exact: true });
    },
  });
}
