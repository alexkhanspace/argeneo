import { CalendarDays, Wand2 } from 'lucide-react';
import { Button, Card, LinkButton } from '@/components/ui';
import { formatWeekRange } from '@/lib/format';
import { ShortcutArt } from './Shortcuts';

/** Semaine en cours encore vide (foyer déjà rodé) : invitation à générer le menu. */
export function EmptyWeekCard({ weekStart, onGenerate, disabled }: { weekStart: string; onGenerate: () => void; disabled?: boolean }) {
  return (
    <Card padding="none" className="relative flex h-full flex-col justify-center overflow-hidden">
      <div className="pointer-events-none absolute -top-20 -right-20 size-64 rounded-full bg-saffron-soft blur-2xl dark:opacity-40" aria-hidden="true" />
      <div className="relative flex flex-col items-center gap-4 px-5 py-8 text-center sm:py-12">
        <ShortcutArt art={['🗓️', '🪄', '🥕']} size="lg" />
        <div>
          <p className="text-xs font-bold tracking-[0.1em] text-tomato-ink uppercase">Semaine du {formatWeekRange(weekStart)}</p>
          <h2 className="mt-1 font-display text-[26px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-3xl">Nouvelle semaine, nouveau menu</h2>
          <p className="mx-auto mt-2 max-w-md text-[15px] text-ink-soft">Rien n’est encore prévu. Kourses peut composer toute la semaine à partir de vos recettes, de vos goûts et de votre budget.</p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <Button tone="saffron" size="lg" leftIcon={<Wand2 />} onClick={onGenerate} disabled={disabled}>
            Générer la semaine
          </Button>
          <LinkButton to="/semaine" variant="outline" size="lg" leftIcon={<CalendarDays />}>
            Planifier à la main
          </LinkButton>
        </div>
      </div>
    </Card>
  );
}
