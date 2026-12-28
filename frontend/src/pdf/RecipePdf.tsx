/** PDF d'une recette (A4 portrait), quantités à l'échelle des portions demandées. */
import { Document, Page } from '@react-pdf/renderer';
import type { RecipeDetail, ReferenceData } from '@shared/api-types';
import { PageFooter } from './primitives';
import { RecipeSheet } from './recipe';
import { pdfText } from './text';
import type { PdfTheme } from './theme';

export interface RecipePdfProps {
  t: PdfTheme;
  recipe: RecipeDetail;
  reference: ReferenceData | null;
  photo: string | null;
  householdName: string | null;
}

export function RecipePdf({ t, recipe, reference, photo, householdName }: RecipePdfProps) {
  return (
    <Document
      title={pdfText(recipe.title)}
      author={householdName ? pdfText(householdName) : 'Kourses'}
      subject={pdfText(`Recette pour ${recipe.scaledServings} portions`)}
      creator="Kourses"
      producer="Kourses"
      language="fr-FR"
    >
      <Page size="A4" style={t.s.page}>
        <RecipeSheet t={t} recipe={recipe} reference={reference} photo={photo} />
        <PageFooter t={t} label={recipe.title} />
      </Page>
    </Document>
  );
}
