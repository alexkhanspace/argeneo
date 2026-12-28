import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useQueryClient } from '@tanstack/react-query';
import type { PersonDto } from '@shared/api-types';
import { api, errorMessage } from '@/api/client';
import { useAuthStatus, useMe } from '@/api/queries/auth';
import { useHousehold, usePersons } from '@/api/queries/household';
import { useInvitationCheck } from '@/api/queries/invites';
import { qk } from '@/api/queryKeys';
import { PageLoader } from '@/components/layout/PageLoader';
import { Button, EmptyState, Skeleton } from '@/components/ui';
import { SETTINGS_DEFAULTS } from '@/features/foyer/constants';
import { centsToInput } from '@/features/foyer/money';
import { draftFromPerson, emptyDraft, type PersonDraft } from '@/features/foyer/personDraft';
import { CreateAccountStep, JoinStep, type HouseholdInvitation } from '@/features/foyer/onboarding/AuthSteps';
import { InvalidInvitationScreen, InvitationWhileSignedInScreen } from '@/features/foyer/onboarding/InvitationScreens';
import { BudgetStep, type BudgetChoice } from '@/features/foyer/onboarding/BudgetStep';
import { DoneStep } from '@/features/foyer/onboarding/DoneStep';
import { HealthStep } from '@/features/foyer/onboarding/HealthStep';
import { MealsStep, type MealsChoice } from '@/features/foyer/onboarding/MealsStep';
import { PeopleStep } from '@/features/foyer/onboarding/PeopleStep';
import { WizardShell } from '@/features/foyer/onboarding/WizardShell';

type StepId = 'account' | 'join' | 'people' | 'health' | 'meals' | 'budget' | 'done';
type Mode = 'create' | 'join';

interface Flow {
  mode: Mode;
  step: StepId;
  /** Le compte a rejoint un foyer déjà configuré (écran final « Bienvenue »). */
  joined?: boolean;
}

const SETUP_STEPS: StepId[] = ['people', 'health', 'meals', 'budget'];
const STORAGE_KEY = 'kourses:onboarding';

function stepsFor(flow: Flow): StepId[] {
  if (flow.joined) return ['join'];
  return [flow.mode === 'create' ? 'account' : 'join', ...SETUP_STEPS];
}

/** Étape en cours mémorisée pour l'onglet (reprise après un rechargement). */
function readStored(userId: string): Flow | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { userId?: string; mode?: Mode; step?: StepId };
    if (v.userId !== userId || !v.step || !SETUP_STEPS.includes(v.step) || (v.mode !== 'create' && v.mode !== 'join')) return null;
    return { mode: v.mode, step: v.step };
  } catch {
    return null;
  }
}

function writeStored(userId: string, flow: Flow | null) {
  try {
    if (flow && SETUP_STEPS.includes(flow.step)) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, mode: flow.mode, step: flow.step }));
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Stockage indisponible (navigation privée) : pas de reprise, sans gravité.
  }
}

const VARIANTS = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 48 }),
  center: { opacity: 1, x: 0 },
  exit: (dir: number) => ({ opacity: 0, x: dir * -48 }),
};

function StepSkeleton() {
  return (
    <div role="status" aria-label="Chargement…" className="flex flex-col gap-4">
      <Skeleton shape="text" className="h-3 w-28" />
      <Skeleton className="h-10 w-3/4 rounded-xl" />
      <Skeleton shape="text" className="w-2/3" />
      <Skeleton className="mt-4 h-40 w-full rounded-3xl" />
      <Skeleton className="h-40 w-full rounded-3xl" />
    </div>
  );
}

/**
 * Page « Bienvenue » (/bienvenue) : création du foyer (premier compte, ou proche invité par
 * l'administrateur avec ?invitation=CODE) en six étapes, ou inscription dans un foyer existant
 * avec son code (?code=…). Un compte déjà configuré est renvoyé vers l'accueil.
 */
