/**
 * Synchronisation de la liste de courses, pensée pour le magasin (réseau capricieux).
 *
 * Toute modification d'article (ajout, coche, paquets, note, produit, suppression) passe par une
 * FILE PERSISTÉE (localStorage) :
 *   1. elle est appliquée aussitôt au cache TanStack Query (optimiste, même hors ligne) ;
 *   2. elle est envoyée au serveur dans l'ordre, une à une ;
 *   3. sans réseau (ou si la requête échoue faute de connexion), elle reste en file et est rejouée
 *      au retour du réseau (onlineManager de TanStack Query), au retour sur l'onglet, à intervalle
 *      croissant, ou au prochain lancement de l'application.
 * Les lectures de liste superposent les modifications encore en file (applyPendingOps) : un
 * rafraîchissement ne fait jamais « décocher » un article coché hors ligne.
 * La dernière liste en cours reçue du serveur est aussi gardée (instantané) pour un affichage
 * immédiat au lancement hors ligne.
 */
import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AddShoppingItemRequest, MeResponse, ProductSummary, ShoppingItemDto, ShoppingListDetail, UpdateShoppingItemRequest, Uuid } from '@shared/api-types';
import { api, ApiError, errorMessage } from '@/api/client';
import { qk } from '@/api/queryKeys';
import {
  applyPendingOps,
  findMergeTarget,
  isTempId,
  removeItem,
  TEMP_PREFIX,
  upsertItem,
  type AddOp,
  type DeleteOp,
  type PendingOp,
  type UpdateOp,
} from './model';

const QUEUE_KEY = 'kourses:shopping:queue:v1';
const SNAPSHOT_KEY = 'kourses:shopping:snapshot:v1';
const RETRY_DELAYS = [3_000, 10_000, 30_000, 60_000];
const MAX_PACKAGES = 99;

/** Issue d'une modification : envoyée au serveur, ou gardée en file (hors ligne). */
export type SyncOutcome = { status: 'synced'; item?: ShoppingItemDto } | { status: 'queued' };

export interface SyncStatus {
  /** Modifications pas encore confirmées par le serveur. */
  pending: number;
  /** Envoi en cours. */
  syncing: boolean;
  /** Dernier échec réseau (null après un envoi réussi). */
  stalledSince: string | null;
  /** Articles qui ont des modifications non confirmées (identifiants serveur ou provisoires). */
  itemIds: ReadonlySet<string>;
}

interface Waiter {
  resolve: (o: SyncOutcome) => void;
  reject: (e: unknown) => void;
}

// ---------------------------------------------------------------------------
// État (module) et persistance
// ---------------------------------------------------------------------------

let client: QueryClient | null = null;
let householdId: string | null = null;
let ops: PendingOp[] = [];
let inflightId: string | null = null;
let flushing: Promise<void> | null = null;
let syncingFlag = false;
let retryTimer: number | null = null;
let retryIndex = 0;
let status: SyncStatus = { pending: 0, syncing: false, stalledSince: null, itemIds: new Set() };
let loaded = false;
const waiters = new Map<string, Waiter[]>();
const listeners = new Set<() => void>();

/**
 * Identifiants provisoires déjà créés sur le serveur (tempId -> id serveur). L'interface peut encore
 * tenir l'article provisoire (fiche ouverte, confirmation « Retirer », choix d'un produit) quand l'ajout
 * est confirmé : ses modifications suivantes visent alors l'article serveur au lieu d'être perdues.
 */
const RESOLVED_MAX = 200;
let resolvedIds = new Map<string, string>();

function rememberResolved(tempId: string, id: string) {
  resolvedIds.delete(tempId);
  resolvedIds.set(tempId, id);
  while (resolvedIds.size > RESOLVED_MAX) {
    const oldest = resolvedIds.keys().next().value;
    if (oldest === undefined) break;
    resolvedIds.delete(oldest);
  }
}

/** Identifiant serveur d'un article (celui de l'ajout confirmé pour un identifiant provisoire). */
export function resolveItemId(id: string): string {
  return isTempId(id) ? (resolvedIds.get(id) ?? id) : id;
}

function pendingItemIds(): Set<string> {
  return new Set(ops.map((o) => (o.kind === 'add' ? o.tempId : o.itemId)));
}

function emit() {
  status = { pending: ops.length, syncing: syncingFlag, stalledSince: status.stalledSince, itemIds: pendingItemIds() };
  for (const l of listeners) l();
}

