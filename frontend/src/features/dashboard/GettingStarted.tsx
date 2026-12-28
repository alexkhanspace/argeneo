import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, BookOpen, Check, ListPlus, Lock, Mic, Users, Wand2 } from 'lucide-react';
import { Button, Card, LinkButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural } from '@/lib/format';
import type { OnboardingProgress } from './moment';
import { ShortcutArt } from './Shortcuts';

export interface GettingStartedProps {
  name: string;
  progress: OnboardingProgress;
  recipeCount: number;
  plannedCount: number;
  listItemCount: number;
  starterPending: boolean;
  generatingList: boolean;
  onStarterPack: () => void;
  onDictate: () => void;
  onGenerateWeek: () => void;
  onGenerateList: () => void;
  /** La semaine est chargée (le dialogue de génération en a besoin). */
  weekReady: boolean;
  /** Personnes actives du foyer (sans elles, chaque repas devient « libre »). */
  activePersonCount: number;
}

type StepState = 'done' | 'current' | 'locked';

interface StepProps {
  index: number;
  state: StepState;
  title: string;
  text: string;
  doneText: string;
  art: [string, string, string];
  tone: 'tomato' | 'saffron' | 'basil';
  children?: ReactNode;
}

const TONE = {
  tomato: { bg: 'bg-tomato-soft', ring: 'ring-tomato/35', num: 'bg-tomato-strong text-white' },
  saffron: { bg: 'bg-saffron-soft', ring: 'ring-saffron/45', num: 'bg-saffron-strong text-[#2b2118]' },
  basil: { bg: 'bg-basil-soft', ring: 'ring-basil/35', num: 'bg-basil-strong text-white' },
} as const;

function Step({ index, state, title, text, doneText, art, tone, children }: StepProps) {
  const look = TONE[tone];
  return (
    <motion.li
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, delay: index * 0.06 }}
      aria-current={state === 'current' ? 'step' : undefined}
      className={cn(
        'relative flex flex-col gap-4 rounded-3xl p-4 sm:p-5',
        state === 'current' ? cn(look.bg, 'ring-2', look.ring) : 'bg-surface-2/70',
        state === 'locked' && 'opacity-70',
      )}
    >
      <div className="flex items-center gap-4">
        <ShortcutArt art={art} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className={cn('flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold', state === 'done' ? 'bg-basil-strong text-white' : state === 'current' ? look.num : 'bg-surface-3 text-ink-soft')}
              aria-hidden="true"
            >
              {state === 'done' ? <Check className="size-4" strokeWidth={3} /> : state === 'locked' ? <Lock className="size-3.5" /> : index}
            </span>
            <span className="text-xs font-bold tracking-[0.08em] text-ink-soft uppercase">
              Étape {index}
              <span className="sr-only">{state === 'done' ? ' (faite)' : state === 'current' ? ' (en cours)' : ' (à venir)'}</span>
            </span>
          </div>
          <h3 className="mt-1.5 font-display text-xl leading-tight font-semibold tracking-[-0.01em] text-ink">{title}</h3>
        </div>
      </div>
      <p className="text-sm text-ink-soft">{state === 'done' ? doneText : text}</p>
      {state !== 'done' && children && <div className="mt-auto flex flex-col gap-2">{children}</div>}
    </motion.li>
  );
}

