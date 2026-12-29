/**
 * Nutrition (affichage) — composants réutilisables par les recettes et le planning :
 *   NutritionBadge   pastille « 🔥 620 kcal » d'une portion (cartes de repas, listes)
 *   NutritionPanel   valeurs d'une portion : énergie, répartition, tableau par nutriment, couverture
 *   DayNutritionBar  apports du jour par personne face au besoin (variantes full / compact)
 */
export { NutritionBadge, type NutritionBadgeProps } from './NutritionBadge';
export { NutritionPanel, type NutritionPanelPerson, type NutritionPanelProps } from './NutritionPanel';
export { DayNutritionBar, type DayNutritionBarProps, type DayNutritionPerson } from './DayNutritionBar';
export * from './model';
