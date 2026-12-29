import type { MealDto } from '@shared/api-types';
import { SwapChooser } from './QuickSwap';

export interface SwapPanelProps {
  meal: MealDto;
  /** Appelé après le remplacement du plat. */
  onAdopted?: () => void;
}

/**
 * Propositions dans la fiche du repas : mêmes filtres rapides et même échange en un toucher
 * (remplacement immédiat + « Annuler ») que le bouton « Échanger » des cartes.
 */
export function SwapPanel({ meal, onAdopted }: SwapPanelProps) {
  return <SwapChooser meal={meal} layout="inline" onDone={onAdopted} />;
}
