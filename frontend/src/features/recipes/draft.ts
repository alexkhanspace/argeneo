import type { RecipeDraft, RecipeInput } from '@shared/api-types';

/** Origine d'un brouillon transmis à l'éditeur. */
export type DraftSource = 'dictation' | 'text' | 'suggestion' | 'voice';

/** État de navigation vers /recettes/nouvelle : brouillon à relire avant enregistrement. */
export interface RecipeEditorLocationState {
  draft?: RecipeDraft;
  source?: DraftSource;
}

/** Lit l'état de navigation (tolère un état absent ou d'une autre forme). */
export function readEditorState(state: unknown): RecipeEditorLocationState {
  if (!state || typeof state !== 'object') return {};
  const s = state as Record<string, unknown>;
  const draft = s.draft;
  const out: RecipeEditorLocationState = {};
  if (draft && typeof draft === 'object' && typeof (draft as RecipeDraft).title === 'string' && Array.isArray((draft as RecipeDraft).ingredients)) out.draft = draft as RecipeDraft;
  if (s.source === 'dictation' || s.source === 'text' || s.source === 'suggestion' || s.source === 'voice') out.source = s.source;
  return out;
}

/** Brouillon → corps de POST /recipes (les champs de relecture ne sont pas envoyés). */
export function draftToInput(draft: RecipeDraft): RecipeInput {
  const { assumptions: _assumptions, transcript: _transcript, ...input } = draft;
  return input;
}
