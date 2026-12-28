import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { ArrowRight } from 'lucide-react';
import type { HouseholdDto, PersonDto } from '@shared/api-types';
import { PersonAvatarStack } from '@/components/persons/PersonAvatar';
import { Badge, Blob, Button } from '@/components/ui';
import { formatEuros, formatMinutes, pluralize } from '@/lib/format';
import { hashString } from '@/lib/visual';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { MEAL_SLOT_OPTIONS } from '../constants';

const CONFETTI = ['🥕', '🍅', '🧀', '🥖', '🍝', '🥦', '🍋', '🍓', '🥐', '🎉', '✨', '🥑'];

function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => {
        const h = hashString(`confetti-${i}`);
        return {
          e: CONFETTI[i % CONFETTI.length],
          left: (h % 1000) / 10,
          delay: ((h >>> 10) % 1400) / 1000,
          duration: 2.6 + ((h >>> 4) % 1600) / 1000,
          rotate: ((h >>> 6) % 720) - 360,
          size: 22 + ((h >>> 12) % 22),
          drift: ((h >>> 14) % 120) - 60,
        };
      }),
    [],
  );
  if (typeof document === 'undefined') return null;
  // Portail : l'étape est animée (transform), ce qui casserait un `position: fixed` imbriqué.
  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden" aria-hidden="true">
      {pieces.map((p, i) => (
        <motion.span
          key={i}
          className="absolute top-0 leading-none"
          style={{ left: `${p.left}%`, fontSize: p.size }}
          initial={{ y: '-12vh', x: 0, rotate: 0, opacity: 0 }}
          animate={{ y: '112vh', x: p.drift, rotate: p.rotate, opacity: [0, 1, 1, 0.9] }}
          transition={{ duration: p.duration, delay: p.delay, ease: [0.25, 0.6, 0.45, 1] }}
        >
          {p.e}
        </motion.span>
      ))}
    </div>,
    document.body,
  );
}

export interface DoneStepProps {
  household: HouseholdDto | undefined;
  persons: PersonDto[];
  /** true = le compte vient de rejoindre un foyer déjà configuré. */
  joined: boolean;
  userName: string;
  onFinish: () => void;
}

/** Écran final festif. */
export function DoneStep({ household, persons, joined, userName, onFinish }: DoneStepProps) {
  const reduced = usePrefersReducedMotion();
  const active = persons.filter((p) => p.isActive);
  const slots = household?.mealSlots ?? [];
  const weekday = household?.settings.weekdayMaxMinutes;

  return (
    <div className="relative flex flex-col items-center pt-4 text-center sm:pt-10">
      {!reduced && <Confetti />}
      <div className="relative mb-8 flex size-48 items-center justify-center sm:size-56">
        <Blob className="absolute inset-0 size-full" color="var(--color-saffron-soft)" seed="done-a" />
        <Blob className="absolute -inset-4 size-[calc(100%+2rem)] rotate-45 opacity-60" color="var(--color-tomato-soft)" seed="done-b" />
        <motion.span
          className="relative text-[96px] leading-none drop-shadow-[0_14px_20px_rgb(74_46_24/0.22)] sm:text-[112px]"
          initial={{ scale: 0.4, rotate: -20, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 14, delay: 0.1 }}
          aria-hidden="true"
        >
          🎉
        </motion.span>
      </div>
      <p className="mb-2 text-xs font-bold tracking-[0.12em] text-tomato-ink uppercase">{joined ? 'Bienvenue à bord' : 'Tout est prêt'}</p>
      <h1 className="max-w-xl font-display text-[34px] leading-[1.08] font-semibold tracking-[-0.025em] text-balance text-ink sm:text-[46px]">
        {joined ? (
          <>
            Bienvenue dans le foyer «&nbsp;{household?.name ?? '…'}&nbsp;», {userName}&nbsp;!
          </>
        ) : (
          <>À table, {household?.name ?? 'la famille'}&nbsp;!</>
        )}
      </h1>
      <p className="mt-4 max-w-md text-[15px] leading-relaxed text-ink-soft sm:text-base">
        {joined
          ? 'Vous partagez désormais les menus, la liste de courses et le budget du foyer.'
          : 'Kourses connaît maintenant votre tribu. Prochaine étape : générer les menus de la semaine et la liste de courses qui va avec.'}
      </p>

      <div className="mt-8 flex max-w-xl flex-wrap items-center justify-center gap-2">
        {active.length > 0 && (
          <span className="inline-flex h-10 items-center gap-2 rounded-full border border-line/70 bg-surface pr-3.5 pl-1.5 text-sm font-semibold text-ink shadow-soft">
            <PersonAvatarStack persons={active} max={5} size="sm" />
            {pluralize(active.length, 'personne')}
          </span>
        )}
        {slots.length > 0 && (
          <Badge size="md" tone="basil" icon="🍽️">
            {slots.map((s) => MEAL_SLOT_OPTIONS.find((o) => o.value === s)?.label ?? s).join(' · ')}
          </Badge>
        )}
        {weekday && (
          <Badge size="md" tone="saffron" icon="⏱️">
            {formatMinutes(weekday)} max en semaine
          </Badge>
        )}
        {household?.weeklyBudgetCents !== null && household?.weeklyBudgetCents !== undefined && (
          <Badge size="md" tone="aubergine" icon="💶">
            {formatEuros(household.weeklyBudgetCents, { auto: true })} / semaine
          </Badge>
        )}
      </div>

      <Button size="lg" className="mt-10 px-8" rightIcon={<ArrowRight />} onClick={onFinish} data-autofocus>
        Découvrir Kourses
      </Button>
    </div>
  );
}
