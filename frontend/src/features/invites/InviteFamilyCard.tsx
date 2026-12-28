import { useState, type FormEvent } from 'react';
import { Ban, Copy, Lock, Mail, RefreshCw, Send, Share2, Tag, Timer, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import type { HouseholdInviteDto, HouseholdInviteStatus } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useCreateInvite, useInvites, useRevokeInvite } from '@/api/queries/invites';
import { Avatar, Badge, Button, Card, CardDescription, CardHeader, CardTitle, Field, IconButton, Input, Skeleton, Textarea, useConfirm, type Tone } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatDateFr, plural } from '@/lib/format';
import { ShareInviteDialog } from './ShareInviteDialog';
import { copyText, firstName, invitationLink } from './share';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 60;
const NOTE_MAX = 300;
/** Invitations terminées (utilisées, expirées, révoquées) affichées avant « Tout afficher ». */
const DONE_PREVIEW = 3;

const STATUS: Record<HouseholdInviteStatus, { tone: Tone; icon: string; label: string }> = {
  pending: { tone: 'saffron', icon: '⏳', label: 'En attente' },
  used: { tone: 'basil', icon: '✅', label: 'Utilisée' },
  expired: { tone: 'neutral', icon: '⌛', label: 'Expirée' },
  revoked: { tone: 'danger', icon: '🚫', label: 'Révoquée' },
};

function statusLabel(invite: HouseholdInviteDto): string {
  if (invite.status === 'used' && invite.householdName) return `Utilisée par «\u00a0${invite.householdName}\u00a0»`;
  return STATUS[invite.status].label;
}

function detailLine(invite: HouseholdInviteDto): string {
  switch (invite.status) {
    case 'pending':
      return `Valable jusqu’au ${formatDateFr(invite.expiresAt, 'dayMonth')}`;
    case 'used':
      return `Foyer créé le ${formatDateFr(invite.usedAt, 'short')}`;
    case 'expired':
      return `Expirée le ${formatDateFr(invite.expiresAt, 'short')}`;
    case 'revoked':
      return invite.revokedAt ? `Révoquée le ${formatDateFr(invite.revokedAt, 'short')}` : 'Révoquée';
  }
}

export interface InviteFamilyCardProps {
  /** Nom affiché de l'administrateur (signature des messages). */
  inviterName: string;
  className?: string;
}

/**
 * Administrateur : inviter des proches à créer LEUR foyer (séparé du sien) — formulaire,
 * écran de partage (lien, SMS, WhatsApp, e-mail, QR code) et suivi des invitations.
 */
