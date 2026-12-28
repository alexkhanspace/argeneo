import { AnimatePresence, motion } from 'motion/react';
import { Check, Lightbulb, Pencil, RefreshCw, Sparkles, X } from 'lucide-react';
import type { MemoryFactSuggestion, PersonDto } from '@shared/api-types';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Button, Card, EmptyState, IconButton, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { HouseholdBadge } from './Choosers';
import { CategoryBubble } from './FactItem';
import { CATEGORY_BY_VALUE } from './meta';

export interface SuggestionsPanelProps {
  /** null = chargement en cours (première demande). */
  suggestions: MemoryFactSuggestion[] | null;
  loading: boolean;
  persons: PersonDto[];
  /** Texte de la proposition en cours d'enregistrement / de refus. */
  pendingText: string | null;
  onAccept: (s: MemoryFactSuggestion) => void;
  onAdjust: (s: MemoryFactSuggestion) => void;
  onDismiss: (s: MemoryFactSuggestion) => void;
  onDismissAll: () => void;
  onRefresh: () => void;
  onClose: () => void;
}

function SuggestionCard({
  s,
  person,
  busy,
  onAccept,
  onAdjust,
  onDismiss,
}: {
  s: MemoryFactSuggestion;
  person: PersonDto | null;
  busy: boolean;
  onAccept: () => void;
  onAdjust: () => void;
  onDismiss: () => void;
}) {
  const meta = CATEGORY_BY_VALUE[s.category];
  return (
    <motion.li
      layout
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
      transition={{ duration: 0.2 }}
      className={cn('flex flex-col rounded-3xl border border-line/70 bg-surface p-4 shadow-card transition-opacity', busy && 'opacity-60')}
    >
      <div className="flex items-start gap-3">
        <CategoryBubble category={s.category} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-snug font-semibold break-words text-ink">{s.text}</p>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-soft">
            {person ? <PersonAvatar person={person} size="xs" /> : <HouseholdBadge size="xs" />}
            <span className="truncate">
              {person ? person.name : 'Tout le foyer'} · {meta.label}
            </span>
          </p>
        </div>
        <IconButton aria-label={`Refuser la proposition «\u00A0${s.text}\u00A0»`} icon={<X />} size="sm" onClick={onDismiss} disabled={busy} className="-mt-1 -mr-1" />
      </div>
      {s.reason && (
        <p className="mt-3 flex items-start gap-2 rounded-2xl bg-saffron-soft/70 px-3 py-2 text-[13px] leading-snug text-saffron-ink">
          <Lightbulb className="mt-px size-4 shrink-0" aria-hidden="true" />
          <span>{s.reason}</span>
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" tone="basil" leftIcon={<Check />} onClick={onAccept} loading={busy}>
          Retenir
        </Button>
        <Button size="sm" variant="ghost" leftIcon={<Pencil />} onClick={onAdjust} disabled={busy}>
          Ajuster
        </Button>
      </div>
    </motion.li>
  );
}

/** Propositions de faits (POST /memory/suggest) : retenir, ajuster avant d'enregistrer ou refuser. */
export function SuggestionsPanel({ suggestions, loading, persons, pendingText, onAccept, onAdjust, onDismiss, onDismissAll, onRefresh, onClose }: SuggestionsPanelProps) {
  const fromAi = suggestions?.some((s) => s.source === 'gemini') ?? false;
  const personOf = (id: string | null) => (id ? (persons.find((p) => p.id === id) ?? null) : null);

  return (
    <Card variant="tinted" tone="aubergine" padding="lg" className="mb-8 sm:mb-10" role="region" aria-labelledby="suggestions-title" aria-busy={loading || undefined}>
      <div className="mb-4 flex items-start gap-3">
        <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-surface text-2xl shadow-soft" aria-hidden="true">
          ✨
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="suggestions-title" className="font-display text-[22px] leading-tight font-semibold text-ink">
            Suggestions de Kourses
          </h2>
          <p className="mt-0.5 text-sm text-ink-soft">
            {loading
              ? 'Kourses relit vos repas, avis et absences…'
              : fromAi
                ? 'Proposées par l’assistant d’après votre historique\u00A0: rien n’est retenu sans votre accord.'
                : 'Repérées dans votre historique (repas, avis, absences)\u00A0: rien n’est retenu sans votre accord.'}
          </p>
        </div>
        <IconButton aria-label="Fermer les suggestions" icon={<X />} size="sm" onClick={onClose} className="-mt-1 -mr-2" />
      </div>

      {suggestions === null || (loading && !suggestions.length) ? (
        <ul className="grid gap-3 sm:grid-cols-2" aria-hidden="true">
          {[0, 1].map((i) => (
            <li key={i} className="rounded-3xl border border-line/70 bg-surface p-4">
              <div className="flex gap-3">
                <Skeleton className="size-10 rounded-2xl" />
                <div className="flex flex-1 flex-col gap-2 pt-1">
                  <Skeleton shape="text" className="h-4 w-4/5" />
                  <Skeleton shape="text" className="w-2/5" />
                </div>
              </div>
              <Skeleton className="mt-3 h-10 w-full" />
            </li>
          ))}
        </ul>
      ) : suggestions.length === 0 ? (
        <EmptyState
          size="sm"
          emoji="🔎"
          stickers={['💭']}
          tone="aubergine"
          title="Rien de nouveau pour l’instant"
          description="Notez vos repas cuisinés ou non, donnez vos avis et signalez les absences&nbsp;: Kourses repérera vos habitudes au fil des semaines."
          action={
            <Button variant="outline" size="sm" leftIcon={<RefreshCw />} onClick={onRefresh} loading={loading}>
              Chercher à nouveau
            </Button>
          }
        />
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2">
            <AnimatePresence initial={false} mode="popLayout">
              {suggestions.map((s) => (
                <SuggestionCard
                  key={s.text}
                  s={s}
                  person={personOf(s.personId)}
                  busy={pendingText === s.text}
                  onAccept={() => onAccept(s)}
                  onAdjust={() => onAdjust(s)}
                  onDismiss={() => onDismiss(s)}
                />
              ))}
            </AnimatePresence>
          </ul>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <Button variant="ghost" size="sm" leftIcon={<Sparkles />} onClick={onRefresh} loading={loading}>
              D’autres idées
            </Button>
            {suggestions.length > 1 && (
              <Button variant="ghost" size="sm" leftIcon={<X />} onClick={onDismissAll} disabled={!!pendingText}>
                Tout refuser
              </Button>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
