import type { PersonDto } from '@shared/api-types';

/** Avatar d'une personne (emoji ou initiale sur sa couleur) — STUB, propriétaire : agent foyer. */
export interface PersonAvatarProps {
  person: Pick<PersonDto, 'name' | 'avatar' | 'color'>;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  dimmed?: boolean;
  className?: string;
}
export function PersonAvatar(_props: PersonAvatarProps) {
  return null;
}

/** Pile d'avatars (« présents à ce repas »). */
export function PersonAvatarStack(_props: { persons: Pick<PersonDto, 'id' | 'name' | 'avatar' | 'color'>[]; max?: number; size?: 'xs' | 'sm' | 'md' }) {
  return null;
}
