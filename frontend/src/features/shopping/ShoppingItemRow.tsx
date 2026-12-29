import { memo, type MouseEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Archive, Check, CloudOff, Mic, NotebookPen, Pencil, Repeat, Replace, Scale, Store, Tag, Trash2, TriangleAlert, Unlink } from 'lucide-react';
import type { ShoppingItemDto, ShoppingPromoAlternative } from '@shared/api-types';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { PromoBadge, promoBadgeText } from '@/components/catalog/PromoBadge';
import { QualityBadges, qualityBadgeSpecs } from '@/components/catalog/QualityBadges';
import { Button, Checkbox, DropdownMenu, NumberStepper, Price, type DropdownItem } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, NBSP } from '@/lib/format';
import { dealPurchase, displayLabel, hasDeal, itemRegularCents, leftoverLine, productHint, unitPriceText, usedForText } from './model';

export interface ShoppingItemActions {
  onToggle: (item: ShoppingItemDto, checked: boolean) => void;
  onPackages: (item: ShoppingItemDto, packages: number) => void;
  onEdit: (item: ShoppingItemDto, focus?: 'note') => void;
  onReplace: (item: ShoppingItemDto) => void;
  onRemoveProduct: (item: ShoppingItemDto) => void;
  onDelete: (item: ShoppingItemDto) => void;
  /** « Prendre » le produit équivalent en promotion (`promoAlternative`). */
  onAdoptPromo?: (item: ShoppingItemDto) => void;
}

export interface ShoppingItemRowProps extends Partial<ShoppingItemActions> {
  item: ShoppingItemDto;
  /** Mode magasin : texte agrandi, prix et paquets masqués. */
  storeMode?: boolean;
  /** Lecture seule (liste terminée). */
  readOnly?: boolean;
  /** Vient d'être coché : petite célébration avant de rejoindre le panier. */
  celebrate?: boolean;
  /** Modifications pas encore envoyées au serveur. */
  unsynced?: boolean;
  /** Variante compacte (panier). */
  compact?: boolean;
  /** Mise en avant de la ligne (« Voir les bons plans »). */
  highlight?: boolean;
}

const BURST = [0, 60, 120, 180, 240, 300];
const BURST_COLORS = ['var(--color-basil)', 'var(--color-saffron)', 'var(--color-tomato)', 'var(--color-basil)', 'var(--color-blueberry)', 'var(--color-saffron)'];