export function InviteFamilyCard({ inviterName, className }: InviteFamilyCardProps) {
  const invites = useInvites();
  const create = useCreateInvite();
  const revoke = useRevokeInvite();
  const confirm = useConfirm();
  const [form, setForm] = useState({ name: '', email: '', note: '' });
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [sharing, setSharing] = useState<{ invite: HouseholdInviteDto; fresh: boolean } | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: typeof errors = {};
    const name = form.name.trim();
    const email = form.email.trim();
    if (!name) errs.name = 'Indiquez le prénom de la personne invitée.';
    if (email && !EMAIL_RE.test(email)) errs.email = 'Adresse e-mail invalide.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      const invite = await create.mutateAsync({ inviteeName: name, inviteeEmail: email || null, note: form.note.trim() || null });
      setForm({ name: '', email: '', note: '' });
      setSharing({ invite, fresh: true });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const onCopy = async (invite: HouseholdInviteDto) => {
    if (await copyText(invitationLink(invite.code))) toast.success(`Lien d’invitation${invite.inviteeName ? ` de ${firstName(invite.inviteeName)}` : ''} copié`);
    else toast.error('Copie impossible : ouvrez « Partager » pour sélectionner le lien.');
  };

  const onRevoke = async (invite: HouseholdInviteDto) => {
    const who = firstName(invite.inviteeName);
    const ok = await confirm({
      title: who ? `Révoquer l’invitation de ${who} ?` : 'Révoquer cette invitation ?',
      description: 'Le lien cessera aussitôt de fonctionner. Vous pourrez toujours créer une nouvelle invitation.',
      confirmLabel: 'Révoquer',
      emoji: '🚫',
    });
    if (!ok) return;
    setRevokingId(invite.id);
    try {
      await revoke.mutateAsync(invite.id);
      toast.success('Invitation révoquée');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRevokingId(null);
    }
  };

  const list = invites.data ?? [];
  const pending = list.filter((i) => i.status === 'pending');
  const done = list.filter((i) => i.status !== 'pending');
  const visibleDone = showAllDone ? done : done.slice(0, DONE_PREVIEW);

  return (
    <Card className={cn('flex flex-col gap-6', className)}>
      <CardHeader className="mb-0">
        <CardTitle icon="🏡">Inviter des proches à créer leur foyer</CardTitle>
        <CardDescription>
          Parents, frères et sœurs, amis… chacun peut avoir son propre Kourses. Ce n’est pas un accès à votre foyer&nbsp;: la personne invitée crée le sien.
        </CardDescription>
      </CardHeader>

      <ul className="grid gap-2 sm:grid-cols-3">
        {[
          { icon: <Lock />, tone: 'bg-aubergine-soft text-aubergine-ink', title: 'Un foyer séparé', text: 'Ses personnes, recettes, menus et courses lui sont propres.' },
          { icon: <Tag />, tone: 'bg-tomato-soft text-tomato-ink', title: 'Catalogue partagé', text: 'Les prix Leclerc (drive et magasin) sont communs à tous.' },
          { icon: <Timer />, tone: 'bg-saffron-soft text-saffron-ink', title: 'Lien personnel', text: 'Valable 30 jours, il ne sert qu’une seule fois.' },
        ].map((f) => (
          <li key={f.title} className="flex items-start gap-3 rounded-2xl border border-line/60 bg-surface-2/70 p-3">
            <span className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-xl [&_svg]:size-[18px]', f.tone)} aria-hidden="true">
              {f.icon}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">{f.title}</span>
              <span className="mt-0.5 block text-[13px] leading-snug text-ink-soft">{f.text}</span>
            </span>
          </li>
        ))}
      </ul>

      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4 rounded-3xl border border-blueberry/20 bg-blueberry-soft/45 p-4 sm:p-5" aria-labelledby="invite-family-form-title">
        <h4 id="invite-family-form-title" className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <Send className="size-4 text-blueberry-ink" aria-hidden="true" />
          Inviter un proche à créer son foyer
        </h4>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Prénom du proche" error={errors.name}>
            <Input
              leftIcon={<UserRound />}
              placeholder="Marie"
              autoCapitalize="words"
              autoComplete="off"
              maxLength={NAME_MAX}
              value={form.name}
              onChange={(e) => {
                setForm((f) => ({ ...f, name: e.target.value }));
                setErrors((x) => ({ ...x, name: undefined }));
              }}
            />
          </Field>
          <Field label="E-mail" optional error={errors.email} hint={!errors.email ? 'Pour préparer l’e-mail d’invitation.' : undefined}>
            <Input
              type="email"
              inputMode="email"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              leftIcon={<Mail />}
              placeholder="marie@exemple.fr"
              value={form.email}
              onChange={(e) => {
                setForm((f) => ({ ...f, email: e.target.value }));
                setErrors((x) => ({ ...x, email: undefined }));
              }}
            />
          </Field>
        </div>
        <Field label="Note" optional hint={'Visible seulement par vous («\u00a0la famille de Lyon\u00a0», «\u00a0mon frère\u00a0»…).'}>
          <Textarea rows={2} maxLength={NOTE_MAX} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
        </Field>
        <Button type="submit" tone="blueberry" leftIcon={<Send />} loading={create.isPending} className="self-stretch sm:self-end">
          Créer le lien d’invitation
        </Button>
      </form>

      <section aria-labelledby="invite-family-list-title" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h4 id="invite-family-list-title" className="text-[15px] font-semibold text-ink">
            Invitations envoyées
          </h4>
          {list.length > 0 && (
            <span className="text-[13px] text-ink-soft">
              {pending.length} en attente
            </span>
          )}
        </div>

        {invites.isPending ? (
          <div className="flex flex-col gap-2" aria-hidden="true">
            <Skeleton className="h-20 rounded-2xl" />
            <Skeleton className="h-20 rounded-2xl" />
          </div>
        ) : invites.isError ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger-ink">
            <span>{errorMessage(invites.error)}</span>
            <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} onClick={() => void invites.refetch()}>
              Réessayer
            </Button>
          </div>
        ) : list.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line-strong px-4 py-5 text-center text-sm text-ink-soft">
            Aucune invitation pour l’instant. Le lien créé apparaîtra ici, avec son suivi.
          </p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {[...pending, ...visibleDone].map((invite) => (
                <InviteRow
                  key={invite.id}
                  invite={invite}
                  busy={revokingId === invite.id}
                  onCopy={() => void onCopy(invite)}
                  onShare={() => setSharing({ invite, fresh: false })}
                  onRevoke={() => void onRevoke(invite)}
                />
              ))}
            </ul>
            {done.length > DONE_PREVIEW && (
              <Button size="sm" variant="ghost" className="self-center" onClick={() => setShowAllDone((v) => !v)}>
                {showAllDone ? 'Masquer les anciennes invitations' : `Afficher ${done.length - DONE_PREVIEW} ${plural(done.length - DONE_PREVIEW, 'autre invitation', 'autres invitations')}`}
              </Button>
            )}
          </>
        )}
      </section>

      <ShareInviteDialog invite={sharing?.invite ?? null} fresh={sharing?.fresh} inviterName={inviterName} onClose={() => setSharing(null)} />
    </Card>
  );
}

