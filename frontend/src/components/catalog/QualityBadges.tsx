import type { ProductQuality, QualityLabel, QualityTier } from '@shared/api-types';
import { Badge } from '@/components/ui/Badge';
import { toneBorder, toneSoft, toneSolid, toneText, type Tone } from '@/components/ui/tones';
import { cn } from '@/lib/cn';

/**
 * Pastilles de qualité d'un produit (`ProductSummary.quality`, déduite par le serveur de l'EAN,
 * du libellé et du rayon) : labels (« Bio 🌿 », « Label Rouge », « AOP/IGP », « Fermier »…) en
 * fond teinté, gamme (« MDD », « Premier prix », « Terroir », « Haut de gamme ») en contour.
 * Rien n'est affiché pour une marque nationale sans label (gamme « marque »).
 *
 *   <QualityBadges quality={product.quality} />                    // liste, fiche
 *   <QualityBadges quality={item.product?.quality} size="xs" max={3} />  // ligne de courses
 *   <QualityBadges quality={product.quality} variant="solid" />    // sur une photo
 */

export type QualityBadgeKind = QualityLabel | 'terroir' | 'premium' | 'mdd' | 'premier_prix';

export interface QualityBadgeSpec {
  kind: QualityBadgeKind;
  /** Texte de la pastille. */
  label: string;
  icon?: string;
  tone: Tone;
  /** Gamme du produit (affichée en contour) plutôt qu'un label. */
  tier: boolean;
  /** Explication complète (info-bulle). */
  description: string;
}

type SpecBase = Omit<QualityBadgeSpec, 'kind' | 'tier'>;

/** Labels reconnus : texte, emoji, couleur du design system et explication. */
export const QUALITY_LABEL_SPECS: Record<QualityLabel, SpecBase> = {
  bio: { label: 'Bio', icon: '🌿', tone: 'basil', description: 'Agriculture biologique' },
  label_rouge: { label: 'Label Rouge', icon: '🏅', tone: 'tomato', description: 'Label Rouge : qualité supérieure contrôlée' },
  aop_igp: { label: 'AOP/IGP', icon: '🗺️', tone: 'blueberry', description: 'Origine protégée (AOP, AOC ou IGP)' },
  fermier: { label: 'Fermier', icon: '🐓', tone: 'saffron', description: 'Produit fermier' },
  plein_air: { label: 'Plein air', icon: '🌳', tone: 'basil', description: 'Élevé en plein air' },
  msc: { label: 'Pêche durable', icon: '🐟', tone: 'blueberry', description: 'Pêche ou aquaculture responsable (MSC ou ASC)' },
  local: { label: 'Local', icon: '📍', tone: 'aubergine', description: 'Produit local' },
};

/** Gammes, de la moins chère à la plus qualitative (échelle des fiches produit et des réglages). */
export const QUALITY_TIERS: { tier: QualityTier; label: string; short: string; description: string }[] = [
  { tier: 'premier_prix', label: 'Premier prix', short: 'Premier prix', description: 'Eco+ : la gamme la moins chère' },
  { tier: 'mdd', label: 'Marque distributeur', short: 'MDD', description: 'Marque Repère et ses gammes (Bio Village, Délisse…)' },
  { tier: 'marque', label: 'Marque', short: 'Marque', description: 'Marque nationale ou produit sans marque (vrac, coupe)' },
  { tier: 'premium', label: 'Haut de gamme', short: 'Haut de gamme', description: 'Nos Régions ont du Talent, Label Rouge, fermier, Prestige…' },
];

const NRT = 'Nos Régions ont du Talent';

/** Ordre d'affichage : ce qui compte le plus pour choisir d'abord (utile quand `max` tronque). */
const ORDER: QualityBadgeKind[] = ['bio', 'label_rouge', 'terroir', 'premium', 'fermier', 'aop_igp', 'plein_air', 'msc', 'local', 'premier_prix', 'mdd'];

function tierSpec(q: ProductQuality): QualityBadgeSpec | null {
  switch (q.tier) {
    case 'premier_prix':
      return { kind: 'premier_prix', label: 'Premier prix', tone: 'neutral', tier: true, description: `Premier prix${q.brand ? ` ${q.brand}` : ''} : la gamme la moins chère` };
    case 'mdd':
      return { kind: 'mdd', label: 'MDD', tone: 'blueberry', tier: true, description: `Marque distributeur E.Leclerc${q.brand ? ` : ${q.brand}` : ''}` };
    case 'premium':
      if (q.brand === NRT) return { kind: 'terroir', label: 'Terroir', icon: '🧺', tone: 'aubergine', tier: true, description: `${NRT} : spécialité régionale haut de gamme E.Leclerc` };
      // Label Rouge et fermier ont déjà leur pastille : inutile d'ajouter « Haut de gamme ».
      if (q.labels.includes('label_rouge') || q.labels.includes('fermier')) return null;
      return { kind: 'premium', label: 'Haut de gamme', icon: '✨', tone: 'aubergine', tier: true, description: 'Gamme haut de gamme (Prestige, Grand cru…)' };
    default:
      return null;
  }
}

