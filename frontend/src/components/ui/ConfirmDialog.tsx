import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from './Button';
import { Dialog } from './Dialog';

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** danger (défaut) = bouton rouge ; primary = bouton tomate. */
  tone?: 'danger' | 'primary';
  emoji?: string;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Demande de confirmation contrôlée (préférer useConfirm() pour un usage impératif). */
export function ConfirmDialog({ open, title, description, confirmLabel = 'Confirmer', cancelLabel = 'Annuler', tone = 'danger', emoji, loading, onConfirm, onCancel }: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      description={description}
      emoji={emoji}
      size="sm"
      dismissible={!loading}
      footer={
        <>
          {/* Action destructive : le focus initial va sur « Annuler » (Entrée ne supprime pas par mégarde). */}
          <Button variant="ghost" onClick={onCancel} disabled={loading} data-autofocus={tone === 'danger' ? 'true' : undefined}>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading} data-autofocus={tone === 'danger' ? undefined : 'true'}>
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}

// ---------------------------------------------------------------------------
// Confirmation impérative : const ok = await confirm({ title: 'Supprimer ?' })
// Un hôte unique est monté à la demande dans <body> (fonctionne sur toutes les pages).
// ---------------------------------------------------------------------------

export interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  emoji?: string;
}

interface ConfirmState {
  open: boolean;
  options: ConfirmOptions;
  resolve: ((ok: boolean) => void) | null;
}

let state: ConfirmState = { open: false, options: { title: '' }, resolve: null };
const listeners = new Set<() => void>();
let hostMounted = false;

function setState(next: ConfirmState) {
  state = next;
  for (const l of listeners) l();
}

function settle(ok: boolean) {
  const resolve = state.resolve;
  setState({ ...state, open: false, resolve: null });
  resolve?.(ok);
}

function ConfirmHost() {
  const s = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
  return <ConfirmDialog open={s.open} {...s.options} onConfirm={() => settle(true)} onCancel={() => settle(false)} />;
}

function ensureHost() {
  if (hostMounted || typeof document === 'undefined') return;
  hostMounted = true;
  const el = document.createElement('div');
  el.setAttribute('data-kourses-confirm-host', '');
  document.body.appendChild(el);
  createRoot(el).render(<ConfirmHost />);
}

/** Ouvre une confirmation et résout true (confirmé) ou false (annulé, Échap, clic extérieur). */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  ensureHost();
  // Une confirmation déjà ouverte est annulée au profit de la nouvelle.
  state.resolve?.(false);
  return new Promise<boolean>((resolve) => {
    setState({ open: true, options, resolve });
  });
}

/**
 * Hook de confirmation (promesse) :
 *   const confirm = useConfirm();
 *   if (await confirm({ title: 'Supprimer la recette ?', description: 'Action définitive.', confirmLabel: 'Supprimer' })) …
 */
export function useConfirm(): (options: ConfirmOptions) => Promise<boolean> {
  return useCallback((options: ConfirmOptions) => confirmAction(options), []);
}
