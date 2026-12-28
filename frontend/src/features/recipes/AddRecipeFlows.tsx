import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { BookOpen, ChevronDown, Mic, PenLine, Plus, Sparkles, Tag } from 'lucide-react';
import { errorMessage } from '@/api/client';
import { useAuthStatus } from '@/api/queries/auth';
import { useParseRecipe, useStarterPack } from '@/api/queries/recipes';
import { Button, DropdownMenu, useConfirm, type ButtonProps, type DropdownItem } from '@/components/ui';
import { DictationDialog } from '@/components/voice/DictationDialog';
import { NBSP, plural } from '@/lib/format';
import { DICTATION_EXAMPLES } from './constants';
import type { RecipeEditorLocationState } from './draft';
import { SuggestionsDialog } from './SuggestionsDialog';

export type AddRecipeAction = 'dictate' | 'manual' | 'ideas' | 'promoIdeas' | 'starter';

/**
 * Parcours d'ajout de recettes partagés par la page et ses états vides :
 * dictée (→ éditeur pré-rempli), saisie à la main, idées de Gemini (avec ou sans les promos de la semaine),
 * pack de démarrage.
 *   const flows = useAddRecipeFlows();  flows.start('dictate');  …  {flows.dialogs}
 */
export function useAddRecipeFlows() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const parse = useParseRecipe();
  const starter = useStarterPack();
  const status = useAuthStatus();
  const aiReady = status.data?.geminiConfigured ?? false;
  const [dictating, setDictating] = useState(false);
  const [ideas, setIdeas] = useState(false);
  // Mode gardé à la fermeture (le titre ne change pas pendant l'animation de sortie).
  const [ideasWithPromos, setIdeasWithPromos] = useState(false);

  const runStarterPack = useCallback(async () => {
    const ok = await confirm({
      title: 'Ajouter le pack de démarrage ?',
      description:
        'Seize grands classiques familiaux pour quatre personnes : carbonara, gratin dauphinois, poulet rôti, quiche lorraine, chili, crêpes… Les recettes déjà présentes ne sont pas dupliquées.',
      confirmLabel: 'Ajouter les classiques',
      tone: 'primary',
      emoji: '📚',
    });
    if (!ok) return;
    const id = toast.loading('Ajout des classiques et chiffrage avec les prix Leclerc…');
    starter.mutate(undefined, {
      onSuccess: (res) => {
        if (res.created === 0) toast.success('Tous les classiques sont déjà dans vos recettes.', { id });
        else
          toast.success(
            `${res.created}${NBSP}${plural(res.created, 'recette ajoutée', 'recettes ajoutées')}${res.skipped ? ` (${res.skipped}${NBSP}déjà présentes)` : ''}.`,
            { id },
          );
      },
      onError: (err) => toast.error(errorMessage(err), { id }),
    });
  }, [confirm, starter]);

  const start = useCallback(
    (action: AddRecipeAction) => {
      if (action === 'dictate') setDictating(true);
      else if (action === 'ideas' || action === 'promoIdeas') {
        setIdeasWithPromos(action === 'promoIdeas');
        setIdeas(true);
      }
      else if (action === 'manual') navigate('/recettes/nouvelle');
      else void runStarterPack();
    },
    [navigate, runStarterPack],
  );

  const menuItems = useMemo<DropdownItem[]>(
    () => [
      { label: 'Dicter une recette', icon: <Mic />, onSelect: () => start('dictate') },
      { label: 'Saisir à la main', icon: <PenLine />, onSelect: () => start('manual') },
      'separator',
      { label: 'Idées de Gemini', icon: <Sparkles />, onSelect: () => start('ideas') },
      { label: 'Idées avec les promos', icon: <Tag />, onSelect: () => start('promoIdeas') },
      { label: 'Pack de démarrage', icon: <BookOpen />, onSelect: () => start('starter') },
    ],
    [start],
  );

  const dialogs: ReactNode = (
    <>
      <DictationDialog
        open={dictating}
        onClose={() => setDictating(false)}
        title="Dicter une recette"
        hint={
          aiReady
            ? 'Racontez-la comme à un ami : ingrédients, quantités, étapes et cuisson. Kourses met tout en forme, vous relisez avant d’enregistrer.'
            : 'Collez ou tapez la recette : Kourses repère les ingrédients et les étapes. La dictée au micro demande l’assistant Gemini.'
        }
        examples={DICTATION_EXAMPLES}
        busy={parse.isPending}
        onSubmit={async (input) => {
          const draft = await parse.mutateAsync(input.audio ? { audio: input.audio, text: input.text } : { text: input.text ?? '' });
          setDictating(false);
          const state: RecipeEditorLocationState = { draft, source: input.audio ? 'dictation' : 'text' };
          navigate('/recettes/nouvelle', { state });
        }}
      />
      <SuggestionsDialog open={ideas} promos={ideasWithPromos} onClose={() => setIdeas(false)} />
    </>
  );

  return { start, menuItems, dialogs, starterPending: starter.isPending, aiReady };
}

export interface AddRecipeMenuProps {
  items: DropdownItem[];
  size?: ButtonProps['size'];
  fullWidth?: boolean;
  className?: string;
}

/** Bouton « Ajouter » avec le menu des parcours d'ajout. */
export function AddRecipeMenu({ items, size = 'md', fullWidth, className }: AddRecipeMenuProps) {
  return (
    <DropdownMenu
      label="Ajouter une recette"
      align="end"
      items={items}
      trigger={
        <Button size={size} fullWidth={fullWidth} className={className} leftIcon={<Plus />} rightIcon={<ChevronDown className="opacity-80" />}>
          Ajouter
        </Button>
      }
    />
  );
}