function setStalled(stalled: boolean) {
  const next = stalled ? (status.stalledSince ?? new Date().toISOString()) : null;
  if (next !== status.stalledSince) status = { ...status, stalledSince: next };
}

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage plein ou bloqué (navigation privée) : la file reste en mémoire.
  }
}

interface StoredQueue {
  householdId: string | null;
  ops: PendingOp[];
  /** Ajouts confirmés : [tempId, id serveur] (pour les autres onglets et l'interface encore ouverte). */
  resolved?: [string, string][];
}

function persistQueue() {
  writeJson(QUEUE_KEY, ops.length || resolvedIds.size ? ({ householdId, ops, resolved: [...resolvedIds] } satisfies StoredQueue) : null);
}

function loadQueue() {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  const stored = readJson<StoredQueue>(QUEUE_KEY);
  if (stored && Array.isArray(stored.ops)) {
    ops = stored.ops.filter((o) => o && typeof o.opId === 'string');
    householdId = stored.householdId ?? null;
    resolvedIds = new Map(
      (Array.isArray(stored.resolved) ? stored.resolved : []).filter((e): e is [string, string] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string'),
    );
  }
  status = { ...status, pending: ops.length, itemIds: pendingItemIds() };
}

function currentHouseholdId(qc: QueryClient): string | null {
  return qc.getQueryData<MeResponse | null>(qk.me())?.household.id ?? null;
}

/** La file appartient-elle au foyer connecté ? Sinon (autre compte sur l'appareil) elle est abandonnée. */
function checkHousehold(qc: QueryClient) {
  const hid = currentHouseholdId(qc);
  if (!hid) return;
  if (householdId && householdId !== hid && (ops.length || resolvedIds.size)) {
    for (const op of ops) settleWaiters(op.opId, { status: 'queued' });
    ops = [];
    resolvedIds = new Map();
  }
  householdId = hid;
  persistQueue();
}

// ---------------------------------------------------------------------------
// Instantané de la liste en cours (affichage immédiat hors ligne)
// ---------------------------------------------------------------------------

interface Snapshot {
  householdId: string;
  savedAt: number;
  list: ShoppingListDetail;
}

/** Dernière liste en cours reçue du serveur pour ce foyer (sans les modifications en file). */
export function readSnapshot(hid: string | null): Snapshot | null {
  if (!hid || typeof window === 'undefined') return null;
  const s = readJson<Snapshot>(SNAPSHOT_KEY);
  if (!s || s.householdId !== hid || !s.list || !Array.isArray(s.list.items)) return null;
  return s;
}

export function saveSnapshot(hid: string | null, list: ShoppingListDetail) {
  if (!hid) return;
  if (list.status !== 'active') {
    const s = readSnapshot(hid);
    if (s && s.list.id === list.id) writeJson(SNAPSHOT_KEY, null);
    return;
  }
  writeJson(SNAPSHOT_KEY, { householdId: hid, savedAt: Date.now(), list } satisfies Snapshot);
}

function snapshotUpsert(listId: string, item: ShoppingItemDto, tempId?: string) {
  const s = readJson<Snapshot>(SNAPSHOT_KEY);
  if (!s || s.list.id !== listId) return;
  writeJson(SNAPSHOT_KEY, { ...s, list: upsertItem(s.list, item, tempId) });
}

function snapshotRemove(itemId: string) {
  const s = readJson<Snapshot>(SNAPSHOT_KEY);
  if (!s || !s.list.items.some((i) => i.id === itemId)) return;
  writeJson(SNAPSHOT_KEY, { ...s, list: removeItem(s.list, itemId) });
}

// ---------------------------------------------------------------------------
// Cache TanStack Query
// ---------------------------------------------------------------------------

function isListDetail(data: unknown): data is ShoppingListDetail {
  return !!data && typeof data === 'object' && Array.isArray((data as ShoppingListDetail).items) && typeof (data as ShoppingListDetail).id === 'string';
}

/** Listes détaillées en cache (liste en cours + listes ouvertes par identifiant). */
export function cachedLists(qc: QueryClient): ShoppingListDetail[] {
  return qc
    .getQueriesData<unknown>({ queryKey: qk.shopping() })
    .map(([, d]) => d)
    .filter(isListDetail);
}

function updateLists(qc: QueryClient, match: (list: ShoppingListDetail) => boolean, fn: (list: ShoppingListDetail) => ShoppingListDetail) {
  for (const [key, data] of qc.getQueriesData<unknown>({ queryKey: qk.shopping() })) {
    if (!isListDetail(data) || !match(data)) continue;
    qc.setQueryData<ShoppingListDetail>(key, fn(data));
  }
}

function findItem(qc: QueryClient, itemId: string): { list: ShoppingListDetail; item: ShoppingItemDto } | null {
  for (const list of cachedLists(qc)) {
    const item = list.items.find((i) => i.id === itemId);
    if (item) return { list, item };
  }
  return null;
}

/** Ré-applique les modifications en file à toutes les listes en cache. */
function reapplyOverlay(qc: QueryClient) {
  updateLists(
    qc,
    () => true,
    (l) => applyPendingOps(l, ops),
  );
}

/** Liste serveur + modifications en file (à utiliser par toute lecture de liste). */
export function withPending(list: ShoppingListDetail): ShoppingListDetail {
  loadQueue();
  return applyPendingOps(list, ops);
}

// ---------------------------------------------------------------------------
// File
// ---------------------------------------------------------------------------

function newId(prefix = ''): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return prefix + rnd;
}

