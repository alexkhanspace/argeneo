import { useState } from 'react';
import { toast } from 'sonner';
import type { MealDto, Uuid } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useMealFeedback } from '@/api/queries/weeks';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Button, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP } from '@/lib/format';
import { ratingMeta, RATINGS, type PersonLite } from './meta';

export interface FeedbackPanelProps {
  meal: MealDto;
  /** Personnes proposées (présents d'abord). */
  persons: PersonLite[];
}

/** Avis 👎 😐 👍 😍 sur un repas, pour le foyer ou par personne, avec commentaire facultatif. */
export function FeedbackPanel({ meal, persons }: FeedbackPanelProps) {
  const [personId, setPersonId] = useState<Uuid | null>(null);
  const current = meal.feedback.find((f) => f.personId === personId) ?? null;
  const [comment, setComment] = useState(current?.comment ?? '');
  const [commentFor, setCommentFor] = useState<Uuid | null | undefined>(personId);
  const feedback = useMealFeedback();

  // Changement de personne : le commentaire affiché suit son avis.
  if (commentFor !== personId) {
    setCommentFor(personId);
    setComment(current?.comment ?? '');
  }

  const send = (rating: 1 | 2 | 3 | 4, withComment = comment) => {
    feedback.mutate(
      { id: meal.id, input: { rating, comment: withComment.trim() || null, personId } },
      {
        onSuccess: () => {
          if (rating === 1) toast.success('Avis noté : Kourses le proposera moins souvent.');
          else if (rating === 4) toast.success('Adoré ! Ce plat reviendra plus souvent.');
          else toast.success('Merci pour votre avis.');
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const who = personId ? (persons.find((p) => p.id === personId)?.name ?? 'Cette personne') : 'Le foyer';
  const others = meal.feedback.filter((f) => f.personId !== personId);

  return (
    <div className="flex flex-col gap-3">
      {persons.length > 0 && (
        <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 pb-0.5" role="radiogroup" aria-label="Avis de">
          <PersonChoice selected={personId === null} onClick={() => setPersonId(null)} label="Tout le foyer" emoji="🏠" />
          {persons.map((p) => (
            <PersonChoice key={p.id} selected={personId === p.id} onClick={() => setPersonId(p.id)} label={p.name} person={p} />
          ))}
        </div>
      )}
      <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={`Avis de ${who}`}>
        {RATINGS.map((r) => {
          const active = current?.rating === r.value;
          return (
            <button
              key={r.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => send(r.value)}
              className={cn(
                'flex h-[72px] flex-col items-center justify-center gap-1 rounded-2xl border-2 transition-[transform,border-color,background-color] duration-150 active:scale-90',
                active ? 'border-tomato bg-tomato-soft' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2',
              )}
            >
              <span className={cn('text-[28px] leading-none transition-transform', active && 'scale-110')} aria-hidden="true">
                {r.emoji}
              </span>
              <span className={cn('text-[11px] font-bold', active ? 'text-tomato-ink' : 'text-ink-soft')}>{r.label}</span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
        <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={1} maxLength={500} placeholder="Un commentaire ? « trop salé », « les enfants ont adoré »…" aria-label="Commentaire" className="flex-1" />
        <Button variant="outline" size="md" disabled={!current || (current.comment ?? '') === comment.trim()} loading={feedback.isPending} onClick={() => current && send(current.rating, comment)}>
          Enregistrer
        </Button>
      </div>
      {!current && comment.trim() && <p className="text-xs text-ink-soft">Choisissez un avis pour enregistrer le commentaire.</p>}
      {others.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {others.map((f) => {
            const p = f.personId ? persons.find((x) => x.id === f.personId) : null;
            const look = ratingMeta(f.rating);
            return (
              <li key={f.id} className="flex items-start gap-2 text-[13px] text-ink-soft">
                {p ? <PersonAvatar person={p} size="xs" /> : <span className="inline-flex size-6 items-center justify-center text-sm">🏠</span>}
                <span>
                  <span className="font-semibold text-ink">{p?.name ?? 'Le foyer'}</span>
                  {NBSP}
                  <span aria-hidden="true">{look.emoji}</span> {look.label}
                  {f.comment && <span className="italic"> — « {f.comment} »</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PersonChoice({ selected, onClick, label, emoji, person }: { selected: boolean; onClick: () => void; label: string; emoji?: string; person?: PersonLite }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        'inline-flex h-11 shrink-0 items-center gap-2 rounded-full border pr-3.5 pl-1.5 text-sm font-semibold transition-colors',
        selected ? 'border-transparent bg-ink text-canvas' : 'border-line-strong bg-surface text-ink hover:bg-surface-2',
      )}
    >
      {person ? <PersonAvatar person={person} size="sm" /> : <span className="inline-flex size-8 items-center justify-center rounded-full bg-surface-3 text-base">{emoji}</span>}
      {label}
    </button>
  );
}