/** Pastilles d'un produit dans l'ordre d'affichage (vide : marque nationale sans label, ou qualité inconnue). */
export function qualityBadgeSpecs(quality: ProductQuality | null | undefined): QualityBadgeSpec[] {
  if (!quality) return [];
  const specs: QualityBadgeSpec[] = quality.labels.filter((l) => QUALITY_LABEL_SPECS[l]).map((l) => ({ kind: l, tier: false, ...QUALITY_LABEL_SPECS[l] }));
  const tier = tierSpec(quality);
  if (tier) specs.push(tier);
  return specs.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** Résumé lisible (« Bio · MDD (Bio Village) »), null si rien à signaler. */
export function qualityText(quality: ProductQuality | null | undefined): string | null {
  const specs = qualityBadgeSpecs(quality);
  if (!specs.length) return null;
  return specs.map((s) => (s.kind === 'mdd' && quality?.brand ? `MDD (${quality.brand})` : s.label)).join(' · ');
}

export interface QualityBadgesProps {
  quality: ProductQuality | null | undefined;
  /** xs : lignes denses (liste de courses, ingrédients) ; sm (défaut) ; md : fiche produit. */
  size?: 'xs' | 'sm' | 'md';
  /** soft (défaut) ; solid : posé sur une photo. */
  variant?: 'soft' | 'solid';
  /** Nombre maximal de pastilles ; les suivantes sont résumées en « +2 ». */
  max?: number;
  /** Affiche la marque E.Leclerc au lieu de « MDD » (« Marque Repère », « Bio Village »…). */
  showBrand?: boolean;
  className?: string;
}

const XS = 'inline-flex h-5 max-w-full shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[11px] leading-none font-bold whitespace-nowrap';

function XsBadge({ spec, label, solid }: { spec: QualityBadgeSpec; label: string; solid: boolean }) {
  const style = solid ? toneSolid[spec.tone] : spec.tier ? cn('border bg-surface/60', toneBorder[spec.tone], toneText[spec.tone]) : toneSoft[spec.tone];
  return (
    <span className={cn(XS, style)} title={spec.description}>
      {spec.icon && (
        <span className="text-[10px] leading-none" aria-hidden="true">
          {spec.icon}
        </span>
      )}
      <span className="truncate">{label}</span>
    </span>
  );
}

/** Pastilles de qualité d'un produit (rien si aucune). */
export function QualityBadges({ quality, size = 'sm', variant = 'soft', max, showBrand, className }: QualityBadgesProps) {
  const specs = qualityBadgeSpecs(quality);
  if (!specs.length) return null;
  const shown = max != null && max > 0 && specs.length > max ? specs.slice(0, max - 1) : specs;
  const hidden = specs.slice(shown.length);
  const solid = variant === 'solid';
  const labelOf = (s: QualityBadgeSpec) => (s.kind === 'mdd' && showBrand && quality?.brand ? quality.brand : s.label);

  return (
    <span className={cn('inline-flex max-w-full flex-wrap items-center', size === 'xs' ? 'gap-1' : 'gap-1.5', className)}>
      {shown.map((s) =>
        size === 'xs' ? (
          <XsBadge key={s.kind} spec={s} label={labelOf(s)} solid={solid} />
        ) : (
          <Badge
            key={s.kind}
            tone={s.tone}
            size={size}
            variant={solid ? 'solid' : s.tier ? 'outline' : 'soft'}
            icon={s.icon ? <span aria-hidden="true">{s.icon}</span> : undefined}
            title={s.description}
            className={cn(s.tier && !solid && 'bg-surface/60')}
          >
            {labelOf(s)}
          </Badge>
        ),
      )}
      {hidden.length > 0 && (
        <span
          className={cn(size === 'xs' ? XS : 'inline-flex h-6 items-center rounded-full px-2 text-xs font-bold', solid ? toneSolid.neutral : toneSoft.neutral)}
          title={hidden.map((s) => s.label).join(', ')}
        >
          <span aria-hidden="true">+{hidden.length}</span>
          <span className="sr-only">et aussi : {hidden.map((s) => s.label).join(', ')}</span>
        </span>
      )}
    </span>
  );
}

/**
 * Échelle des gammes (Premier prix → MDD → Marque → Haut de gamme), la gamme du produit mise en avant :
 *   <QualityTierScale tier={product.quality.tier} />
 */
export function QualityTierScale({ tier, className }: { tier: QualityTier; className?: string }) {
  const index = QUALITY_TIERS.findIndex((t) => t.tier === tier);
  return (
    <div className={cn('w-full', className)}>
      <ol className="grid grid-cols-4 gap-1" aria-label="Gamme du produit, de la moins chère à la plus qualitative">
        {QUALITY_TIERS.map((t, i) => {
          const on = i === index;
          return (
            <li key={t.tier} className="min-w-0" aria-current={on ? 'true' : undefined}>
              <span
                className={cn(
                  'block h-2 rounded-full transition-colors',
                  i <= index ? (index === 0 ? 'bg-ink-faint/60' : index === 3 ? 'bg-aubergine' : 'bg-blueberry') : 'bg-surface-3',
                  on && 'ring-2 ring-offset-2 ring-offset-surface',
                  on && (index === 0 ? 'ring-ink-faint/50' : index === 3 ? 'ring-aubergine/40' : 'ring-blueberry/40'),
                )}
                aria-hidden="true"
              />
              <span className={cn('mt-2 block text-center text-[11px] leading-tight break-words sm:text-xs', on ? 'font-bold text-ink' : 'font-medium text-ink-soft')} title={t.description}>
                {t.short}
                {on && <span className="sr-only"> (gamme de ce produit)</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
