import { useState } from 'react';
import { toast } from 'sonner';
import { ArrowLeftRight, Check, Link2, MoreHorizontal, RotateCcw } from 'lucide-react';
import type { IngredientDto, ProductSummary } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useLinkIngredient } from '@/api/queries/recipes';
import { ProductPicker } from '@/components/catalog/ProductPicker';
import { ProductThumb } from '@/components/catalog/ProductThumb';
import { QualityBadges } from '@/components/catalog/QualityBadges';
import { Badge, Button, DropdownMenu, FoodVisual, IconButton, Tooltip } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, NBSP, plural } from '@/lib/format';
import { foodEmojiFor } from '@/lib/visual';
import { quoted } from '../format';

/** Sépare la quantité en tête du libellé (« 500 g » + « de bœuf haché ») pour la mettre en valeur. */
const QTY_PREFIX =
  /^((?:\d+(?:[.,]\d+)?|[½¼¾⅓⅔])(?:[\s\u00A0]*[½¼¾⅓⅔])?(?:[\s\u00A0]+(?:g|kg|mg|ml|cl|dl|l|L|c\. à soupe|c\. à café|pincées?|gousses?|tranches?|bottes?|sachets?|boîtes?|pots?|verres?|bols?|brins?|feuilles?|filets?|noix|poignées?)(?=[\s\u00A0]|$))?)[\s\u00A0]*/;

function splitDisplay(display: string): { qty: string | null; rest: string } {
  const m = QTY_PREFIX.exec(display);
  if (!m || !m[1]) return { qty: null, rest: display };
  return { qty: m[1].replace(/\s/g, NBSP), rest: display.slice(m[0].length) };
}

export interface IngredientsSectionProps {
  ingredients: IngredientDto[];
  servings: number;
  updating?: boolean;
  className?: string;
}

