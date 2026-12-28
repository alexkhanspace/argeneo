import { MoreHorizontal, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import type { PersonDto } from '@shared/api-types';
import { useRefMaps } from '@/api/queries/reference';
import { PersonAvatar, personColors } from '@/components/persons/PersonAvatar';
import { Badge, Blob, Card, DropdownMenu, IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatKcal } from '@/lib/format';
import { ageLabel, isChild, portionLabel } from './personDraft';

export interface PersonCardProps {
  person: PersonDto;
  onEdit: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
  busy?: boolean;
}

function PrefLine({ icon, label, items }: { icon: string; label: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-[13px] text-ink-soft">
      <span aria-hidden="true">{icon}</span>
      <span className="sr-only">{label} : </span>
      <span className="line-clamp-2 min-w-0">{items.join(', ')}</span>
    </p>
  );
}

/** Carte « personne » de la page Foyer. */
export function PersonCard({ person, onEdit, onToggleActive, onDelete, busy }: PersonCardProps) {
  const refs = useRefMaps();
  const colors = personColors(person);
  const age = ageLabel(person.age);
  const child = isChild(person.age);
  const incomplete = person.birthYear === null || (!child && (person.weightKg === null || person.heightCm === null));

  return (
    <Card
      padding="none"
      interactive
      onClick={onEdit}
      className={cn('flex flex-col overflow-hidden', !person.isActive && 'bg-surface-2')}
    >
      <div className="relative h-20 shrink-0 overflow-hidden" style={{ background: colors.background, opacity: person.isActive ? 1 : 0.45 }} aria-hidden="true">
        <Blob className="absolute -top-10 -right-8 size-36 opacity-40" color="#ffffff" seed={person.id} />
        <Blob className="absolute -bottom-14 left-10 size-28 opacity-25" color="#ffffff" seed={person.name} />
        <span className="bg-grain absolute inset-0 opacity-30 mix-blend-multiply" />
        <span className="absolute inset-0 bg-black/0 dark:bg-black/25" />
      </div>
      {/* Les clics du menu (rendu en portail) remontent l'arbre React : on ne les laisse pas ouvrir l'éditeur. */}
      <div className="absolute top-2.5 right-2.5" onClick={(e) => e.stopPropagation()}>
        <DropdownMenu
          label={`Actions pour ${person.name}`}
          trigger={<IconButton aria-label={`Actions pour ${person.name}`} icon={<MoreHorizontal />} variant="surface" size="sm" />}
          items={[
            { label: 'Modifier le profil', icon: <Pencil />, onSelect: onEdit },
            person.isActive
              ? { label: 'Mettre en pause', icon: <Pause />, onSelect: onToggleActive, disabled: busy }
              : { label: 'Réactiver', icon: <Play />, onSelect: onToggleActive, disabled: busy },
            'separator',
            { label: 'Supprimer', icon: <Trash2 />, tone: 'danger', onSelect: onDelete, disabled: busy },
          ]}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col px-4 pb-4 sm:px-5">
        <div className="-mt-10 flex items-end justify-between gap-2">
          <PersonAvatar person={person} size="xl" dimmed={!person.isActive} className="ring-4 ring-surface shadow-card" />
          <div className="mb-1 flex flex-wrap justify-end gap-1">
            {child && (
              <Badge tone="saffron" icon="🧒">
                Enfant
              </Badge>
            )}
            {!person.isActive && (
              <Badge tone="neutral" icon={<Pause />}>
                En pause
              </Badge>
            )}
          </div>
        </div>
        <div className="mt-3 min-w-0">
          <h3 className="min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
              className="max-w-full truncate rounded-md text-left font-display text-[22px] leading-tight font-semibold tracking-[-0.01em] text-ink"
              aria-label={`Modifier le profil de ${person.name}`}
            >
              {person.name}
            </button>
          </h3>
          <p className="mt-0.5 text-[13px] text-ink-soft">
            {age ?? 'Âge non renseigné'}
            {person.sportNotes && <> · {person.sportNotes}</>}
          </p>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-surface-2 px-3 py-2">
            <dt className="text-[11px] font-bold tracking-[0.06em] text-ink-soft uppercase">Besoins</dt>
            <dd className="tabular font-display text-[17px] font-semibold text-ink">
              {formatKcal(person.kcalPerDay)}
              <span className="font-sans text-xs font-semibold text-ink-soft">/j</span>
            </dd>
          </div>
          <div className="rounded-2xl bg-surface-2 px-3 py-2">
            <dt className="text-[11px] font-bold tracking-[0.06em] text-ink-soft uppercase">Portion</dt>
            <dd className="tabular font-display text-[17px] font-semibold text-ink">{portionLabel(person.portionFactor)}</dd>
          </div>
        </dl>

        {(person.allergens.length > 0 || person.diets.length > 0) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {person.allergens.map((code) => {
              const a = refs.allergen(code);
              return (
                <Badge key={code} tone="danger" icon={a?.emoji}>
                  {a?.label ?? code}
                </Badge>
              );
            })}
            {person.diets.map((code) => {
              const d = refs.diet(code);
              return (
                <Badge key={code} tone="basil" icon={d?.emoji}>
                  {d?.label ?? code}
                </Badge>
              );
            })}
          </div>
        )}

        {(person.likes.length > 0 || person.dislikes.length > 0) && (
          <div className="mt-3 flex flex-col gap-1">
            <PrefLine icon="👍" label="Adore" items={person.likes} />
            <PrefLine icon="👎" label="N’aime pas" items={person.dislikes} />
          </div>
        )}

        {incomplete && person.isActive && (
          <p className="mt-auto pt-3 text-[12px] font-semibold text-saffron-ink">
            <span aria-hidden="true">✏️ </span>
            Profil à compléter pour des portions plus justes
          </p>
        )}
      </div>
    </Card>
  );
}