function settleWaiters(opId: string, outcome: SyncOutcome | { error: unknown }) {
  const list = waiters.get(opId);
  if (!list) return;
  waiters.delete(opId);
  for (const w of list) {
    if ('error' in outcome) w.reject(outcome.error);
    else w.resolve(outcome);
  }
}

function waitFor(opId: string): Promise<SyncOutcome> {
  return new Promise<SyncOutcome>((resolve, reject) => {
    const list = waiters.get(opId) ?? [];
    list.push({ resolve, reject });
    waiters.set(opId, list);
  });
}

function isOnline(): boolean {
  return onlineManager.isOnline();
}

/** Ajoute (ou fusionne) une opération, l'applique au cache et déclenche l'envoi. */
function submit(qc: QueryClient, opId: string): Promise<SyncOutcome> {
  persistQueue();
  reapplyOverlay(qc);
  emit();
  if (!isOnline()) return Promise.resolve({ status: 'queued' });
  const p = waitFor(opId);
  void flush();
  return p;
}

/**
 * Ajout en file encore modifiable (jamais envoyé) : on peut y replier les modifications suivantes.
 * Un ajout déjà tenté (peut-être enregistré par le serveur, réponse perdue) est rejoué tel quel avec
 * son clientOpId : les modifications suivantes deviennent des opérations distinctes.
 */
function pendingAddFor(tempId: string): AddOp | undefined {
  return ops.find((o): o is AddOp => o.kind === 'add' && o.tempId === tempId && o.opId !== inflightId && !o.attempted);
}

export interface AddInput {
  listId: Uuid;
  body: AddShoppingItemRequest;
  /** Produit choisi (photo, prix et rayon affichés aussitôt). */
  product?: ProductSummary | null;
}

/** Ajout d'un article (fusionné avec une ligne identique non cochée, comme le fait le serveur). */
export function enqueueAdd(qc: QueryClient, input: AddInput): Promise<SyncOutcome> {
  start(qc);
  const list = cachedLists(qc).find((l) => l.id === input.listId);
  const packages = Math.min(MAX_PACKAGES, Math.max(1, input.body.packages ?? 1));
  const target = list ? findMergeTarget(list, input.body) : null;
  if (target) {
    // Ligne déjà présente : on complète ses paquets (le serveur ferait de même).
    const total = Math.min(MAX_PACKAGES, target.packages + packages);
    const pending = isTempId(target.id) ? pendingAddFor(target.id) : undefined;
    if (pending) {
      pending.body = { ...pending.body, packages: total };
      updateLists(
        qc,
        (l) => l.id === pending.listId,
        (l) => removeItem(l, pending.tempId),
      );
      return submit(qc, pending.opId);
    }
    return enqueueUpdate(qc, { id: target.id, patch: { packages: total } });
  }
  const op: AddOp = {
    kind: 'add',
    opId: newId(),
    listId: input.listId,
    createdAt: new Date().toISOString(),
    tempId: newId(TEMP_PREFIX),
    body: { ...input.body, packages },
    product: input.product ?? null,
  };
  ops.push(op);
  return submit(qc, op.opId);
}

