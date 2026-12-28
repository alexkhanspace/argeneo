/**
 * Polices des PDF : Fraunces (titres) et Plus Jakarta Sans (texte), les mêmes que l'application.
 *
 * Les fichiers sont les polices variables WOFF2 de @fontsource-variable (sous-ensemble latin),
 * importées par URL (chargées seulement à la génération d'un PDF). @react-pdf/renderer les lit
 * avec fontkit ; chaque graisse est une « instance » de la police variable : on passe les
 * réglages d'axes à fontkit via l'option `postscriptName` (fontkit.create(buffer, réglages)).
 *
 * Les instances d'une même police partagent leurs tables : pdfkit les fusionnerait en une seule
 * police embarquée (même nom PostScript). Chaque instance chargée reçoit donc un nom PostScript
 * propre avant le rendu. En cas d'échec (navigateur ancien, fichier introuvable), les documents
 * utilisent Times et Helvetica, intégrées à tous les lecteurs PDF.
 */
import { Font } from '@react-pdf/renderer';
// Chemins relatifs : le paquet n'exporte que ses feuilles CSS, pas ses fichiers de police.
import frauncesUrl from '../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-full-normal.woff2?url';
import jakartaUrl from '../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url';

export interface PdfFonts {
  /** Famille des titres (Fraunces, sinon Times-Roman). */
  display: string;
  /** Famille du texte (Plus Jakarta Sans, sinon Helvetica). */
  sans: string;
  /** true : polices de la marque ; false : polices standard de repli. */
  brand: boolean;
}

const DISPLAY_FAMILY = 'KoursesDisplay';
const SANS_FAMILY = 'KoursesSans';

const FALLBACK: PdfFonts = { display: 'Times-Roman', sans: 'Helvetica', brand: false };

interface Instance {
  weight: number;
  /** Réglages des axes de la police variable (opsz, wght, SOFT, WONK). */
  axes: Record<string, number>;
  /** Nom PostScript unique de l'instance embarquée. */
  name: string;
}

const DISPLAY_INSTANCES: Instance[] = [
  { weight: 400, axes: { opsz: 24, wght: 430, SOFT: 30, WONK: 0 }, name: 'KoursesFraunces-Regular' },
  { weight: 600, axes: { opsz: 72, wght: 600, SOFT: 50, WONK: 0 }, name: 'KoursesFraunces-SemiBold' },
];

const SANS_INSTANCES: Instance[] = [
  { weight: 400, axes: { wght: 400 }, name: 'KoursesJakarta-Regular' },
  { weight: 600, axes: { wght: 600 }, name: 'KoursesJakarta-SemiBold' },
  { weight: 800, axes: { wght: 780 }, name: 'KoursesJakarta-ExtraBold' },
];

let fontsPromise: Promise<PdfFonts> | null = null;

function register(family: string, src: string, instances: Instance[]) {
  Font.register({
    family,
    fonts: instances.map((i) => ({
      src,
      fontWeight: i.weight,
      // fontkit accepte un nom d'instance OU un objet de réglages d'axes (le type annonce une chaîne).
      postscriptName: i.axes as unknown as string,
    })),
  });
}

/** Charge chaque instance et lui donne un nom PostScript propre (voir l'en-tête du fichier). */
async function loadInstances(family: string, instances: Instance[]): Promise<void> {
  const registered = Font.getRegisteredFonts()[family];
  if (!registered) throw new Error(`Police ${family} non enregistrée.`);
  await Promise.all(
    registered.sources.map(async (source, index) => {
      await source.load();
      const data = source.data;
      const instance = instances[index];
      if (!data || !instance) throw new Error(`Police ${family} illisible.`);
      if (data.postscriptName !== instance.name) {
        source.data = Object.create(data, { postscriptName: { value: instance.name, enumerable: true } }) as typeof data;
      }
    }),
  );
}

async function setup(): Promise<PdfFonts> {
  // Pas de césure : l'algorithme par défaut est anglais (« fro-mage »).
  Font.registerHyphenationCallback((word) => [word]);
  try {
    if (!Font.getRegisteredFonts()[DISPLAY_FAMILY]) register(DISPLAY_FAMILY, frauncesUrl, DISPLAY_INSTANCES);
    if (!Font.getRegisteredFonts()[SANS_FAMILY]) register(SANS_FAMILY, jakartaUrl, SANS_INSTANCES);
    await Promise.all([loadInstances(DISPLAY_FAMILY, DISPLAY_INSTANCES), loadInstances(SANS_FAMILY, SANS_INSTANCES)]);
    return { display: DISPLAY_FAMILY, sans: SANS_FAMILY, brand: true };
  } catch (err) {
    console.warn('Polices Kourses indisponibles pour le PDF, repli sur Helvetica/Times.', err);
    return FALLBACK;
  }
}

/** Polices prêtes pour le rendu (chargées une fois par session). */
export function ensurePdfFonts(): Promise<PdfFonts> {
  if (!fontsPromise) fontsPromise = setup();
  return fontsPromise;
}
