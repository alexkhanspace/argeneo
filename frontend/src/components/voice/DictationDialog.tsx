import type { ReactNode } from 'react';

/**
 * Fenêtre « Dicter ou écrire » réutilisable (recettes, placard/DLC…) — STUB,
 * propriétaire : agent gemini (vague 1). L'utilisateur parle (micro → WAV) ou tape un texte,
 * puis onSubmit reçoit l'un ou l'autre. Le parent fait l'appel API et gère la suite.
 */
export interface DictationDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Consigne affichée sous le titre. */
  hint?: string;
  /** Exemples cliquables (remplissent le champ texte). */
  examples?: string[];
  onSubmit: (input: { audio?: Blob; text?: string }) => Promise<void>;
  busy?: boolean;
  /** Contenu additionnel (ex. aperçu du résultat). */
  children?: ReactNode;
}
export function DictationDialog(_props: DictationDialogProps) {
  return null;
}
