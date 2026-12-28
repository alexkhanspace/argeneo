import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage } from '@/api/client';
import { useLogout, useMe } from '@/api/queries/auth';
import { useHousehold, useServerHealth } from '@/api/queries/household';
import { AiStatusCard } from '@/components/ai/AiStatusCard';
import { CatalogImportCard } from '@/components/catalog/CatalogImportCard';
import { PageLoader } from '@/components/layout/PageLoader';
import { Avatar, Badge, Button, Card, CardDescription, CardHeader, EmptyState, LinkButton, Logo, PageHeader, Section, ThemeToggle } from '@/components/ui';
import { HouseholdPreferencesCard } from '@/features/foyer/HouseholdPreferencesCard';

/** Déconnexion : vide les caches hors ligne de l'API (`kourses-api*`), ferme la session, renvoie à la connexion. */
function useLogoutFlow() {
  const logout = useLogout();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const run = async () => {
    setPending(true);
    try {
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('kourses-api')).map((k) => caches.delete(k)));
      }
    } catch {
      // Cache Storage indisponible : rien à nettoyer.
    }
    try {
      await logout.mutateAsync();
      navigate('/connexion', { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPending(false);
    }
  };
  return { run, pending };
}

/** Page « Réglages » : compte, préférences du foyer, thème, assistant IA, catalogue, à propos. */
export default function SettingsPage() {
  const me = useMe();
  const household = useHousehold();
  const health = useServerHealth();
  const logout = useLogoutFlow();

  if (me.isLoading || household.isLoading) return <PageLoader variant="inline" label="Chargement des réglages…" />;
  const user = me.data?.user;
  if (!user || !household.data) {
    return (
      <EmptyState
        emoji="😕"
        title="Impossible d’afficher les réglages"
        description={errorMessage(household.error ?? me.error)}
        action={<Button onClick={() => void household.refetch()}>Réessayer</Button>}
      />
    );
  }

  return (
    <div>
      <PageHeader eyebrow="Kourses" title="Réglages" emoji="⚙️" subtitle="Votre compte, les habitudes du foyer et l’application." />

      <Section title="Compte" icon="👤">
        <Card className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <Avatar name={user.displayName} size="lg" />
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2">
                <span className="truncate font-display text-xl font-semibold text-ink">{user.displayName}</span>
                <Badge tone={user.role === 'owner' ? 'aubergine' : 'neutral'}>{user.role === 'owner' ? 'Propriétaire du foyer' : 'Membre du foyer'}</Badge>
              </p>
              <p className="truncate text-sm text-ink-soft">{user.email}</p>
              <p className="mt-0.5 truncate text-[13px] text-ink-soft">Foyer « {household.data.name} »</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <LinkButton to="/foyer" variant="outline" size="sm">
              Gérer le foyer
            </LinkButton>
            <Button variant="outline" size="sm" leftIcon={<LogOut />} onClick={() => void logout.run()} loading={logout.pending}>
              Se déconnecter
            </Button>
          </div>
        </Card>
      </Section>

      <Section title="Préférences du foyer" icon="🍳" description="Elles guident l’assistant lorsqu’il compose les menus et la liste de courses.">
        <HouseholdPreferencesCard household={household.data} />
      </Section>

      <Section title="Apparence" icon="🎨">
        <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[15px] font-semibold text-ink">Thème</p>
            <p className="text-[13px] text-ink-soft">« Auto » suit le réglage du téléphone ou de l’ordinateur.</p>
          </div>
          <ThemeToggle variant="segmented" />
        </Card>
      </Section>

      <Section title="Services" icon="🧩" description="L’assistant IA et les prix Leclerc utilisés pour chiffrer les courses.">
        <div className="flex flex-col gap-4">
          <AiStatusCard />
          <CatalogImportCard />
        </div>
      </Section>

      <Section title="À propos" icon="ℹ️">
        <Card variant="soft">
          <CardHeader>
            <Logo size="md" tagline="Menus · courses · budget" />
          </CardHeader>
          <CardDescription className="max-w-2xl">
            Kourses prépare les menus de la semaine, chiffre la liste de courses aux prix Leclerc et tient le budget de la famille. Application privée : vos
            données (profils, allergies, dépenses) restent sur votre serveur ; l’assistant ne reçoit que le nécessaire, sans nom de famille ni identifiant.
          </CardDescription>
          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
            <div className="flex gap-1.5">
              <dt className="text-ink-soft">Version du serveur :</dt>
              <dd className="tabular font-semibold text-ink">{health.data?.version ?? (health.isError ? 'indisponible' : '…')}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-ink-soft">Comptes du foyer :</dt>
              <dd className="tabular font-semibold text-ink">{household.data.members.length}</dd>
            </div>
          </dl>
        </Card>
      </Section>
    </div>
  );
}