export interface UpdateInput {
  id: string;
  patch: UpdateShoppingItemRequest;
  /** Nouveau produit (avec patch.productId) pour l'affichage immédiat. */
  product?: ProductSummary | null;
}

const FOLDABLE: (keyof UpdateShoppingItemRequest)[] = ['label', 'quantityText', 'packages', 'note', 'rayon', 'isFood', 'productId'];

/** Modification d'un article (cocher, paquets, libellé, note, produit…). */
export function enqueueUpdate(qc: QueryClient, rawInput: UpdateInput): Promise<SyncOutcome> {
  start(qc);
  // Article provisoire dont l'ajout a déjà été confirmé : on vise l'article serveur.
  const input: UpdateInput = { ...rawInput, id: resolveItemId(rawInput.id) };
  const found = findItem(qc, input.id);
  const listId = found?.list.id ?? '';
  const patch: UpdateShoppingItemRequest = { ...input.patch };
  if (patch.packages !== undefined) patch.packages = Math.min(MAX_PACKAGES, Math.max(1, Math.round(patch.packages)));

  // Article pas encore créé sur le serveur : les champs de création sont repliés dans l'ajout.
  const pendingAdd = isTempId(input.id) ? pendingAddFor(input.id) : undefined;
  if (pendingAdd) {
    const rest: UpdateShoppingItemRequest = {};
    const body: AddShoppingItemRequest = { ...pendingAdd.body };
    for (const [k, v] of Object.entries(patch) as [keyof UpdateShoppingItemRequest, unknown][]) {
      if (FOLDABLE.includes(k)) (body as Record<string, unknown>)[k] = v;
      else if (k !== 'rememberProduct') (rest as Record<string, unknown>)[k] = v;
    }
    pendingAdd.body = body;
    if (patch.productId !== undefined) pendingAdd.product = patch.productId === null ? null : (input.product ?? pendingAdd.product);
    if (!Object.keys(rest).length) {
      // L'article provisoire est recréé depuis l'ajout modifié.
      updateLists(
        qc,
        (l) => l.id === pendingAdd.listId,
        (l) => removeItem(l, pendingAdd.tempId),
      );
      return submit(qc, pendingAdd.opId);
    }
    const op: UpdateOp = { kind: 'update', opId: newId(), listId: pendingAdd.listId, createdAt: new Date().toISOString(), itemId: input.id, patch: rest };
    ops.push(op);
    updateLists(
      qc,
      (l) => l.id === pendingAdd.listId,
      (l) => removeItem(l, pendingAdd.tempId),
    );
    return submit(qc, op.opId);
  }

  // Fusion avec la dernière modification en attente du même article (pas encore envoyée).
  const last = [...ops].reverse().find((o) => o.kind !== 'add' && o.itemId === input.id);
  if (last && last.kind === 'update' && last.opId !== inflightId) {
    last.patch = { ...last.patch, ...patch };
    // L'heure de la coche (tri du panier) est celle du dernier geste.
    if (patch.checked !== undefined) last.createdAt = new Date().toISOString();
    if (patch.productId !== undefined) last.product = patch.productId === null ? null : (input.product ?? last.product);
    return submit(qc, last.opId);
  }
  const op: UpdateOp = {
    kind: 'update',
    opId: newId(),
    listId,
    createdAt: new Date().toISOString(),
    itemId: input.id,
    patch,
    product: patch.productId !== undefined && patch.productId !== null ? (input.product ?? null) : undefined,
  };
  ops.push(op);
  return submit(qc, op.opId);
}

/** Suppression d'un article. */
export function enqueueDelete(qc: QueryClient, rawItemId: string): Promise<SyncOutcome> {
  start(qc);
  const itemId = resolveItemId(rawItemId);
  const found = findItem(qc, itemId);
  const listId = found?.list.id ?? '';
  updateLists(
    qc,
    (l) => l.items.some((i) => i.id === itemId),
    (l) => removeItem(l, itemId),
  );

  const pendingAdd = isTempId(itemId) ? pendingAddFor(itemId) : undefined;
  if (pendingAdd) {
    // Jamais envoyé : on oublie l'ajout et ses modifications.
    const dropped = ops.filter((o) => o.opId === pendingAdd.opId || (o.kind !== 'add' && o.itemId === itemId));
    ops = ops.filter((o) => !dropped.includes(o));
    for (const o of dropped) settleWaiters(o.opId, { status: 'synced' });
    persistQueue();
    emit();
    return Promise.resolve({ status: 'synced' });
  }
  // Modifications en attente devenues inutiles.
  const obsolete = ops.filter((o) => o.kind === 'update' && o.itemId === itemId && o.opId !== inflightId);
  ops = ops.filter((o) => !obsolete.includes(o));
  for (const o of obsolete) settleWaiters(o.opId, { status: 'synced' });
  const op: DeleteOp = { kind: 'delete', opId: newId(), listId, createdAt: new Date().toISOString(), itemId };
  ops.push(op);
  return submit(qc, op.opId);
}