/** Parcours guidé d'un nouveau foyer : recettes → semaine → courses. */
export function GettingStarted(props: GettingStartedProps) {
  const { progress } = props;
  const state = (step: 1 | 2 | 3): StepState => (progress.current > step ? 'done' : progress.current === step ? 'current' : 'locked');
  const doneCount = [progress.hasRecipes, progress.weekPlanned, progress.listReady].filter(Boolean).length;
  return (
    <Card padding="none" className="relative overflow-hidden">
      <div className="pointer-events-none absolute -top-24 -right-16 size-72 rounded-full bg-saffron-soft/80 blur-2xl dark:opacity-40" aria-hidden="true" />
      <div className="pointer-events-none absolute -bottom-28 -left-20 size-72 rounded-full bg-tomato-soft/80 blur-2xl dark:opacity-40" aria-hidden="true" />
      <div className="relative p-4 sm:p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-bold tracking-[0.1em] text-tomato-ink uppercase">Bien démarrer</p>
            <h2 className="mt-1 font-display text-[26px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-3xl">
              {props.name ? `${props.name}, trois étapes et c’est parti` : 'Trois étapes et c’est parti'}
            </h2>
            <p className="mt-1.5 max-w-xl text-[15px] text-ink-soft">Fini le « on mange quoi ce soir ? » : vos recettes, un menu pour la semaine, puis une liste de courses chiffrée avec les prix Leclerc.</p>
          </div>
          <p className="tabular shrink-0 text-sm font-semibold text-ink-soft" aria-live="polite">
            {doneCount}
            {NBSP}/{NBSP}3 étapes
          </p>
        </div>

        <ol className="mt-5 grid gap-3 lg:grid-cols-3 lg:gap-4">
          <Step
            index={1}
            state={state(1)}
            tone="tomato"
            art={['📖', '🍝', '🥗']}
            title="Ajoutez vos recettes"
            text="Partez des grands classiques, ou dictez vos plats de famille : Kourses les chiffre avec les prix du magasin."
            doneText={`${props.recipeCount}${NBSP}${plural(props.recipeCount, 'recette')} dans votre carnet.`}
          >
            <Button leftIcon={<BookOpen />} onClick={props.onStarterPack} loading={props.starterPending} fullWidth>
              Ajouter 16 classiques
            </Button>
            <Button variant="outline" leftIcon={<Mic />} onClick={props.onDictate} fullWidth>
              Dicter une recette
            </Button>
          </Step>
          <Step
            index={2}
            state={state(2)}
            tone="saffron"
            art={['🗓️', '🪄', '✨']}
            title="Générez la semaine"
            text="Un menu équilibré en quelques secondes, selon vos goûts, les allergies et votre budget. Vous gardez la main sur chaque plat."
            doneText={`${props.plannedCount}${NBSP}${plural(props.plannedCount, 'repas prévu', 'repas prévus')} cette semaine.`}
          >
            {props.activePersonCount === 0 && state(2) === 'current' ? (
              <>
                <p className="rounded-2xl bg-surface/80 px-3 py-2 text-[13px] text-ink-soft">
                  Indiquez d’abord qui mange à la maison : sans personne au foyer, chaque repas serait « libre ».
                </p>
                <LinkButton to="/foyer" tone="saffron" leftIcon={<Users />} fullWidth>
                  Ajouter les membres du foyer
                </LinkButton>
              </>
            ) : (
              <Button tone="saffron" leftIcon={<Wand2 />} onClick={props.onGenerateWeek} disabled={state(2) === 'locked' || !props.weekReady} fullWidth>
                Générer la semaine
              </Button>
            )}
          </Step>
          <Step
            index={3}
            state={state(3)}
            tone="basil"
            art={['🧺', '🥕', '🧀']}
            title="Faites les courses"
            text="La liste se calcule toute seule, rangée par rayon, avec le coût réel. Ce qui est déjà au placard en est retiré."
            doneText={`Liste prête : ${props.listItemCount}${NBSP}${plural(props.listItemCount, 'article')}.`}
          >
            {state(3) === 'current' ? (
              <Button tone="basil" leftIcon={<ListPlus />} onClick={props.onGenerateList} loading={props.generatingList} fullWidth>
                Générer la liste
              </Button>
            ) : (
              <LinkButton to="/courses" variant="outline" rightIcon={<ArrowRight />} fullWidth className={state(3) === 'locked' ? 'pointer-events-none opacity-50' : undefined} aria-disabled={state(3) === 'locked'} tabIndex={state(3) === 'locked' ? -1 : undefined}>
                Voir la liste
              </LinkButton>
            )}
          </Step>
        </ol>
      </div>
    </Card>
  );
}
