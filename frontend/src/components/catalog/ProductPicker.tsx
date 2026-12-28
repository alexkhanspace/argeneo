import type { ProductSummary } from '@shared/api-types';

/** Recherche + choix d'un produit du catalogue (dialogue) — STUB, propriétaire : agent catalog. */
export interface ProductPickerProps {
  open: boolean;
  onClose: () => void;
  onPick: (product: ProductSummary) => void;
  initialQuery?: string;
  /** true : alimentaire seulement ; false : non alimentaire seulement ; undefined : tout. */
  food?: boolean;
  title?: string;
}
export function ProductPicker(_props: ProductPickerProps) {
  return null;
}
