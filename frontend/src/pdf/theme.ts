/**
 * Charte des PDF : couleurs de la marque (mêmes valeurs que styles/index.css, thème clair),
 * styles typographiques partagés. Pensée pour l'impression : fond blanc, aplats légers.
 */
import { StyleSheet } from '@react-pdf/renderer';
import type { PdfFonts } from './fonts';

export const C = {
  ink: '#2b2118',
  inkSoft: '#6e6259',
  inkFaint: '#9a8b7f',
  line: '#f0e3d5',
  lineStrong: '#e3d1bf',
  canvas: '#fff8f1',
  surface2: '#fdf3e9',
  surface3: '#f8e8d9',
  white: '#ffffff',
  tomato: '#e8553d',
  tomatoStrong: '#d4422b',
  tomatoSoft: '#fde9e3',
  tomatoInk: '#b8361f',
  basil: '#3fa34d',
  basilStrong: '#2a7f37',
  basilSoft: '#e4f3e5',
  basilInk: '#24732f',
  saffron: '#f2b134',
  saffronSoft: '#fdf1d6',
  saffronInk: '#8a5a00',
  blueberry: '#4f6bed',
  blueberrySoft: '#e8ecfd',
  blueberryInk: '#3349c4',
  aubergine: '#6b3fa0',
  aubergineSoft: '#f0e8f8',
  aubergineInk: '#5a2e8f',
} as const;

export type Tone = 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine';

export const TONES: Record<Tone, { solid: string; soft: string; ink: string }> = {
  tomato: { solid: C.tomato, soft: C.tomatoSoft, ink: C.tomatoInk },
  basil: { solid: C.basil, soft: C.basilSoft, ink: C.basilInk },
  saffron: { solid: C.saffron, soft: C.saffronSoft, ink: C.saffronInk },
  blueberry: { solid: C.blueberry, soft: C.blueberrySoft, ink: C.blueberryInk },
  aubergine: { solid: C.aubergine, soft: C.aubergineSoft, ink: C.aubergineInk },
};

/** Couleur d'un créneau de repas (même code couleur que l'application). */
export const SLOT_TONE = { breakfast: 'saffron', lunch: 'basil', dinner: 'aubergine' } as const satisfies Record<string, Tone>;

/** Format A4 en points. */
export const A4 = { width: 595.28, height: 841.89 } as const;

/**
 * Attention : react-pdf convertit un interligne sans unité en points à l'endroit où il est
 * déclaré, puis en hérite la valeur absolue. Pas d'interligne sur la page donc (chaque texte
 * garde l'interligne naturel de sa police) ; un texte qui fixe le sien le déclare avec sa taille.
 */
export function buildStyles(fonts: PdfFonts) {
  return StyleSheet.create({
    page: {
      fontFamily: fonts.sans,
      fontSize: 10,
      color: C.ink,
      backgroundColor: C.white,
      paddingTop: 36,
      paddingBottom: 54,
      paddingHorizontal: 40,
    },
    pageLandscape: {
      fontFamily: fonts.sans,
      fontSize: 9,
      color: C.ink,
      backgroundColor: C.white,
      paddingTop: 30,
      paddingBottom: 44,
      paddingHorizontal: 32,
    },
    eyebrow: { fontFamily: fonts.sans, fontWeight: 800, fontSize: 8, letterSpacing: 1.2, color: C.tomatoInk, textTransform: 'uppercase' },
    h1: { fontFamily: fonts.display, fontWeight: 600, fontSize: 30, lineHeight: 1.08, color: C.ink },
    h2: { fontFamily: fonts.display, fontWeight: 600, fontSize: 17, lineHeight: 1.15, color: C.ink },
    h3: { fontFamily: fonts.display, fontWeight: 600, fontSize: 13, lineHeight: 1.2, color: C.ink },
    lead: { fontFamily: fonts.display, fontWeight: 400, fontSize: 12, lineHeight: 1.4, color: C.inkSoft },
    body: { fontSize: 10, lineHeight: 1.45 },
    small: { fontSize: 8.5, color: C.inkSoft },
    tiny: { fontSize: 7.5, color: C.inkFaint },
    strong: { fontWeight: 600 },
    heavy: { fontWeight: 800 },
    soft: { color: C.inkSoft },
    faint: { color: C.inkFaint },
    row: { flexDirection: 'row' },
    sectionTitleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 8 },
  });
}

export type PdfStyles = ReturnType<typeof buildStyles>;

/** Thème transmis à tous les composants d'un document. */
export interface PdfTheme {
  fonts: PdfFonts;
  s: PdfStyles;
}

export function buildTheme(fonts: PdfFonts): PdfTheme {
  return { fonts, s: buildStyles(fonts) };
}