/** Ingrédients mis à l'échelle, produit Leclerc associé et coût de la quantité utilisée. */
export function IngredientsSection({ ingredients, servings, updating, className }: IngredientsSectionProps) {
  const link = useLinkIngredient();
  const [picking, setPicking] = useState<IngredientDto | null>(null);

  const main = ingredients.filter((i) => !i.optional && !i.pantryStaple);
  const staples = ingredients.filter((i) => !i.optional && i.pantryStaple);
  const optional = ingredients.filter((i) => i.optional);
  const missing = ingredients.filter((i) => !i.product && !i.notPurchased).length;

  const setLink = (ing: IngredientDto, product: ProductSummary | null) => {
    link.mutate(
      { ingredientKey: ing.ingredientKey, productId: product?.id ?? null },
      {
        onSuccess: () =>
          toast.success(
            product
              ? `${quoted(product.label)} associé à ${quoted(ing.name)}, dans toutes vos recettes.`
              : `${quoted(ing.name)} revient au choix automatique : le moins cher au kilo, selon vos préférences de qualité.`,
          ),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <section aria-labelledby="ingredients-title" className={className}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <h2 id="ingredients-title" className="font-display text-[22px] leading-tight font-semibold tracking-[-0.015em] text-ink">
            Ingrédients
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-soft">
            Pour {servings}
            {NBSP}
            {plural(servings, 'portion')} · {ingredients.length}
            {NBSP}
            {plural(ingredients.length, 'ingrédient')}
            {missing > 0 && (
              <>
                {' · '}
                <span className="font-semibold text-tomato-ink">
                  {missing}
                  {NBSP}sans produit
                </span>
              </>
            )}
          </p>
          <p className="mt-0.5 text-[12px] text-ink-faint">
            Produit Leclerc le moins cher au kilo selon vos préférences de qualité, ou votre choix (
            <Check className="inline size-3 -translate-y-px text-basil-ink" strokeWidth={3} aria-label="coche verte" />).
          </p>
        </div>
      </div>
      {ingredients.length === 0 ? (
        <p className="rounded-2xl bg-surface-2 px-4 py-5 text-center text-sm text-ink-soft">Aucun ingrédient pour l’instant. Modifiez la recette pour en ajouter.</p>
      ) : (
        <div className={cn('space-y-5 transition-opacity', updating && 'opacity-60')}>
          <IngredientGroup items={main} onPick={setPicking} onReset={(i) => setLink(i, null)} pending={link.isPending ? link.variables?.ingredientKey : undefined} />
          {staples.length > 0 && (
            <IngredientGroup title="Dans le placard" hint="Produits de base : chiffrés, mais pas ajoutés aux courses par défaut." items={staples} onPick={setPicking} onReset={(i) => setLink(i, null)} pending={link.isPending ? link.variables?.ingredientKey : undefined} />
          )}
          {optional.length > 0 && (
            <IngredientGroup title="Facultatif" hint="Chiffrés à titre indicatif, hors du coût total." items={optional} onPick={setPicking} onReset={(i) => setLink(i, null)} pending={link.isPending ? link.variables?.ingredientKey : undefined} />
          )}
        </div>
      )}
      <ProductPicker
        open={!!picking}
        onClose={() => setPicking(null)}
        food
        title={picking ? `Produit pour ${quoted(picking.name)}` : 'Choisir un produit'}
        initialQuery={picking?.name}
        onPick={(p) => {
          if (picking) setLink(picking, p);
        }}
      />
    </section>
  );
}

interface IngredientGroupProps {
  title?: string;
  hint?: string;
  items: IngredientDto[];
  onPick: (i: IngredientDto) => void;
  onReset: (i: IngredientDto) => void;
  pending?: string;
}

function IngredientGroup({ title, hint, items, onPick, onReset, pending }: IngredientGroupProps) {
  if (!items.length) return null;
  return (
    <div>
      {title && (
        <div className="mb-1.5 px-1">
          <h3 className="text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">{title}</h3>
          {hint && <p className="text-[12px] text-ink-faint">{hint}</p>}
        </div>
      )}
      <ul className="overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-soft">
        {items.map((i) => (
          <IngredientRow key={i.id} ingredient={i} onPick={() => onPick(i)} onReset={() => onReset(i)} pending={pending === i.ingredientKey} />
        ))}
      </ul>
    </div>
  );
}

function IngredientRow({ ingredient: i, onPick, onReset, pending }: { ingredient: IngredientDto; onPick: () => void; onReset: () => void; pending: boolean }) {
  const { qty, rest } = splitDisplay(i.display);
  const product = i.product;
  return (
    <li className="flex items-start gap-3 border-b border-line/60 px-3 py-3 last:border-b-0 sm:px-4">
      <div className="pt-0.5">
        {product ? (
          <ProductThumb product={product} size="sm" />
        ) : (
          <FoodVisual seed={i.name} emoji={i.notPurchased ? '🚰' : foodEmojiFor(i.name, '🥄')} size="xs" decorations={false} className="size-10 rounded-xl text-xl" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-snug text-ink">
          {qty && <span className="tabular font-bold">{qty} </span>}
          <span className={cn(!qty && 'font-semibold')}>{qty ? rest : rest.charAt(0).toLocaleUpperCase('fr-FR') + rest.slice(1)}</span>
          {i.note && !i.display.includes(i.note) && <span className="text-ink-soft">, {i.note}</span>}
        </p>
        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-soft">
          {i.notPurchased ? (
            <Badge tone="blueberry" icon="🚰">
              Ne s’achète pas
            </Badge>
          ) : product ? (
            <>
              {i.productLinkConfirmed && (
                <Tooltip content="Produit choisi par le foyer, utilisé dans toutes les recettes">
                  <span className="inline-flex shrink-0 text-basil-ink">
                    <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
                    <span className="sr-only">Votre choix{NBSP}:</span>
                  </span>
                </Tooltip>
              )}
              <span className="min-w-0 truncate" title={i.productLinkConfirmed ? product.label : `${product.label} (choisi automatiquement : le moins cher au kilo, selon vos préférences de qualité)`}>
                {product.label}
              </span>
              {product.priceCents !== null && <span className="tabular shrink-0 text-ink-faint">{formatEuros(product.effectivePriceCents ?? product.priceCents)}</span>}
            </>
          ) : (
            <span className="font-medium text-tomato-ink">Aucun produit associé{NBSP}: coût inconnu</span>
          )}
        </div>
        {product && !i.notPurchased && <QualityBadges quality={product.quality} size="xs" max={3} className="mt-1" />}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className={cn('tabular font-display text-[15px] font-semibold', i.costCents === null ? 'text-ink-faint' : i.optional ? 'text-ink-soft' : 'text-ink')}>
          {i.notPurchased ? '0\u00A0€' : formatEuros(i.costCents)}
        </span>
        {!i.notPurchased &&
          (product ? (
            <DropdownMenu
              label={`Produit de ${quoted(i.name)}`}
              align="end"
              items={[
                { label: 'Changer de produit', icon: <ArrowLeftRight />, onSelect: onPick },
                ...(i.productLinkConfirmed ? [{ label: 'Revenir au choix automatique', icon: <RotateCcw />, onSelect: onReset }] : []),
              ]}
              trigger={<IconButton aria-label={`Produit de ${quoted(i.name)}`} icon={pending ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <MoreHorizontal />} size="sm" disabled={pending} />}
            />
          ) : (
            <Button size="sm" variant="soft" leftIcon={<Link2 />} loading={pending} onClick={onPick} className="-mr-1 h-8 px-3 text-[13px]" aria-label={`Associer un produit à ${quoted(i.name)}`}>
              Associer
            </Button>
          ))}
      </div>
    </li>
  );
}
