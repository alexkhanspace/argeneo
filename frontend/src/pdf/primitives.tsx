/**
 * Briques visuelles partagées par les documents PDF : logo, visuels de repli (dégradé +
 * monogramme, les emojis ne s'affichent pas dans un PDF), photo, cases à cocher, pastilles,
 * pied de page.
 */
import type { ReactNode } from 'react';
import { Circle, Defs, Image, LinearGradient, Path, Rect, Stop, Svg, Text, View } from '@react-pdf/renderer';
import { gradientFor, hashString } from '@/lib/visual';
import { monogram, pdfText } from './text';
import { C, TONES, type PdfTheme, type Tone } from './theme';

let gradientSeq = 0;
/** Identifiant unique de dégradé SVG (les définitions sont globales au document). */
function gradientId(prefix: string): string {
  gradientSeq += 1;
  return `${prefix}${gradientSeq}`;
}

/** Vecteur d'un angle CSS de dégradé linéaire, en coordonnées de boîte (0–1). */
function cssAngleVector(angle: number) {
  const rad = (angle * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  return { x1: 0.5 - 0.5 * sin, y1: 0.5 + 0.5 * cos, x2: 0.5 + 0.5 * sin, y2: 0.5 - 0.5 * cos };
}

/** Monogramme Kourses (K crème sur tomate, feuille de basilic), comme dans l'application. */
export function LogoMark({ size = 18 }: { size?: number }) {
  const bg = gradientId('logo-bg');
  const leaf = gradientId('logo-leaf');
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Defs>
        <LinearGradient id={bg} x1="0.1" y1="0.03" x2="0.9" y2="0.97">
          <Stop offset="0" stopColor="#F57A5A" />
          <Stop offset="0.55" stopColor="#E8553D" />
          <Stop offset="1" stopColor="#D23F28" />
        </LinearGradient>
        <LinearGradient id={leaf} x1="0" y1="1" x2="1" y2="0">
          <Stop offset="0" stopColor="#2F9140" />
          <Stop offset="1" stopColor="#6FCB7B" />
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={64} height={64} rx={18} fill={`url(#${bg})`} />
      <Rect x={16} y={13} width={10.5} height={38} rx={5.25} fill="#FFF8F1" />
      <Path d="M27 33.5 L43.5 50" stroke="#FFF8F1" strokeWidth={10.5} strokeLinecap="round" />
      <Path d="M25.5 35 Q26 16.5 49.5 11 Q47 32.5 25.5 35 Z" fill={`url(#${leaf})`} stroke="#FFF8F1" strokeWidth={2} strokeLinejoin="round" />
    </Svg>
  );
}

/** Logo complet : monogramme + « Kourses ». */
export function Brand({ t, size = 14, color = C.ink }: { t: PdfTheme; size?: number; color?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <LogoMark size={size + 4} />
      <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize: size, color, marginLeft: size * 0.35 }}>Kourses</Text>
    </View>
  );
}

export interface FoodArtProps {
  t: PdfTheme;
  /** Graine du dégradé (titre du plat) — même palette que l'application. */
  seed: string;
  /** Texte du monogramme (défaut : initiales de la graine). */
  label?: string;
  width: number;
  height: number;
  radius?: number;
}

/** Visuel de repli d'un plat sans photo : dégradé chaud, formes organiques et monogramme. */
export function FoodArt({ t, seed, label, width, height, radius = 12 }: FoodArtProps) {
  const g = gradientFor(seed);
  const h = hashString(seed);
  const id = gradientId('food');
  const v = cssAngleVector(g.angle);
  const min = Math.min(width, height);
  const text = label ?? monogram(seed);
  const fontSize = Math.max(8, min * (text.length > 1 ? 0.36 : 0.46));
  const shift = ((h >>> 6) % 20) / 100; // 0 … 0,19
  return (
    <View style={{ width, height, position: 'relative', borderRadius: radius, overflow: 'hidden' }}>
      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ position: 'absolute', top: 0, left: 0 }}>
        <Defs>
          <LinearGradient id={id} x1={v.x1} y1={v.y1} x2={v.x2} y2={v.y2}>
            <Stop offset="0" stopColor={g.from} />
            <Stop offset="1" stopColor={g.to} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} rx={radius} fill={`url(#${id})`} />
        <Circle cx={width * (0.86 - shift / 2)} cy={height * 0.08} r={min * 0.46} fill={g.accent} fillOpacity={0.5} />
        <Circle cx={width * (0.1 + shift)} cy={height * 1.02} r={min * 0.5} fill={g.to} fillOpacity={0.35} />
        <Circle cx={width * 0.5} cy={height * 0.5} r={min * 0.3} fill="#ffffff" fillOpacity={0.16} />
      </Svg>
      <View style={{ position: 'absolute', top: 0, left: 0, width, height, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize, color: '#ffffff', opacity: 0.94, letterSpacing: text.length > 1 ? fontSize * 0.02 : 0 }}>{text}</Text>
      </View>
    </View>
  );
}

