import { useEffect, useState } from 'react';
import { Check, Copy, Mail, MessageCircle, MessageSquareText, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import type { HouseholdInviteDto } from '@shared/api-types';
import { Button, Dialog } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr } from '@/lib/format';
import { QrCodeSvg } from './QrCodeSvg';
import { canNativeShare, copyText, firstName, invitationLink, mailtoHref, nativeShare, smsHref, whatsappHref } from './share';

export interface ShareInviteDialogProps {
  invite: HouseholdInviteDto | null;
  /** true juste après la création (titre festif). */
  fresh?: boolean;
  /** Prénom de l'administrateur (signature de l'e-mail). */
  inviterName: string;
  onClose: () => void;
}

/** Écran de partage d'une invitation : lien à copier, partage natif, SMS, WhatsApp, e-mail, QR code. */
export function ShareInviteDialog({ invite, fresh, inviterName, onClose }: ShareInviteDialogProps) {
  const [copied, setCopied] = useState(false);
  // Le contenu reste affiché pendant l'animation de fermeture.
  const [shown, setShown] = useState<HouseholdInviteDto | null>(invite);
  useEffect(() => {
    if (invite) setShown(invite);
  }, [invite]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  const current = invite ?? shown;
  const name = firstName(current?.inviteeName);
  const link = current ? invitationLink(current.code) : '';

  const onCopy = async () => {
    if (!current) return;
    if (await copyText(link)) {
      setCopied(true);
      toast.success('Lien d’invitation copié');
    } else toast.error('Copie impossible : sélectionnez le lien à la main.');
  };

  const onShare = async () => {
    if (!current) return;
    try {
      await nativeShare(current);
    } catch {
      toast.error('Le partage n’a pas abouti. Copiez plutôt le lien.');
    }
  };

  const tile = cn(
    'flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-2xl border border-line-strong bg-surface px-2 py-2.5 text-[13px] font-semibold text-ink',
    'transition-[background-color,transform] duration-150 hover:bg-surface-2 active:scale-[0.97] [&_svg]:size-5',
  );

  return (
    <Dialog
      open={!!invite}
      onClose={onClose}
      emoji="💌"
      title={fresh ? `Invitation prête${name ? ` pour ${name}` : ''}\u00a0!` : `Partager l’invitation${name ? ` de ${name}` : ''}`}
      description={
        current ? (
          <>
            Ce lien permet {name ? `à ${name} ` : ''}de créer son propre foyer sur Kourses. Il est valable jusqu’au{' '}
            <strong className="font-semibold whitespace-nowrap text-ink">{formatDateFr(current.expiresAt, 'dayMonth')}</strong> et ne sert qu’une seule fois.
          </>
        ) : undefined
      }
      footer={
        <Button variant={fresh ? 'primary' : 'outline'} onClick={onClose}>
          Terminé
        </Button>
      }
    >
      {current && (
        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-2 rounded-2xl border border-dashed border-blueberry/45 bg-blueberry-soft/50 py-2 pr-2 pl-4">
            <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium break-all text-ink select-all" title={link}>
              {link.replace(/^https?:\/\//, '')}
            </span>
            <Button size="sm" variant={copied ? 'soft' : 'primary'} tone="blueberry" leftIcon={copied ? <Check /> : <Copy />} onClick={() => void onCopy()}>
              {copied ? 'Copié' : 'Copier'}
            </Button>
          </div>

          {canNativeShare() && (
            <Button size="lg" fullWidth leftIcon={<Share2 />} onClick={() => void onShare()}>
              Partager{name ? ` avec ${name}` : ''}…
            </Button>
          )}

          <div>
            <p className="mb-2 text-[13px] font-semibold text-ink-soft">Envoyer par</p>
            <div className="grid grid-cols-3 gap-2">
              <a className={tile} href={smsHref(current)}>
                <MessageSquareText className="text-blueberry-ink" aria-hidden="true" />
                SMS
              </a>
              <a className={tile} href={whatsappHref(current)} target="_blank" rel="noopener noreferrer">
                <MessageCircle className="text-basil-ink" aria-hidden="true" />
                WhatsApp
              </a>
              <a className={tile} href={mailtoHref(current, inviterName)}>
                <Mail className="text-tomato-ink" aria-hidden="true" />
                E-mail
              </a>
            </div>
          </div>

          <div className="flex items-center gap-4 rounded-3xl bg-surface-2 p-3 sm:p-4">
            <QrCodeSvg value={link} size={132} label={`QR code de l’invitation${name ? ` de ${name}` : ''}`} className="shrink-0 shadow-soft" />
            <div className="min-w-0">
              <p className="font-display text-[17px] leading-snug font-semibold text-ink">Vous êtes à côté{name ? ` de ${name}` : ''}&nbsp;?</p>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">Faites scanner ce QR code avec l’appareil photo de son téléphone&nbsp;: la page d’inscription s’ouvre directement.</p>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
