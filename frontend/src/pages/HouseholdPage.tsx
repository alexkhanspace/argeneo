import { useState } from 'react';
import { Pencil, Plus, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import type { PersonDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useMe } from '@/api/queries/auth';
import { useDeletePerson, useHousehold, usePersons, useUpdatePerson } from '@/api/queries/household';
import { PageLoader } from '@/components/layout/PageLoader';
import { PersonAvatarStack } from '@/components/persons/PersonAvatar';
import { Button, EmptyState, IconButton, PageHeader, Section, useConfirm } from '@/components/ui';
import { BudgetCard } from '@/features/foyer/BudgetCard';
import { InviteCard } from '@/features/foyer/InviteCard';
import { InviteFamilyCard } from '@/features/invites/InviteFamilyCard';
import { MembersCard } from '@/features/foyer/MembersCard';
import { PersonCard } from '@/features/foyer/PersonCard';
import { PersonEditorDialog } from '@/features/foyer/PersonEditorDialog';
import { RenameHouseholdDialog } from '@/features/foyer/RenameHouseholdDialog';
import { pluralize } from '@/lib/format';

interface EditorState {
  open: boolean;
  person: PersonDto | null;
}

/** Page « Foyer » : personnes, budget, invitation et comptes (+ invitations à créer un foyer pour l'admin). */
export default function HouseholdPage() {
  const me = useMe();
  const householdQuery = useHousehold();
  const personsQuery = usePersons();
  const update = useUpdatePerson();
  const remove = useDeletePerson();
  const confirm = useConfirm();
  const [editor, setEditor] = useState<EditorState>({ open: false, person: null });
  const [renaming, setRenaming] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (householdQuery.isLoading || personsQuery.isLoading || me.isLoading) return <PageLoader variant="inline" label="Chargement du foyer…" />;

  const household = householdQuery.data;
  const persons = personsQuery.data;
  const user = me.data?.user;
  if (!household || !persons || !user) {
    return (
      <EmptyState
        emoji="😕"
        title="Impossible d’afficher le foyer"
        description={errorMessage(householdQuery.error ?? personsQuery.error ?? me.error)}
        action={
          <Button
            onClick={() => {
              void householdQuery.refetch();
              void personsQuery.refetch();
            }}
          >
            Réessayer
          </Button>
        }
      />
    );
  }

  const active = persons.filter((p) => p.isActive);
  const paused = persons.length - active.length;
  const openNew = () => setEditor({ open: true, person: null });
  const openEdit = (person: PersonDto) => setEditor({ open: true, person });

  const toggleActive = async (person: PersonDto) => {
    setBusyId(person.id);
    try {
      await update.mutateAsync({ id: person.id, patch: { isActive: !person.isActive } });
      toast.success(person.isActive ? `Profil de ${person.name} en pause : il n’est plus compté dans les menus` : `Profil de ${person.name} réactivé`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const destroy = async (person: PersonDto) => {
    const ok = await confirm({
      title: `Supprimer ${person.name} ?`,
      description:
        'Suppression définitive : ses absences et ce que l’app a retenu à son sujet disparaissent (ses avis sur les repas sont conservés sans nom). Pour la retirer temporairement des menus, mettez plutôt son profil en pause.',
      confirmLabel: 'Supprimer définitivement',
      emoji: '🗑️',
    });
    if (!ok) return;
    setBusyId(person.id);
    try {
      await remove.mutateAsync(person.id);
      toast.success(`Profil de ${person.name} supprimé`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const subtitle = [
    persons.length ? `${pluralize(active.length, 'personne')} à table` : 'Aucune personne pour l’instant',
    paused ? `${paused} en pause` : null,
    pluralize(household.members.length, 'compte'),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div>
      <PageHeader
        eyebrow="Le foyer"
        title={household.name}
        emoji="🏡"
        subtitle={subtitle}
        actions={
          <>
            <IconButton aria-label="Renommer le foyer" icon={<Pencil />} variant="outline" onClick={() => setRenaming(true)} />
            <Button leftIcon={<UserPlus />} onClick={openNew}>
              Ajouter une personne
            </Button>
          </>
        }
      />

      <Section
        title="À table"
        icon="🍽️"
        description="Besoins et portions sont recalculés à chaque modification d’un profil."
        action={active.length > 1 ? <PersonAvatarStack persons={active} max={5} size="sm" /> : undefined}
      >
        {persons.length === 0 ? (
          <EmptyState
            emoji="🏡"
            stickers={['🍝', '🥕']}
            tone="aubergine"
            title="Qui mange à la maison ?"
            description="Ajoutez chaque personne du foyer : Kourses adapte les portions, évite les allergènes et respecte les goûts de chacun."
            action={
              <Button leftIcon={<Plus />} onClick={openNew}>
                Ajouter une personne
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {persons.map((p) => (
              <PersonCard
                key={p.id}
                person={p}
                busy={busyId === p.id}
                onEdit={() => openEdit(p)}
                onToggleActive={() => void toggleActive(p)}
                onDelete={() => void destroy(p)}
              />
            ))}
            <button
              type="button"
              onClick={openNew}
              className="group flex min-h-48 flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-line-strong p-6 text-center transition-colors hover:border-tomato/50 hover:bg-tomato-soft/40"
            >
              <span className="inline-flex size-14 items-center justify-center rounded-full bg-tomato-soft text-tomato-ink transition-transform duration-200 group-hover:scale-110 group-active:scale-95">
                <Plus className="size-6" aria-hidden="true" />
              </span>
              <span className="font-display text-lg font-semibold text-ink">Ajouter une personne</span>
              <span className="max-w-60 text-[13px] text-ink-soft">Enfant, ado, grand-parent… le nombre de personnes est libre.</span>
            </button>
          </div>
        )}
      </Section>

      <Section title="Budget" icon="💶">
        <BudgetCard household={household} persons={persons} />
      </Section>

      <Section title="Partage" icon="🤝" description="Plusieurs comptes peuvent gérer le même foyer, par exemple les deux parents.">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <InviteCard household={household} me={user} />
          <MembersCard household={household} me={user} />
        </div>
      </Section>

      {user.isAdmin && (
        <Section
          title="Kourses pour vos proches"
          icon="💌"
          description="Réservé à l’administrateur de Kourses : chaque proche invité crée son propre foyer, séparé du vôtre."
        >
          <InviteFamilyCard inviterName={user.displayName} />
        </Section>
      )}

      <PersonEditorDialog
        open={editor.open}
        person={editor.person}
        newIndex={persons.length}
        onClose={() => setEditor((s) => ({ ...s, open: false }))}
      />
      <RenameHouseholdDialog open={renaming} onClose={() => setRenaming(false)} name={household.name} />
    </div>
  );
}
