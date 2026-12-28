import { useState, type ReactNode } from 'react';
import { Copy, FileSpreadsheet, FileText, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ShoppingListDetail } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { exportUrl, fetchExportText } from '@/api/queries/shopping';
import { useReference } from '@/api/queries/reference';
import { ShoppingListPdfButton } from '@/components/pdf/PdfButtons';
import { Dialog, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useOnline } from '@/lib/hooks';
import { listToPlainText } from './model';

export interface ExportDialogProps {
  open: boolean;
  onClose: () => void;
  list: ShoppingListDetail;
}

function ActionTile({ icon, title, description, onClick, busy, disabled, tone }: { icon: ReactNode; title: string; description: string; onClick: () => void; busy?: boolean; disabled?: boolean; tone: 'basil' | 'blueberry' | 'saffron' | 'aubergine' }) {
  const tones = {
    basil: 'bg-basil-soft text-basil-ink',
    blueberry: 'bg-blueberry-soft text-blueberry-ink',
    saffron: 'bg-saffron-soft text-saffron-ink',
    aubergine: 'bg-aubergine-soft text-aubergine-ink',
  } as const;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className="flex min-h-18 w-full items-center gap-3 rounded-3xl border border-line bg-surface px-4 py-3 text-left transition-[background-color,transform] duration-150 hover:bg-surface-2 active:scale-[0.99] disabled:opacity-50"
    >
      <span className={cn('inline-flex size-11 shrink-0 items-center justify-center rounded-2xl [&_svg]:size-5', tones[tone])} aria-hidden="true">
        {busy ? <Spinner size="sm" label="" /> : icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-ink">{title}</span>
        <span className="block text-[13px] text-ink-soft">{description}</span>
      </span>
    </button>
  );
}

function download(href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.rel = 'noopener';
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Export de la liste : presse-papiers, partage (WhatsApp, SMS, e-mail…), fichiers TXT / CSV, PDF. */
export function ExportDialog({ open, onClose, list }: ExportDialogProps) {
  const online = useOnline();
  const reference = useReference();
  const [busy, setBusy] = useState<'copy' | 'share' | null>(null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  /** Texte du serveur (rayons, totaux, budget) ; repli local hors ligne. */
  const getText = async (): Promise<string> => {
    if (!online) return listToPlainText(list, reference.data?.rayons);
    try {
      return await fetchExportText(list.id);
    } catch {
      return listToPlainText(list, reference.data?.rayons);
    }
  };

  const copy = async () => {
    setBusy('copy');
    try {
      const text = await getText();
      await navigator.clipboard.writeText(text);
      toast.success('Liste copiée dans le presse-papiers.');
      onClose();
    } catch (err) {
      toast.error(err instanceof DOMException ? 'Copie refusée par le navigateur.' : errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    setBusy('share');
    try {
      const text = await getText();
      await navigator.share({ title: list.title, text });
      onClose();
    } catch (err) {
      // Partage annulé par l'utilisateur : rien à signaler.
      if (!(err instanceof DOMException && err.name === 'AbortError')) toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Exporter la liste" description={list.title} emoji="📤" size="md">
      <div className="flex flex-col gap-2">
        {canShare && <ActionTile icon={<Share2 />} title="Partager" description="WhatsApp, SMS, e-mail…" tone="basil" onClick={() => void share()} busy={busy === 'share'} />}
        <ActionTile icon={<Copy />} title="Copier le texte" description="À coller dans un message ou une note." tone="blueberry" onClick={() => void copy()} busy={busy === 'copy'} />
        <ActionTile
          icon={<FileText />}
          title="Télécharger en texte (.txt)"
          description={online ? 'Rayon par rayon, avec les totaux.' : 'Disponible avec une connexion.'}
          tone="saffron"
          disabled={!online}
          onClick={() => download(exportUrl(list.id, 'txt'))}
        />
        <ActionTile
          icon={<FileSpreadsheet />}
          title="Télécharger en tableur (.csv)"
          description={online ? 'Ouvrable dans Excel, Numbers ou LibreOffice.' : 'Disponible avec une connexion.'}
          tone="aubergine"
          disabled={!online}
          onClick={() => download(exportUrl(list.id, 'csv'))}
        />
        <div className="mt-2 flex flex-wrap items-center gap-2 empty:hidden">
          <ShoppingListPdfButton listId={list.id} variant="button" />
        </div>
      </div>
    </Dialog>
  );
}