export default function OnboardingPage() {
  const status = useAuthStatus();
  const me = useMe();
  const loggedIn = !!me.data;
  const persons = usePersons({ enabled: loggedIn });
  const household = useHousehold({ enabled: loggedIn });
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const invitationCode = (params.get('invitation') ?? '').trim();
  // Vérifiée seulement hors session (une session ouverte affiche un écran dédié).
  const invitationCheck = useInvitationCheck(!me.isLoading && !me.data ? invitationCode : null);
  /** Invitation acceptée pour ce parcours (conservée après le retrait du paramètre d'URL). */
  const [invitation, setInvitation] = useState<HouseholdInvitation | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [dir, setDir] = useState<1 | -1>(1);
  const [redirectHome, setRedirectHome] = useState(false);
  const [drafts, setDrafts] = useState<PersonDraft[] | null>(null);
  const [meals, setMeals] = useState<MealsChoice | null>(null);
  const [budget, setBudget] = useState<BudgetChoice | null>(null);
  const userId = me.data?.user.id;

  // Décision initiale (une seule fois) : reprise, accueil, inscription, invitation ou création.
  useEffect(() => {
    if (flow || redirectHome || me.isLoading) return;
    if (me.data) {
      if (invitationCode) return; // écran « session déjà ouverte »
      if (!persons.isSuccess) return;
      const stored = readStored(me.data.user.id);
      if (stored) setFlow(stored);
      else if (persons.data.length > 0) setRedirectHome(true);
      else setFlow({ mode: me.data.user.role === 'owner' ? 'create' : 'join', step: 'people' });
      return;
    }
    if (!status.data) return;
    if (!status.data.hasUsers) {
      setFlow({ mode: 'create', step: 'account' });
      return;
    }
    if (invitationCode) {
      const check = invitationCheck.data;
      if (!check?.valid) return; // vérification en cours, ou écran d'invitation inutilisable
      setInvitation({ code: invitationCode, inviterName: check.inviterName, inviteeName: check.inviteeName });
      setFlow({ mode: 'create', step: 'account' });
      return;
    }
    setFlow({ mode: 'join', step: 'join' });
  }, [flow, redirectHome, me.isLoading, me.data, persons.isSuccess, persons.data, status.data, invitationCode, invitationCheck.data]);

  // Brouillons des personnes : depuis le serveur (reprise) ou deux cartes vides.
  useEffect(() => {
    if (drafts || !me.data || !persons.isSuccess) return;
    setDrafts(persons.data.length ? persons.data.map(draftFromPerson) : [emptyDraft(0, me.data.user.displayName), emptyDraft(1)]);
  }, [drafts, me.data, persons.isSuccess, persons.data]);

  // Choix de repas et de budget : depuis le foyer.
  useEffect(() => {
    const h = household.data;
    if (!h) return;
    if (!meals) {
      setMeals({
        slots: h.mealSlots.length ? h.mealSlots : ['lunch', 'dinner'],
        weekdayMaxMinutes: h.settings.weekdayMaxMinutes ?? SETTINGS_DEFAULTS.weekdayMaxMinutes,
        weekendMaxMinutes: h.settings.weekendMaxMinutes ?? SETTINGS_DEFAULTS.weekendMaxMinutes,
      });
    }
    if (!budget) {
      setBudget({
        level: h.settings.budgetLevel ?? SETTINGS_DEFAULTS.budgetLevel,
        amount: centsToInput(h.weeklyBudgetCents),
        custom: h.weeklyBudgetCents !== null,
      });
    }
  }, [household.data, meals, budget]);

  // Mémorise l'étape (reprise après rechargement de l'onglet).
  useEffect(() => {
    if (userId && flow) writeStored(userId, flow);
  }, [userId, flow]);

  const goTo = useCallback((step: StepId, direction: 1 | -1 = 1) => {
    setDir(direction);
    setFlow((f) => (f ? { ...f, step } : f));
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const finish = () => {
    if (userId) writeStored(userId, null);
    navigate('/', { replace: true });
  };

  if (redirectHome) return <Navigate to="/" replace />;

  if (!flow) {
    if (me.data && invitationCode) return <InvitationWhileSignedInScreen me={me.data} />;
    if (!me.data && invitationCode && status.data?.hasUsers) {
      if (invitationCheck.data && !invitationCheck.data.valid) return <InvalidInvitationScreen check={invitationCheck.data} />;
      if (invitationCheck.isError) {
        return (
          <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
            <EmptyState
              emoji="🔌"
              title="Vérification de l’invitation impossible"
              description={errorMessage(invitationCheck.error)}
              action={<Button onClick={() => void invitationCheck.refetch()}>Réessayer</Button>}
            />
          </div>
        );
      }
    }
    if (!me.data && status.isError) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
          <EmptyState
            emoji="🔌"
            title="Serveur injoignable"
            description={errorMessage(status.error)}
            action={<Button onClick={() => void status.refetch()}>Réessayer</Button>}
          />
        </div>
      );
    }
    if (me.data && persons.isError) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
          <EmptyState emoji="😕" title="Chargement impossible" description={errorMessage(persons.error)} action={<Button onClick={() => void persons.refetch()}>Réessayer</Button>} />
        </div>
      );
    }
    return <PageLoader label={invitationCode && !me.data ? 'Vérification de l’invitation…' : 'Préparation de l’accueil…'} />;
  }

  const steps = stepsFor(flow);
  const total = steps.length;
  const position = flow.step === 'done' ? total : steps.indexOf(flow.step) + 1;

  if (flow.step === 'account') {
    return (
      <CreateAccountStep
        step={position}
        total={total}
        invitation={invitation}
        onDone={() => {
          // Invitation consommée : on retire le code de l'adresse (rechargement, historique).
          if (params.has('invitation')) {
            setParams(
              (p) => {
                const next = new URLSearchParams(p);
                next.delete('invitation');
                return next;
              },
              { replace: true },
            );
          }
          goTo('people');
        }}
        onSwitchToJoin={() => {
          void qc.invalidateQueries({ queryKey: qk.authStatus() });
          setFlow({ mode: 'join', step: 'join' });
        }}
      />
    );
  }

  if (flow.step === 'join') {
    return (
      <JoinStep
        step={position}
        total={total}
        initialCode={params.get('code') ?? ''}
        onDone={async () => {
          let list: PersonDto[] = [];
          try {
            list = await qc.fetchQuery({ queryKey: qk.persons(), queryFn: () => api.get<PersonDto[]>('/persons') });
          } catch {
            // Liste indisponible : on propose la configuration, les personnes existantes y seront reprises.
          }
          setDir(1);
          setFlow(list.length ? { mode: 'join', step: 'done', joined: true } : { mode: 'join', step: 'people' });
        }}
      />
    );
  }

  const ready = !!(me.data && persons.data && drafts && household.data && meals && budget);
  let content: ReactNode = <StepSkeleton />;
  if (ready && drafts && meals && budget && persons.data) {
    switch (flow.step) {
      case 'people':
        content = <PeopleStep step={position} total={total} drafts={drafts} onDraftsChange={setDrafts} saved={persons.data} onNext={() => goTo('health')} />;
        break;
      case 'health':
        content = <HealthStep step={position} total={total} drafts={drafts} onDraftsChange={setDrafts} saved={persons.data} onBack={() => goTo('people', -1)} onNext={() => goTo('meals')} />;
        break;
      case 'meals':
        content = <MealsStep step={position} total={total} value={meals} onChange={setMeals} onBack={() => goTo('health', -1)} onNext={() => goTo('budget')} />;
        break;
      case 'budget':
        content = <BudgetStep step={position} total={total} value={budget} onChange={setBudget} onBack={() => goTo('meals', -1)} onNext={() => goTo('done')} />;
        break;
      case 'done':
        content = <DoneStep household={household.data} persons={persons.data} joined={!!flow.joined} userName={me.data?.user.displayName ?? ''} onFinish={finish} />;
        break;
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <WizardShell current={position} total={total}>
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={ready ? flow.step : 'loading'}
            custom={dir}
            variants={VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            {content}
          </motion.div>
        </AnimatePresence>
      </WizardShell>
    </MotionConfig>
  );
}
