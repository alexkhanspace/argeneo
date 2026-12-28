/**
 * Boutons d'export PDF — agent pdf.
 * Chaque bouton charge les données nécessaires, génère le PDF dans le navigateur
 * (@react-pdf/renderer et les documents de `src/pdf` sont importés dynamiquement au clic,
 * pour ne pas alourdir l'application) puis le télécharge sous un nom explicite :
 * « kourses-recette-lasagnes.pdf », « kourses-semaine-2026-12-28.pdf »,
 * « kourses-courses-2026-12-28.pdf », « kourses-livre-de-recettes.pdf ».
 *
 *   <RecipePdfButton recipeId={id} servings={6} variant="icon" />
 *   <WeekPdfButton weekStart="2026-12-28" />
 *   <ShoppingListPdfButton listId={list.id} variant="button" />
 *   <RecipeBookPdfButton variant="button" />
 */
import { useCallback, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { BookOpen, FileDown } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage } from '@/api/client';
import { Button, IconButton, type ButtonSize } from '@/components/ui';
import type { PdfFile, ProgressFn } from '@/pdf/generate';

type Variant = 'button' | 'icon';

/** Déclenche le téléchargement d'un fichier généré. */
function saveFile({ blob, filename }: PdfFile) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Laisse au navigateur le temps de lire le fichier (Safari) avant de libérer la mémoire.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

type Builder = (qc: QueryClient, onProgress: ProgressFn) => Promise<PdfFile>;

/** Le morceau de code PDF n'a pas pu être téléchargé (hors ligne, nouvelle version déployée). */
function isChunkLoadError(err: unknown): boolean {
  return err instanceof TypeError && /dynamically imported module|Importing a module script failed|error loading/i.test(err.message);
}

/** Génération avec état « en cours », toast de progression, téléchargement et erreurs en toast. */
function usePdfExport(build: Builder, pendingLabel: string) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const toastId = toast.loading(pendingLabel);
    try {
      const file = await build(qc, (message) => toast.loading(message, { id: toastId }));
      saveFile(file);
      toast.success('PDF prêt', { id: toastId, description: file.filename });
    } catch (err) {
      toast.error(isChunkLoadError(err) ? 'Le module PDF n’a pas pu être chargé : vérifiez votre connexion puis réessayez.' : errorMessage(err), { id: toastId });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [build, pendingLabel, qc]);

  return { run, busy };
}

interface ExportButtonProps {
  variant: Variant;
  label: string;
  /** Libellé accessible (bouton icône) et info-bulle. */
  ariaLabel: string;
  busy: boolean;
  onClick: () => void;
  icon?: 'file' | 'book';
  size?: ButtonSize;
}

function ExportButton({ variant, label, ariaLabel, busy, onClick, icon = 'file', size = 'md' }: ExportButtonProps) {
  const glyph = icon === 'book' ? <BookOpen /> : <FileDown />;
  if (variant === 'icon') {
    return <IconButton aria-label={busy ? `${ariaLabel} (génération en cours)` : ariaLabel} icon={glyph} variant="outline" size={size === 'lg' ? 'lg' : 'md'} loading={busy} onClick={onClick} />;
  }
  return (
    <Button variant="outline" size={size} leftIcon={glyph} loading={busy} onClick={onClick} title={ariaLabel}>
      {busy ? 'Génération…' : label}
    </Button>
  );
}

export function RecipePdfButton({ recipeId, servings, variant = 'button' }: { recipeId: string; servings?: number; variant?: Variant }) {
  const build = useCallback<Builder>(async (qc, onProgress) => (await import('@/pdf/generate')).buildRecipePdf(qc, recipeId, servings, onProgress), [recipeId, servings]);
  const { run, busy } = usePdfExport(build, 'Préparation du PDF de la recette…');
  return <ExportButton variant={variant} label="PDF" ariaLabel="Télécharger la recette en PDF" busy={busy} onClick={() => void run()} />;
}

export function WeekPdfButton({ weekStart, variant = 'button' }: { weekStart: string; variant?: Variant }) {
  const build = useCallback<Builder>(async (qc, onProgress) => (await import('@/pdf/generate')).buildWeekPdf(qc, weekStart, onProgress), [weekStart]);
  const { run, busy } = usePdfExport(build, 'Préparation du PDF de la semaine…');
  return <ExportButton variant={variant} label="PDF de la semaine" ariaLabel="Télécharger la semaine en PDF (menus, recettes et courses)" busy={busy} onClick={() => void run()} />;
}

export function ShoppingListPdfButton({ listId, variant = 'button' }: { listId: string; variant?: Variant }) {
  const build = useCallback<Builder>(async (qc, onProgress) => (await import('@/pdf/generate')).buildShoppingListPdf(qc, listId, onProgress), [listId]);
  const { run, busy } = usePdfExport(build, 'Préparation de la liste en PDF…');
  return <ExportButton variant={variant} label="PDF" ariaLabel="Télécharger la liste de courses en PDF" busy={busy} onClick={() => void run()} />;
}

export function RecipeBookPdfButton({ variant = 'button' }: { variant?: Variant }) {
  const build = useCallback<Builder>(async (qc, onProgress) => (await import('@/pdf/generate')).buildRecipeBookPdf(qc, onProgress), []);
  const { run, busy } = usePdfExport(build, 'Préparation du livre de recettes…');
  return <ExportButton variant={variant} label="Livre PDF" ariaLabel="Télécharger le livre de recettes en PDF" busy={busy} onClick={() => void run()} icon="book" size="lg" />;
}
