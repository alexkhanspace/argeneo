import type { HouseholdDto, UserDto } from '@shared/api-types';
import { Avatar, Badge, Card, CardDescription, CardHeader, CardTitle, ListItem } from '@/components/ui';
import { pluralize } from '@/lib/format';

export interface MembersCardProps {
  household: HouseholdDto;
  me: UserDto;
  className?: string;
}

/** Comptes de connexion qui partagent le foyer. */
export function MembersCard({ household, me, className }: MembersCardProps) {
  const members = household.members;
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle icon="🔐">Comptes du foyer</CardTitle>
        <CardDescription>
          {pluralize(members.length, 'compte')} {members.length > 1 ? 'partagent' : 'utilise'} les menus, la liste de courses et le budget.
        </CardDescription>
      </CardHeader>
      <ul className="-mx-3 flex flex-col">
        {members.map((m) => (
          <li key={m.id}>
            <ListItem
              divider
              leading={<Avatar name={m.displayName} size="md" />}
              title={
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{m.displayName}</span>
                  {m.id === me.id && (
                    <Badge tone="blueberry" size="sm">
                      Vous
                    </Badge>
                  )}
                </span>
              }
              subtitle={m.email}
              trailing={
                <Badge tone={m.role === 'owner' ? 'aubergine' : 'neutral'} size="sm">
                  {m.role === 'owner' ? 'Propriétaire' : 'Membre'}
                </Badge>
              }
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}