/** Photo (data URL JPEG/PNG) ou visuel de repli, aux dimensions fixes. */
export function DishImage({ t, seed, src, width, height, radius = 12 }: { t: PdfTheme; seed: string; src: string | null | undefined; width: number; height: number; radius?: number }) {
  if (!src) return <FoodArt t={t} seed={seed} width={width} height={height} radius={radius} />;
  return <Image src={src} style={{ width, height, borderRadius: radius, objectFit: 'cover' }} />;
}

/** Case à cocher (vide, ou cochée en basilic). */
export function CheckBox({ size = 9, checked = false }: { size?: number; checked?: boolean }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.24,
        borderWidth: checked ? 0 : 1,
        borderColor: C.inkFaint,
        backgroundColor: checked ? C.basilStrong : C.white,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {checked && (
        <Svg width={size * 0.72} height={size * 0.72} viewBox="0 0 10 10">
          <Path d="M1.8 5.3 L4.1 7.5 L8.3 2.6" stroke="#ffffff" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </Svg>
      )}
    </View>
  );
}

/** Pastille colorée (rayon, personne…). */
export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

/** Pastille ronde avec initiale (personne présente). */
export function InitialDot({ t, name, color, size = 12 }: { t: PdfTheme; name: string; color: string; size?: number }) {
  const initial = pdfText(name).charAt(0).toLocaleUpperCase('fr-FR') || '?';
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: t.fonts.sans, fontWeight: 800, fontSize: size * 0.55, color: '#ffffff', lineHeight: 1 }}>{initial}</Text>
    </View>
  );
}

/** Étiquette arrondie teintée. */
export function Chip({ t, tone = 'tomato', children }: { t: PdfTheme; tone?: Tone | 'neutral'; children: ReactNode }) {
  const look = tone === 'neutral' ? { soft: C.surface3, ink: C.inkSoft } : TONES[tone];
  return (
    <View style={{ backgroundColor: look.soft, borderRadius: 8, paddingVertical: 2.5, paddingHorizontal: 7, marginRight: 4, marginBottom: 4 }}>
      <Text style={{ fontFamily: t.fonts.sans, fontWeight: 600, fontSize: 7.5, color: look.ink }}>{children}</Text>
    </View>
  );
}

/** Petite statistique : libellé en capitales au-dessus d'une valeur. */
export function Stat({ t, label, value, tone }: { t: PdfTheme; label: string; value: string; tone?: Tone }) {
  return (
    <View style={{ marginRight: 16, marginBottom: 6 }}>
      <Text style={{ fontFamily: t.fonts.sans, fontWeight: 800, fontSize: 6.5, letterSpacing: 0.9, color: tone ? TONES[tone].ink : C.inkFaint, textTransform: 'uppercase' }}>{pdfText(label)}</Text>
      <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize: 12.5, color: C.ink, marginTop: 1 }}>{pdfText(value)}</Text>
    </View>
  );
}

/** Titre de section avec filet coloré. */
export function SectionTitle({ t, children, aside, tone = 'tomato', size = 'md' }: { t: PdfTheme; children: ReactNode; aside?: ReactNode; tone?: Tone; size?: 'sm' | 'md' }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: size === 'sm' ? 6 : 9 }} wrap={false}>
      <View style={{ width: 4, height: size === 'sm' ? 11 : 15, borderRadius: 2, backgroundColor: TONES[tone].solid, marginRight: 7 }} />
      <Text style={size === 'sm' ? t.s.h3 : t.s.h2}>{children}</Text>
      {aside ? <Text style={{ fontSize: size === 'sm' ? 8 : 9, color: C.inkSoft, marginLeft: 8 }}>{aside}</Text> : null}
    </View>
  );
}

/** Pied de page fixe : marque, libellé du document et numéro de page. */
export function PageFooter({ t, label, landscape = false }: { t: PdfTheme; label?: string; landscape?: boolean }) {
  const side = landscape ? 32 : 40;
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        bottom: landscape ? 16 : 22,
        left: side,
        right: side,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderTopWidth: 0.75,
        borderTopColor: C.line,
        paddingTop: 6,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1 }}>
        <LogoMark size={11} />
        <Text style={{ fontFamily: t.fonts.display, fontWeight: 600, fontSize: 8.5, color: C.ink, marginLeft: 4 }}>Kourses</Text>
        {label ? (
          <Text style={{ fontSize: 7.5, color: C.inkFaint, marginLeft: 6, maxLines: 1, textOverflow: 'ellipsis' }}>· {pdfText(label)}</Text>
        ) : null}
      </View>
      <Text style={{ fontSize: 7.5, color: C.inkFaint }} render={({ pageNumber, totalPages }) => `${pageNumber}\u00A0/\u00A0${totalPages}`} />
    </View>
  );
}
