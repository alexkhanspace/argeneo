import { BookOpen, Store, Users } from 'lucide-react';
import { EmptyState, LinkButton, PageHeader } from '@/components/ui';

/** Écran temporaire des modules en cours de mise en ligne (première version de Kourses). */
export function ComingSoon({ title, emoji, description }: { title: string; emoji: string; description: string }) {
  return (
    <>
      <PageHeader title={title} emoji={emoji} />
      <EmptyState
        emoji={emoji}
        stickers={['✨', '🧺']}
        title="Arrive très bientôt"
        description={description}
        action={
          <LinkButton to="/recettes" leftIcon={<BookOpen />}>
            Ajouter nos recettes
          </LinkButton>
        }
        secondaryAction={
          <LinkButton to="/foyer" variant="soft" leftIcon={<Users />}>
            Compléter le foyer
          </LinkButton>
        }
        size="lg"
      />
      <p className="mt-6 text-center text-sm text-ink-soft">
        <Store className="mr-1 inline size-4 align-[-2px]" aria-hidden="true" />
        En attendant, le catalogue Leclerc et les recettes sont déjà disponibles.
      </p>
    </>
  );
}
