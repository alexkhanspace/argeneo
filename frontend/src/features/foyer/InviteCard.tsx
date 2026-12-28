import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Lock, RefreshCw, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import type { HouseholdDto, UserDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useRegenerateInvite } from '@/api/queries/household';
import { Button, Card, CardDescription, CardHeader, CardTitle, useConfirm } from '@/components/ui';

/** Lien d'invitation (pré-remplit le code sur /bienvenue). */
export function inviteLink(code: string): string {
  return `${window.location.origin}/bienvenue?code=${encodeURIComponent(code)}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Repli ci-dessous (contexte non sécurisé, permission refusée).
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

export interface InviteCardProps {
  household: HouseholdDto;
  me: UserDto;
  className?: string;
}

/** Code d'invitation (propriétaire : copier, partager, régénérer ; membre : qui contacter). */
export function InviteCard({ household, me, className }: InviteCardProps) {
  const regenerate = useRegenerateInvite();
  const confirm = useConfirm();
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(null), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  if (me.role !== 'owner' || !household.inviteCode) {
    const owner = household.members.find((m) => m.role === 'owner');
    return (
      <Card variant="soft" className={className}>
        <CardHeader>
          <CardTitle icon={<Lock />}>Inviter un proche</CardTitle>
          <CardDescription>
            Seul le compte propriétaire du foyer{owner ? ` (${owner.displayName})` : ''} peut partager le code d’invitation.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const code = household.inviteCode;

  const onCopy = async (what: 'code' | 'link') => {
    const ok = await copyText(what === 'code' ? code : inviteLink(code));
    if (ok) {
      setCopied(what);
      toast.success(what === 'code' ? 'Code copié' : 'Lien d’invitation copié');
    } else {
      toast.error('Copie impossible : sélectionnez le code à la main.');
    }
  };

  const onShare = async () => {
    try {
      await navigator.share({
        title: 'Rejoindre notre foyer sur Kourses',
        text: `Rejoins le foyer « ${household.name} » sur Kourses avec le code ${code} :`,
        url: inviteLink(code),
      });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') toast.error('Le partage n’a pas abouti.');
    }
  };

  const onRegenerate = async () => {
    const ok = await confirm({
      title: 'Créer un nouveau code ?',
      description: 'L’ancien code cessera aussitôt de fonctionner. Les comptes déjà inscrits ne sont pas concernés.',
      confirmLabel: 'Nouveau code',
      tone: 'primary',
      emoji: '🔑',
    });
    if (!ok) return;
    try {
      await regenerate.mutateAsync();
      toast.success('Nouveau code d’invitation créé');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <Card variant="tinted" tone="saffron" className={className}>
      <CardHeader>
        <CardTitle icon="💌">Inviter un proche</CardTitle>
        <CardDescription className="text-ink">Partagez ce code : il permet à un autre adulte de créer son compte et de rejoindre « {household.name} ».</CardDescription>
      </CardHeader>
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-saffron/70 bg-surface px-4 py-3">
        <span className="tabular min-w-0 truncate font-display text-[26px] font-semibold tracking-[0.12em] text-ink select-all" aria-label={`Code d’invitation : ${code.split('').join(' ')}`}>
          {formatCode(code)}
        </span>
        <Button size="sm" variant="outline" leftIcon={copied === 'code' ? <Check /> : <Copy />} onClick={() => void onCopy('code')}>
          {copied === 'code' ? 'Copié' : 'Copier'}
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {canShare ? (
          <Button size="sm" tone="saffron" leftIcon={<Share2 />} onClick={() => void onShare()}>
            Partager le lien
          </Button>
        ) : (
          <Button size="sm" tone="saffron" leftIcon={copied === 'link' ? <Check /> : <Link2 />} onClick={() => void onCopy('link')}>
            {copied === 'link' ? 'Lien copié' : 'Copier le lien'}
          </Button>
        )}
        <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} loading={regenerate.isPending} onClick={() => void onRegenerate()}>
          Nouveau code
        </Button>
      </div>
    </Card>
  );
}
