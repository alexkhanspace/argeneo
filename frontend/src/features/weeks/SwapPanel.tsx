import { useState } from 'react';
import { Check, RefreshCw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { MealDto, SwapMode, SwapProposal } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useAdoptProposal, useSwapMeal } from '@/api/queries/weeks';
import { RecipeImage } from '@/components/recipes/RecipeImage';
import { Badge, Button, Chip, FoodVisual, MinutesBadge, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatEuros, NBSP } from '@/lib/format';
import { courseEmoji } from '@/lib/visual';
import { SWAP_MODES } from './meta';

export interface SwapPanelProps {
  meal: MealDto;
  /** Appelé après l'adoption d'une proposition. */
  onAdopted?: (title: string) => void;
}

function proposalKey(p: SwapProposal, i: number): string {
  return p.recipe?.id ?? `draft-${i}-${p.draft?.title ?? ''}`;
}

/** Propositions automatiques (« Autre idée », « Moins cher », « Plus rapide »…) : 2 à 3 cartes à choisir. */
export function SwapPanel({ meal, onAdopted }: SwapPanelProps) {
  const [mode, setMode] = useState<SwapMode | null>(null);
  const swap = useSwapMeal();
  const adopt = useAdoptProposal();
  const [adopting, setAdopting] = useState<string | null>(null);

  const ask = (m: SwapMode) => {
    setMode(m);
    swap.mutate({ id: meal.id, request: { mode: m } });
  };

  const choose = (p: SwapProposal, key: string) => {
    setAdopting(key);
    adopt.mutate(
      { mealId: meal.id, proposal: p },
      {
        onSuccess: ({ meal: updated, created }) => {
          const title = updated.recipe?.title ?? p.recipe?.title ?? p.draft?.title ?? 'Nouveau plat';
          toast.success(created ? `« ${title} » est ajouté à vos recettes et au menu.` : `« ${title} » est au menu.`);
          swap.reset();
          setMode(null);
          onAdopted?.(title);
        },
        onError: (err) => toast.error(errorMessage(err)),
        onSettled: () => setAdopting(null),
      },
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 pb-0.5" role="group" aria-label="Type de proposition">
        {SWAP_MODES.map((m) => (
          <Chip key={m.mode} size="sm" icon={m.emoji} selected={mode === m.mode} tone={m.tone} onClick={() => ask(m.mode)} disabled={swap.isPending && mode === m.mode}>
            {m.label}
          </Chip>
        ))}
      </div>

      {swap.isPending && (
        <div className="grid gap-2.5" aria-busy="true" aria-label="Recherche de propositions">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 rounded-2xl border border-line/70 p-2.5">
              <Skeleton className="size-16 rounded-xl" />
              <div className="flex-1 space-y-2">
                <Skeleton shape="text" className="h-4 w-3/4" />
                <Skeleton shape="text" className="w-1/2" />
              </div>
            </div>
          ))}
        </div>
      )}

      {swap.isError && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-danger-soft p-3 text-sm text-danger-ink" role="alert">
          <span>{errorMessage(swap.error)}</span>
          {mode && (
            <Button size="sm" variant="ghost" leftIcon={<RefreshCw />} onClick={() => ask(mode)}>
              Réessayer
            </Button>
          )}
        </div>
      )}

      {swap.isSuccess && swap.data.length === 0 && (
        <p className="rounded-2xl bg-surface-2 p-3 text-sm text-ink-soft">Aucune autre recette compatible pour ce repas. Ajoutez des recettes ou essayez un autre type de proposition.</p>
      )}

      {swap.isSuccess && swap.data.length > 0 && (
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2.5" aria-live="polite">
          {swap.data.map((p, i) => {
            const key = proposalKey(p, i);
            const r = p.recipe;
            const d = p.draft;
            const title = r?.title ?? d?.title ?? 'Proposition';
            const minutes = r ? (r.totalMinutes ?? null) : d ? (d.prepMinutes ?? 0) + (d.cookMinutes ?? 0) || null : null;
            return (
              <li key={key} className={cn('flex min-w-0 items-center gap-3 rounded-2xl border bg-surface p-2.5 shadow-soft', d ? 'border-aubergine/30' : 'border-line/70')}>
                {r ? (
                  <RecipeImage recipe={r} className="size-16 shrink-0 rounded-xl" />
                ) : (
                  <div className="size-16 shrink-0 overflow-hidden rounded-xl">
                    <FoodVisual seed={title} emoji={d?.emoji ?? courseEmoji(d?.course)} size="fill" decorations={false} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <h4 className="truncate font-display text-[15px] font-semibold text-ink">{title}</h4>
                    {d && (
                      <Badge tone="aubergine" icon={<Sparkles />} className="h-5 px-1.5 text-[10px]">
                        Nouvelle
                      </Badge>
                    )}
                  </div>
                  <p className="line-clamp-2 text-[12px] leading-snug text-ink-soft">{p.reason}</p>
                  <div className="mt-0.5 flex items-center gap-2 text-xs">
                    <MinutesBadge minutes={minutes} variant="plain" className="h-auto text-xs" />
                    {p.estimatedCostCents !== null && (
                      <span className="tabular font-semibold text-ink">
                        <span className="sr-only">Coût estimé{NBSP}: </span>
                        {formatEuros(p.estimatedCostCents)}
                      </span>
                    )}
                  </div>
                </div>
                <Button size="sm" variant="soft" tone="basil" leftIcon={<Check />} onClick={() => choose(p, key)} loading={adopting === key} disabled={!!adopting && adopting !== key} aria-label={`Choisir « ${title} »`}>
                  Choisir
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