// ---------------------------------------------------------------------------
// Envoi
// ---------------------------------------------------------------------------

/** Échec temporaire (réseau, serveur indisponible, session expirée) : on réessaiera. */
function isRetryable(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  return err.status === 0 || err.status === 401 || err.status === 408 || err.status === 429 || err.status >= 500;
}

function replaceId(from: string, to: string) {
  for (const o of ops) if (o.kind !== 'add' && o.itemId === from) o.itemId = to;
}

interface FlushEffects {
  recipes: boolean;
  refetch: boolean;
}

async function send(qc: QueryClient, op: PendingOp, effects: FlushEffects): Promise<SyncOutcome> {
  if (op.kind === 'add') {
    // Identifiant d'opération : un renvoi (réponse perdue, rejeu au lancement suivant) n'ajoute rien
    // de plus et renvoie l'article ajouté la première fois (SHOP-2).
    if (!op.attempted) {
      op.attempted = true;
      persistQueue();
    }
    const item = await api.post<ShoppingItemDto>(`/shopping/lists/${op.listId}/items`, { ...op.body, clientOpId: op.opId });
    replaceId(op.tempId, item.id);
    rememberResolved(op.tempId, item.id);
    updateLists(
      qc,
      (l) => l.id === op.listId,
      (l) => upsertItem(l, item, op.tempId),
    );
    snapshotUpsert(op.listId, item, op.tempId);
    return { status: 'synced', item };
  }
  if (isTempId(op.itemId)) {
    // L'ajout d'origine a été refusé : la modification n'a plus d'objet.
    return { status: 'synced' };
  }
  if (op.kind === 'update') {
    try {
      const item = await api.patch<ShoppingItemDto>(`/shopping/items/${op.itemId}`, op.patch);
      if (op.patch.productId !== undefined && (op.patch.rememberProduct ?? item.source === 'menu')) effects.recipes = true;
      updateLists(
        qc,
        (l) => l.items.some((i) => i.id === item.id),
        (l) => upsertItem(l, item),
      );
      snapshotUpsert(op.listId, item);
      return { status: 'synced', item };
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        // Article supprimé ailleurs (autre téléphone) : on se range à l'avis du serveur.
        effects.refetch = true;
        return { status: 'synced' };
      }
      throw err;
    }
  }
  try {
    await api.del(`/shopping/items/${op.itemId}`);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }
  snapshotRemove(op.itemId);
  return { status: 'synced' };
}

function scheduleRetry() {
  if (retryTimer !== null || typeof window === 'undefined') return;
  const delay = RETRY_DELAYS[Math.min(retryIndex, RETRY_DELAYS.length - 1)];
  retryIndex++;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    void flush();
  }, delay);
}

function describe(op: PendingOp, qc: QueryClient): string {
  if (op.kind === 'add') return op.body.label ?? op.product?.label ?? 'article';
  return findItem(qc, op.itemId)?.item.label ?? 'article';
}