/** Case à cocher de la liste (DS, ronde, cible 48 px) + éclat animé quand on coche. */
function CheckToggle({
  checked,
  label,
  onChange,
  celebrate,
  large,
  disabled,
}: {
  checked: boolean;
  label: string;
  onChange: (v: boolean) => void;
  celebrate?: boolean;
  large?: boolean;
  disabled?: boolean;
}) {
  return (
    <span className={cn('relative inline-flex shrink-0 items-center justify-center', large ? 'size-12' : 'size-11')} onClick={(e) => e.stopPropagation()}>
      <Checkbox shape="round" size="lg" tone="basil" checked={checked} onChange={onChange} aria-label={label} disabled={disabled} className={cn(large && 'scale-[1.22]')} />
      <AnimatePresence>
        {celebrate && checked && (
          <motion.span key="burst" className="pointer-events-none absolute inset-0" initial={{ opacity: 1 }} exit={{ opacity: 0 }} aria-hidden="true">
            <motion.span
              className="absolute inset-0 m-auto size-8 rounded-full border-[3px] border-basil"
              initial={{ scale: 0.7, opacity: 0.8 }}
              animate={{ scale: 2, opacity: 0 }}
              transition={{ duration: 0.5, ease: 'easeOut' }}
            />
            {BURST.map((deg, i) => {
              const rad = (deg * Math.PI) / 180;
              return (
                <motion.span
                  key={deg}
                  className="absolute top-1/2 left-1/2 -mt-1 -ml-1 size-2 rounded-full"
                  style={{ background: BURST_COLORS[i] }}
                  initial={{ x: 0, y: 0, scale: 1, opacity: 1 }}
                  animate={{
                    x: Math.cos(rad) * 26,
                    y: Math.sin(rad) * 26,
                    scale: 0.4,
                    opacity: 0,
                  }}
                  transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                />
              );
            })}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

function stop(e: MouseEvent) {
  e.stopPropagation();
}

/** Libellé de la quantité sans le « N paquets · » de tête (le compteur de paquets l'affiche déjà). */
function needText(item: ShoppingItemDto): string | null {
  if (!item.quantityText) return null;
  const rest = item.quantityText.replace(/^\d+\s(?:paquets?|pièces?|lots?|boîtes?)\s·\s/, '');
  return rest === item.quantityText ? item.quantityText : rest;
}

function SourceBadge({ item }: { item: ShoppingItemDto }) {
  const base = 'inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-bold [&_svg]:size-3.5';
  if (item.source === 'recurring')
    return (
      <span className={cn(base, 'bg-aubergine-soft text-aubergine-ink')}>
        <Repeat aria-hidden="true" />
        Récurrent
      </span>
    );
  if (item.source === 'missing')
    return (
      <span className={cn(base, 'bg-tomato-soft text-tomato-ink')}>
        <TriangleAlert aria-hidden="true" />
        Manque
      </span>
    );
  if (item.source === 'voice')
    return (
      <span className={cn(base, 'bg-blueberry-soft text-blueberry-ink')}>
        <Mic aria-hidden="true" />
        Dicté
      </span>
    );
  return null;
}

/**
 * Bon plan d'une ligne : produit équivalent en promotion, moins cher en caisse pour le même besoin.
 * « En promo : Beurre Allgäu −34 % · économisez 0,85 € » + bouton « Prendre ».
 */
function DealBox({ item, alt, onAdopt, className }: { item: ShoppingItemDto; alt: ShoppingPromoAlternative; onAdopt?: (item: ShoppingItemDto) => void; className?: string }) {
  const purchase = dealPurchase(alt.reason).text;
  const badge = alt.product.promo?.active ? promoBadgeText(alt.product.promo) : null;
  const name = displayLabel(alt.product.label);
  const altQuality = qualityBadgeSpecs(alt.product.quality).length > 0;
  return (
    <div onClick={stop} className={cn('cursor-default rounded-2xl border border-tomato/20 bg-tomato-soft/55 px-3 py-2 text-[13px] leading-snug dark:bg-tomato-soft/25', className)} title={alt.reason}>
      <p className="text-ink">
        <Tag className="mr-1 inline size-3.5 -translate-y-px text-tomato-ink" aria-hidden="true" />
        <span className="font-semibold text-tomato-ink">En promo&nbsp;:</span> <span className="font-semibold break-words">{name}</span>
        {badge && (
          <span className="tabular ml-1.5 inline-flex -translate-y-px items-center rounded-full bg-tomato-strong px-1.5 text-[11px] leading-[18px] font-bold whitespace-nowrap text-white">
            {badge}
          </span>
        )}
        {altQuality && <QualityBadges quality={alt.product.quality} size="xs" max={3} className="ml-1.5 -translate-y-px align-middle" />}
      </p>
      <div className="mt-1 flex items-center justify-between gap-3">
        <p className="tabular min-w-0 text-ink-soft">
          <span className="font-semibold whitespace-nowrap text-basil-ink">économisez {formatEuros(alt.savingCents)}</span>
          {purchase && <span> · {purchase}</span>}
        </p>
        {onAdopt && (
          <Button
            size="sm"
            tone="tomato"
            className="shrink-0"
            onClick={() => onAdopt(item)}
            aria-label={`Prendre ${name} en promotion pour « ${displayLabel(item.label)} » et économiser ${formatEuros(alt.savingCents)}`}
          >
            Prendre
          </Button>
        )}
      </div>
      <span className="sr-only">{alt.reason}</span>
    </div>
  );
}

/**
 * Ligne d'article : grosse case à cocher, vignette, libellé, produit choisi, besoin, compteur de
 * paquets, prix, repas concernés, actions. Toucher la ligne coche / décoche (pratique en magasin).
 */
export const ShoppingItemRow = memo(function ShoppingItemRow({
  item,
  storeMode,
  readOnly,
  celebrate,
  unsynced,
  compact,
  onToggle,
  onPackages,
  onEdit,
  onReplace,
  onRemoveProduct,
  onDelete,
  onAdoptPromo,
  highlight,
}: ShoppingItemRowProps) {
  const hint = productHint(item);
  const usedFor = storeMode ? null : usedForText(item, 2);
  const need = needText(item);
  const thumb = item.product ?? {
    label: item.label,
    imageUrl: null,
    rayon: item.rayon,
  };
  const interactive = !readOnly && !!onToggle;
  const showPrice = !storeMode;
  const showStepper = !readOnly && !storeMode && !compact && !item.checked && !!onPackages;
  const toggle = () => {
    if (interactive) onToggle(item, !item.checked);
  };

  const menuItems: DropdownItem[] = [];
  if (onEdit)
    menuItems.push({
      label: 'Modifier',
      icon: <Pencil />,
      onSelect: () => onEdit(item),
    });
  if (onReplace)
    menuItems.push({
      label: item.product ? 'Remplacer le produit' : 'Choisir un produit',
      icon: <Replace />,
      onSelect: () => onReplace(item),
    });
  if (onEdit)
    menuItems.push({
      label: item.note ? 'Modifier la note' : 'Ajouter une note',
      icon: <NotebookPen />,
      onSelect: () => onEdit(item, 'note'),
    });
  if (onRemoveProduct && item.product)
    menuItems.push({
      label: 'Retirer le produit',
      icon: <Unlink />,
      onSelect: () => onRemoveProduct(item),
    });
  if (onDelete)
    menuItems.push('separator', {
      label: 'Supprimer',
      icon: <Trash2 />,
      tone: 'danger',
      onSelect: () => onDelete(item),
    });
  const menu = !readOnly && menuItems.length > 0 && (
    <span onClick={stop} className="inline-flex">
      <DropdownMenu label={`Actions pour « ${item.label} »`} items={menuItems} />
    </span>
  );

  const stepper = showStepper && (
    <span onClick={stop} className="inline-flex">
      <NumberStepper size="sm" value={item.packages} min={1} max={99} aria-label={`Nombre de paquets de « ${item.label} »`} onChange={(n) => onPackages?.(item, n)} />
    </span>
  );

  const label = displayLabel(item.label);
  const allUsedFor = usedForText(item, 99);
  const showInfo = !compact && (need || usedFor || item.source !== 'menu' || (storeMode && item.packages > 1));
  // Prix habituel barré quand une promotion fait baisser le prix payé.
  const regular = showPrice && !compact && !readOnly ? itemRegularCents(item) : null;
  const leftover = !storeMode && !compact ? leftoverLine(item) : null;
  const deal = !readOnly && !storeMode && !compact && hasDeal(item) ? item.promoAlternative : null;
  // Qualité du produit (bio, Label Rouge, MDD…) et raison du choix parmi les équivalents (lignes « menu »).
  const quality = !compact && qualityBadgeSpecs(item.product?.quality).length > 0;
  const reason = !compact && !storeMode && item.product ? item.choiceReason?.trim() || null : null;

  return (
    <div
      className={cn(
        'group/row relative px-2.5 transition-colors duration-300 sm:px-4',
        compact ? 'py-2' : storeMode ? 'py-3.5' : 'py-3',
        interactive && 'cursor-pointer active:bg-surface-2/80',
        item.checked && !compact && 'bg-basil-soft/60',
        highlight && !item.checked && 'bg-tomato-soft/25',
      )}
      onClick={toggle}
    >
      <div className="flex gap-2.5 sm:gap-3">
        {interactive ? (
          <CheckToggle checked={item.checked} label={label} onChange={(v) => onToggle(item, v)} celebrate={celebrate} large={storeMode} />
        ) : (
          <span className="inline-flex size-11 shrink-0 items-center justify-center">
            <span
              className={cn('inline-flex size-7 items-center justify-center rounded-full border-2', item.checked ? 'border-basil-strong bg-basil-strong text-white' : 'border-line-strong bg-surface')}
              aria-hidden="true"
            >
              {item.checked && <Check className="size-4" strokeWidth={3.2} />}
            </span>
            <span className="sr-only">{item.checked ? 'Acheté' : 'Non acheté'}</span>
          </span>
        )}

        <ProductThumb product={thumb} size={storeMode && !compact ? 'md' : 'sm'} className={cn('mt-0.5 transition-opacity', item.checked && 'opacity-60')} />

        <div className="min-w-0 flex-1 self-center">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2">
            <div className="min-w-0">
              <p
                className={cn(
                  'leading-snug font-semibold break-words text-ink transition-colors',
                  storeMode && !compact ? 'text-[19px]' : 'text-[15px]',
                  item.checked && 'text-ink-soft line-through decoration-basil-strong/70 decoration-2',
                )}
              >
                {label}
                {unsynced && (
                  <span className="ml-1.5 inline-flex translate-y-0.5 text-saffron-ink" title="En attente de synchronisation">
                    <CloudOff className="size-3.5" aria-hidden="true" />
                    <span className="sr-only">(en attente de synchronisation)</span>
                  </span>
                )}
              </p>
              {hint && !compact && (
                <p className={cn('mt-0.5 flex min-w-0 items-center gap-1 text-ink-soft', storeMode ? 'text-[15px]' : 'text-[13px]')}>
                  <Store className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className={storeMode ? 'line-clamp-2' : 'truncate'}>{hint}</span>
                </p>
              )}
              {quality && (
                <QualityBadges
                  quality={item.product?.quality}
                  size={storeMode ? 'sm' : 'xs'}
                  max={storeMode ? 4 : 3}
                  className={cn('mt-1', item.checked && 'opacity-70')}
                />
              )}
              {reason && (
                <p className="mt-1 flex min-w-0 items-start gap-1 text-[12px] leading-snug text-ink-soft" title="Pourquoi ce produit parmi les équivalents du catalogue">
                  <Scale className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  <span className="line-clamp-2 min-w-0 break-words">
                    <span className="sr-only">Pourquoi ce produit{NBSP}: </span>
                    {reason}
                  </span>
                </p>
              )}
            </div>

            <div className={cn('flex items-start gap-1', showStepper && 'sm:row-span-2')}>
              {showPrice && (
                <div className="flex flex-col items-end pt-0.5 text-right">
                  <Price cents={item.estimatedCents} size={compact ? 'sm' : 'md'} empty="Prix ?" tone={item.checked ? 'soft' : regular != null ? 'tomato' : 'ink'} />
                  {regular != null && (
                    <span className="tabular text-[12px] leading-tight text-ink-soft line-through decoration-1">
                      <span className="sr-only">au lieu de </span>
                      {formatEuros(regular)}
                    </span>
                  )}
                  {!compact && unitPriceText(item) && <span className="tabular text-[11px] font-semibold text-ink-soft">{unitPriceText(item)}</span>}
                  {!compact && item.product?.promo?.active && <PromoBadge promo={item.product.promo} size="sm" className="mt-1" />}
                  {showStepper && <span className="mt-2 hidden sm:inline-flex">{stepper}</span>}
                </div>
              )}
              {!compact && menu && <span className={cn('-mt-1', showStepper && 'hidden sm:inline-flex')}>{menu}</span>}
            </div>

            {showInfo && (
              <div className={cn('col-span-2 min-w-0', showStepper && 'sm:col-span-1')}>
                {(need || item.source !== 'menu' || (storeMode && item.packages > 1)) && (
                  <div className={cn('mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-ink-soft', storeMode ? 'text-[16px] font-medium' : 'text-[13px]')}>
                    <SourceBadge item={item} />
                    {(need || (storeMode && item.packages > 1)) && (
                      <span className="min-w-0">
                        {storeMode && item.packages > 1 && <span className="mr-1 font-bold text-ink">{item.packages}&nbsp;×</span>}
                        {need}
                      </span>
                    )}
                  </div>
                )}
                {usedFor && (
                  <p className={cn('mt-0.5 truncate text-ink-soft', storeMode ? 'text-[15px]' : 'text-[13px]')} title={allUsedFor ?? undefined}>
                    <span className="font-semibold">pour&nbsp;:</span> {usedFor}
                  </p>
                )}
              </div>
            )}
            {leftover && (
              <p
                className={cn('col-span-2 mt-0.5 flex min-w-0 items-center gap-1 text-[12px] text-ink-soft', showStepper && 'sm:col-span-1')}
                title="Après les repas de la semaine : rangé au placard à la fin des courses"
              >
                <Archive className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="tabular truncate">{leftover}</span>
              </p>
            )}
          </div>

          {showStepper && (
            <div className="mt-2 flex items-center justify-between gap-2 sm:hidden">
              {stepper}
              {menu}
            </div>
          )}

          {item.note && !compact && (
            <p className={cn('mt-1 flex items-start gap-1.5 rounded-xl bg-saffron-soft/70 px-2.5 py-1.5 text-saffron-ink', storeMode ? 'text-[15px]' : 'text-[13px]')}>
              <NotebookPen className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{item.note}</span>
            </p>
          )}
        </div>
      </div>

      {deal && <DealBox item={item} alt={deal} onAdopt={onAdoptPromo} className="mt-2 ml-[54px] sm:ml-14" />}
    </div>
  );
});