function InviteRow({ invite, busy, onCopy, onShare, onRevoke }: { invite: HouseholdInviteDto; busy: boolean; onCopy: () => void; onShare: () => void; onRevoke: () => void }) {
  const status = STATUS[invite.status];
  const active = invite.status === 'pending';
  const name = invite.inviteeName ?? 'Sans prénom';
  return (
    <li className={cn('flex flex-col gap-3 rounded-2xl border p-3.5 sm:flex-row sm:items-center', active ? 'border-line/80 bg-surface' : 'border-line/50 bg-surface-2/60')}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar name={name} size="md" dimmed={invite.status === 'expired' || invite.status === 'revoked'} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn('truncate text-[15px] font-semibold', active || invite.status === 'used' ? 'text-ink' : 'text-ink-soft')}>{name}</span>
            <Badge tone={status.tone} icon={status.icon} className="max-w-full">
              {statusLabel(invite)}
            </Badge>
          </div>
          <p className="mt-0.5 truncate text-[13px] text-ink-soft">
            {detailLine(invite)}
            {invite.note ? ` · ${invite.note}` : ''}
          </p>
        </div>
      </div>
      {active && (
        <div className="flex items-center gap-2 sm:shrink-0">
          <Button size="sm" variant="outline" leftIcon={<Copy />} onClick={onCopy} className="flex-1 sm:flex-none" aria-label={`Copier le lien de ${name}`}>
            Copier
          </Button>
          <Button size="sm" variant="soft" tone="blueberry" leftIcon={<Share2 />} onClick={onShare} className="flex-1 sm:flex-none" aria-label={`Partager l’invitation de ${name}`}>
            Partager
          </Button>
          <IconButton size="sm" variant="danger" icon={<Ban />} loading={busy} onClick={onRevoke} aria-label={`Révoquer l’invitation de ${name}`} />
        </div>
      )}
    </li>
  );
}