/** Envoie la file dans l'ordre. Sans effet hors ligne ; renvoie l'envoi en cours s'il y en a un. */
export function flush(): Promise<void> {
  const qc = client;
  if (!qc) return Promise.resolve();
  if (flushing) return flushing;
  if (!ops.length || !isOnline()) return Promise.resolve();
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
  const effects: FlushEffects = { recipes: false, refetch: false };
  let sent = 0;
  syncingFlag = true;
  emit();
  flushing = (async () => {
    while (ops.length) {
      if (!isOnline()) break;
      const op = ops[0];
      inflightId = op.opId;
      try {
        const outcome = await send(qc, op, effects);
        ops = ops.filter((o) => o.opId !== op.opId);
        persistQueue();
        settleWaiters(op.opId, outcome);
        // Les modifications suivantes du même article restent visibles pendant leur envoi.
        reapplyOverlay(qc);
        sent++;
        retryIndex = 0;
        setStalled(false);
      } catch (err) {
        if (isRetryable(err)) {
          setStalled(true);
          if (!(err instanceof ApiError && err.status === 401)) scheduleRetry();
          break;
        }
        // Refusé par le serveur (liste terminée, valeur invalide…) : on abandonne cette modification.
        const dropped = op.kind === 'add' ? ops.filter((o) => o.opId === op.opId || (o.kind !== 'add' && o.itemId === op.tempId)) : [op];
        ops = ops.filter((o) => !dropped.includes(o));
        persistQueue();
        for (const o of dropped) settleWaiters(o.opId, { error: err });
        toast.error(`« ${describe(op, qc)} » : ${errorMessage(err)}`, { id: `shopping-sync-${op.opId}` });
        if (op.kind === 'add') updateLists(qc, (l) => l.id === op.listId, (l) => removeItem(l, op.tempId));
        effects.refetch = true;
      } finally {
        inflightId = null;
      }
      emit();
    }
    // Ce qui reste (hors ligne) est rendu « en file » aux appelants qui attendaient.
    for (const o of ops) settleWaiters(o.opId, { status: 'queued' });
  })().finally(() => {
    flushing = null;
    syncingFlag = false;
    reapplyOverlay(qc);
    emit();
    // Les réponses du serveur ont déjà mis les articles à jour : seule la liste des listes (compteurs)
    // est marquée périmée ; un refus ou un article disparu impose de relire la liste.
    if (sent > 0) void qc.invalidateQueries({ queryKey: qk.shoppingLists() });
    if (effects.refetch) void qc.invalidateQueries({ queryKey: qk.shopping() });
    if (effects.recipes) {
      void qc.invalidateQueries({ queryKey: qk.recipes() });
      void qc.invalidateQueries({ queryKey: ['recipe'] });
      void qc.invalidateQueries({ queryKey: ['ingredient-match'] });
      void qc.invalidateQueries({ queryKey: [qk.week('')[0]] });
    }
  });
  return flushing;
}

/** Attend la fin de l'envoi en cours (borné), pour lire une liste à jour ou terminer les courses. */
export async function settle(timeoutMs = 8_000): Promise<void> {
  const p = flush();
  await Promise.race([p, new Promise<void>((r) => window.setTimeout(r, timeoutMs))]);
}

export function pendingCount(): number {
  loadQueue();
  return ops.length;
}

/** Des modifications de cet article attendent-elles le réseau ? */
export function hasPendingForItem(itemId: string): boolean {
  loadQueue();
  const id = resolveItemId(itemId);
  return ops.some((o) => (o.kind === 'add' ? o.tempId === id : o.itemId === id));
}

/** Des modifications de cette liste attendent-elles le réseau ? */
export function hasPendingFor(listId: string): boolean {
  loadQueue();
  return ops.some((o) => o.listId === listId);
}

/**
 * Efface les données hors ligne de la liste (instantané et modifications non envoyées) : à appeler
 * à la déconnexion sur un appareil partagé.
 */
export function clearOfflineData() {
  for (const o of ops) settleWaiters(o.opId, { status: 'queued' });
  ops = [];
  resolvedIds = new Map();
  householdId = null;
  writeJson(QUEUE_KEY, null);
  writeJson(SNAPSHOT_KEY, null);
  emit();
}

// ---------------------------------------------------------------------------
// Démarrage et abonnement
// ---------------------------------------------------------------------------

let started = false;

/** Branche le moteur sur le QueryClient (idempotent) : rejeu au retour du réseau et du focus. */
export function start(qc: QueryClient) {
  loadQueue();
  client = qc;
  checkHousehold(qc);
  if (started || typeof window === 'undefined') return;
  started = true;
  onlineManager.subscribe((online) => {
    if (online) {
      retryIndex = 0;
      void flush();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void flush();
  });
  // Une autre fenêtre a modifié la file : on la relit.
  window.addEventListener('storage', (e) => {
    if (e.key !== QUEUE_KEY || flushing) return;
    loaded = false;
    ops = [];
    resolvedIds = new Map();
    loadQueue();
    if (client) reapplyOverlay(client);
    emit();
  });
  if (ops.length) void flush();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getStatus(): SyncStatus {
  loadQueue();
  return status;
}
