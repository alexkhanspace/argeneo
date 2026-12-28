import { ArrowRight, Home, KeyRound, LogOut } from 'lucide-react';
import { toast } from 'sonner';
import type { InvitationCheckResponse, MeResponse } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useLogout } from '@/api/queries/auth';
import { Button, LinkButton } from '@/components/ui';
import { AuthSplitLayout } from '../AuthSplitLayout';

type Reason = NonNullable<InvitationCheckResponse['reason']>;

const COPY: Record<Reason, { emoji: string; title: string; text: (who: string) => string }> = {
  expired: {
    emoji: '⌛',
    title: 'Cette invitation a expiré',
    text: (who) => `Les liens d’invitation sont valables un temps limité. Demandez-en un nouveau à ${who}\u00a0: il vous suffira de l’ouvrir pour créer votre foyer.`,
  },
  used: {
    emoji: '🔑',
    title: 'Cette invitation a déjà servi',
    text: (who) => `Un foyer a déjà été créé avec ce lien. Si c’est le vôtre, connectez-vous. Sinon, demandez une nouvelle invitation à ${who}.`,
  },
  revoked: {
    emoji: '🚫',
    title: 'Cette invitation a été annulée',
    text: (who) => `Ce lien ne fonctionne plus. Demandez une nouvelle invitation à ${who}.`,
  },
  unknown: {
    emoji: '🔍',
    title: 'Invitation introuvable',
    text: () => 'Vérifiez que le lien reçu est complet (il se termine par un code de 10 caractères) ou demandez-en un nouveau à la personne qui vous invite.',
  },
};

/** Lien /bienvenue?invitation=… inutilisable : explication claire et sortie vers la connexion. */
export function InvalidInvitationScreen({ check }: { check: InvitationCheckResponse }) {
  const reason: Reason = check.reason ?? 'unknown';
  const copy = COPY[reason];
  const who = check.inviterName ?? 'la personne qui vous invite';
  return (
    <AuthSplitLayout panel={{ title: <>Un petit contretemps</>, description: 'Pas d’inquiétude : un nouveau lien suffit pour créer votre foyer sur Kourses.' }}>
      <span className="mb-4 inline-block text-[56px] leading-none drop-shadow-[0_10px_14px_rgb(74_46_24/0.18)]" aria-hidden="true">
        {copy.emoji}
      </span>
      <h1 className="font-display text-[30px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">{copy.title}</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">{copy.text(who)}</p>
      <div className="mt-7 flex flex-col gap-2.5">
        <LinkButton to="/connexion" size="lg" fullWidth rightIcon={<ArrowRight />} variant={reason === 'used' ? 'primary' : 'outline'}>
          Aller à la connexion
        </LinkButton>
        <LinkButton to="/bienvenue" variant="ghost" fullWidth leftIcon={<KeyRound />}>
          Rejoindre un foyer avec un code
        </LinkButton>
      </div>
    </AuthSplitLayout>
  );
}

/** Lien d'invitation ouvert alors qu'une session est déjà active sur cet appareil. */
export function InvitationWhileSignedInScreen({ me }: { me: MeResponse }) {
  const logout = useLogout();
  const onLogout = async () => {
    try {
      await logout.mutateAsync();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  return (
    <AuthSplitLayout panel={{ title: <>Une invitation pour un nouveau foyer</>, description: 'Chaque foyer Kourses est indépendant : ses menus, ses recettes et sa liste de courses lui sont propres.' }}>
      <span className="mb-4 inline-block text-[56px] leading-none" aria-hidden="true">
        👋
      </span>
      <h1 className="font-display text-[30px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">Une session est déjà ouverte</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
        Ce lien sert à créer un <strong className="font-semibold text-ink">nouveau foyer</strong>. Sur cet appareil, la session ouverte est celle de {me.user.displayName} (foyer «&nbsp;{me.household.name}&nbsp;»). Pour utiliser l’invitation, déconnectez-vous d’abord, ou transmettez le lien à la personne invitée.
      </p>
      <div className="mt-7 flex flex-col gap-2.5">
        <LinkButton to="/" size="lg" fullWidth leftIcon={<Home />}>
          Retour à mon foyer
        </LinkButton>
        <Button variant="outline" fullWidth leftIcon={<LogOut />} loading={logout.isPending} onClick={() => void onLogout()}>
          Me déconnecter pour l’utiliser
        </Button>
      </div>
    </AuthSplitLayout>
  );
}
