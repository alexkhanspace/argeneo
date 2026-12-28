import { AnimatePresence } from 'motion/react';
import { Plus } from 'lucide-react';
import type { MemoryFactDto, PersonDto } from '@shared/api-types';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Badge, Button, Card } from '@/components/ui';
import { NBSP, plural } from '@/lib/format';
import { HouseholdBadge } from './Choosers';
import { FactItem } from './FactItem';

export interface FactGroupProps {
  /** Personne du groupe ; null = « Tout le foyer ». */
  person: PersonDto | null;
  facts: MemoryFactDto[];
  onAdd: (person: PersonDto | null) => void;
  onToggle: (fact: MemoryFactDto, active: boolean) => void;
  onEdit: (fact: MemoryFactDto) => void;
  onDelete: (fact: MemoryFactDto) => void;
}

/** Carte des faits d'une personne (ou du foyer entier) avec en-tête illustré. */
export function FactGroup({ person, facts, onAdd, onToggle, onEdit, onDelete }: FactGroupProps) {
  const name = person ? person.name : 'Tout le foyer';
  const paused = facts.filter((f) => !f.active).length;
  const headingId = `facts-${person?.id ?? 'foyer'}`;
  return (
    <Card padding="none" className="overflow-hidden" aria-labelledby={headingId} role="region">
      <div className="flex items-center gap-3 border-b border-line/70 bg-surface-2/60 px-4 py-3 sm:px-5">
        {person ? <PersonAvatar person={person} size="md" dimmed={!person.isActive} /> : <HouseholdBadge size="md" />}
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="truncate font-display text-lg leading-tight font-semibold text-ink">
            {name}
          </h3>
          <p className="text-xs text-ink-soft">
            {facts.length
              ? `${facts.length}${NBSP}${plural(facts.length, 'fait')}${paused ? ` dont ${paused} en pause` : ''}`
              : person
                ? `Rien de particulier sur ${person.name} pour l’instant.`
                : 'Habitudes et contraintes communes à tout le foyer.'}
          </p>
        </div>
        {person && !person.isActive && <Badge tone="neutral">Désactivé</Badge>}
        <Button variant="ghost" size="sm" leftIcon={<Plus />} onClick={() => onAdd(person)} aria-label={`Ajouter un fait sur ${person ? person.name : 'tout le foyer'}`}>
          <span className="hidden sm:inline">Ajouter</span>
        </Button>
      </div>
      {facts.length > 0 && (
        <ul className="px-4 sm:px-5">
          <AnimatePresence initial={false}>
            {facts.map((f, i) => (
              <FactItem key={f.id} fact={f} divider={i > 0} onToggle={onToggle} onEdit={onEdit} onDelete={onDelete} />
            ))}
          </AnimatePresence>
        </ul>
      )}
    </Card>
  );
}
