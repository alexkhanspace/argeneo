import { useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { ApiError, errorMessage } from '@/api/client';
import { usePersons } from '@/api/queries/household';
import { useRecipe } from '@/api/queries/recipes';
import { Button, Card, EmptyState, LinkButton, Skeleton, SkeletonText } from '@/components/ui';
import { readEditorState } from '@/features/recipes/draft';
import { RecipeForm } from '@/features/recipes/edit/RecipeForm';
import { emptyForm, formFromDetail, formFromInput } from '@/features/recipes/form';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Page d'édition : /recettes/nouvelle (vierge, ou brouillon transmis par location.state.draft)
 * et /recettes/:id/modifier.
 */
export default function RecipeEditPage() {
  const { id } = useParams();
  const location = useLocation();
  // Une nouvelle navigation (autre brouillon) repart d'un formulaire neuf.
  return id ? <EditExisting key={id} id={id} /> : <CreateNew key={location.key} />;
}

function CreateNew() {
  const location = useLocation();
  const persons = usePersons();
  // L'état de navigation est lu une seule fois (un rechargement garde le brouillon tant que l'entrée d'historique existe).
  const [editorState] = useState(() => readEditorState(location.state));
  const householdSize = persons.data ? persons.data.filter((p) => p.isActive).length : null;
  const waitForHousehold = !editorState.draft && persons.isPending;

  const initial = useMemo(() => {
    if (editorState.draft) return formFromInput(editorState.draft, householdSize && householdSize > 0 ? householdSize : 4);
    return emptyForm(householdSize && householdSize > 0 ? householdSize : 4);
    // Le formulaire est initialisé une fois (après le chargement des personnes pour les portions par défaut).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitForHousehold]);

  if (waitForHousehold) return <FormSkeleton />;
  return (
    <RecipeForm
      mode="create"
      initial={initial}
      draft={editorState.draft ? { assumptions: editorState.draft.assumptions ?? [], transcript: editorState.draft.transcript, source: editorState.source } : undefined}
    />
  );
}

function EditExisting({ id }: { id: string }) {
  const valid = UUID_RE.test(id);
  const query = useRecipe(valid ? id : null);
  const recipe = query.data;
  const initial = useMemo(() => (recipe ? formFromDetail(recipe) : null), [recipe?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!valid || (query.isError && query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400))) {
    return (
      <Card variant="soft" className="mt-4">
        <EmptyState
          emoji="🍳"
          title="Recette introuvable"
          description="Elle a peut-être été supprimée, ou le lien est incomplet."
          action={
            <LinkButton to="/recettes" leftIcon={<ArrowLeft />}>
              Retour aux recettes
            </LinkButton>
          }
        />
      </Card>
    );
  }
  if (query.isError && !recipe) {
    return (
      <Card variant="soft" className="mt-4">
        <EmptyState
          emoji="📡"
          title="Impossible de charger la recette"
          description={errorMessage(query.error)}
          action={
            <Button variant="outline" leftIcon={<RefreshCw />} onClick={() => void query.refetch()}>
              Réessayer
            </Button>
          }
        />
      </Card>
    );
  }
  if (!recipe || !initial) return <FormSkeleton />;
  if (recipe.archived) {
    return (
      <Card variant="soft" className="mt-4">
        <EmptyState
          emoji="🗃️"
          title="Recette supprimée"
          description="Restaurez-la depuis sa fiche avant de la modifier."
          action={
            <LinkButton to={`/recettes/${recipe.id}`} leftIcon={<ArrowLeft />}>
              Voir la fiche
            </LinkButton>
          }
        />
      </Card>
    );
  }
  return <RecipeForm key={recipe.id} mode="edit" initial={initial} recipe={recipe} />;
}

function FormSkeleton() {
  return (
    <div aria-busy="true" aria-label="Chargement du formulaire">
      <Skeleton shape="text" className="mb-2 w-28" />
      <Skeleton className="mb-8 h-10 w-72" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          <div className="rounded-3xl border border-line/70 bg-surface p-5">
            <div className="flex gap-4">
              <Skeleton className="size-[72px] rounded-3xl" />
              <div className="flex-1 space-y-2">
                <Skeleton shape="text" className="w-16" />
                <Skeleton className="h-13" />
              </div>
            </div>
            <SkeletonText lines={2} className="mt-5" />
          </div>
          <Skeleton className="h-72 rounded-3xl" />
        </div>
        <div className="space-y-5">
          <Skeleton className="h-64 rounded-3xl" />
          <Skeleton className="h-48 rounded-3xl" />
        </div>
      </div>
    </div>
  );
}
