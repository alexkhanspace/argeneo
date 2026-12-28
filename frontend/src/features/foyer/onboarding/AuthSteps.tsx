import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Home, KeyRound, Mail, Sparkles, UserRound } from 'lucide-react';
import type { InvitationCheckResponse } from '@shared/api-types';
import type { MeResponse } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useRegister } from '@/api/queries/auth';
import { Button, Field, Input, ProgressBar } from '@/components/ui';
import { AuthSplitLayout } from '../AuthSplitLayout';
import { LIMITS } from '../constants';
import { PasswordInput } from '../PasswordInput';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Longueur d'une invitation à créer son foyer (le code d'un foyer en fait 8). */
const HOUSEHOLD_INVITE_CODE_LENGTH = 10;

type AccountErrors = Partial<Record<'displayName' | 'email' | 'password' | 'householdName' | 'inviteCode', string>>;

function validateAccount(v: { displayName: string; email: string; password: string }): AccountErrors {
  const e: AccountErrors = {};
  if (!v.displayName.trim()) e.displayName = 'Indiquez votre prénom.';
  else if (v.displayName.trim().length > 60) e.displayName = '60 caractères maximum.';
  if (!v.email.trim()) e.email = 'Indiquez votre adresse e-mail.';
  else if (!EMAIL_RE.test(v.email.trim())) e.email = 'Adresse e-mail invalide.';
  if (v.password.length < 8) e.password = 'Le mot de passe doit faire au moins 8 caractères.';
  return e;
}

function FormAlert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-danger/25 bg-danger-soft px-4 py-3 text-sm font-medium text-danger-ink animate-pop-in">
      <AlertCircle className="mt-px size-[18px] shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function StepTop({ step, total }: { step: number; total: number }) {
  return (
    <div className="mb-6">
      <div className="mb-2 flex items-center justify-between text-xs font-bold tracking-[0.12em] text-tomato-ink uppercase">
        <span>
          Étape {step} sur {total}
        </span>
      </div>
      <ProgressBar value={step / total} size="xs" aria-label={`Progression : étape ${step} sur ${total}`} />
    </div>
  );
}

function AccountFields({
  values,
  errors,
  onChange,
}: {
  values: { displayName: string; email: string; password: string };
  errors: AccountErrors;
  onChange: (patch: Partial<{ displayName: string; email: string; password: string }>) => void;
}) {
  return (
    <>
      <Field label="Votre prénom" error={errors.displayName}>
        <Input
          leftIcon={<UserRound />}
          autoComplete="given-name"
          autoCapitalize="words"
          placeholder="Camille"
          value={values.displayName}
          maxLength={60}
          onChange={(e) => onChange({ displayName: e.target.value })}
        />
      </Field>
      <Field label="Adresse e-mail" error={errors.email}>
        <Input
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          leftIcon={<Mail />}
          placeholder="vous@exemple.fr"
          value={values.email}
          onChange={(e) => onChange({ email: e.target.value })}
        />
      </Field>
      <Field label="Mot de passe" error={errors.password} hint="8 caractères minimum. Votre session reste ouverte sur ce téléphone.">
        <PasswordInput autoComplete="new-password" placeholder="••••••••" value={values.password} onChange={(e) => onChange({ password: e.target.value })} />
      </Field>
    </>
  );
}

// ---------------------------------------------------------------------------
// Création du foyer (premier compte)
// ---------------------------------------------------------------------------

/** Invitation à créer son foyer (lien /bienvenue?invitation=CODE), vérifiée par le serveur. */
export interface HouseholdInvitation extends Pick<InvitationCheckResponse, 'inviterName' | 'inviteeName'> {
  code: string;
}

export interface CreateAccountStepProps {
  step: number;
  total: number;
  onDone: (me: MeResponse) => void;
  /** Un foyer existe déjà (création concurrente) : basculer sur « rejoindre ». */
  onSwitchToJoin: () => void;
  /** Création du foyer sur invitation (sinon : tout premier compte du serveur). */
  invitation?: HouseholdInvitation | null;
}

/** Bandeau d'accueil d'un proche invité. */
function InvitationBanner({ invitation }: { invitation: HouseholdInvitation }) {
  return (
    <div className="mb-6 flex items-center gap-3 rounded-2xl border border-saffron/45 bg-saffron-soft px-4 py-3 animate-pop-in" role="status">
      <span className="inline-flex size-11 shrink-0 animate-float items-center justify-center rounded-full bg-surface text-2xl shadow-soft" aria-hidden="true">
        💌
      </span>
      <p className="min-w-0 text-[15px] leading-snug text-ink">
        <strong className="font-semibold">{invitation.inviterName ?? 'Un proche'}</strong> vous invite à créer votre foyer sur Kourses.
      </p>
    </div>
  );
}

export function CreateAccountStep({ step, total, onDone, onSwitchToJoin, invitation }: CreateAccountStepProps) {
  const register = useRegister();
  const [values, setValues] = useState({ displayName: invitation?.inviteeName ?? '', email: '', password: '', householdName: '' });
  const [errors, setErrors] = useState<AccountErrors>({});
  const [formError, setFormError] = useState<ReactNode>(null);

  const onChange = (patch: Partial<typeof values>) => {
    setValues((v) => ({ ...v, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k as keyof AccountErrors];
      return next;
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validateAccount(values);
    if (!values.householdName.trim()) errs.householdName = 'Donnez un nom à votre foyer.';
    setErrors(errs);
    setFormError(null);
    if (Object.keys(errs).length) return;
    try {
      const me = await register.mutateAsync({
        displayName: values.displayName.trim(),
        email: values.email.trim(),
        password: values.password,
        householdName: values.householdName.trim(),
        ...(invitation ? { householdInviteCode: invitation.code } : {}),
      });
      onDone(me);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setErrors({ email: err.message });
      else if (invitation && err instanceof ApiError && err.status === 403) {
        // Invitation devenue inutilisable entre-temps (utilisée, expirée, révoquée).
        setFormError(
          <>
            {err.message}{' '}
            <Link to="/connexion" className="font-bold underline underline-offset-2">
              Se connecter
            </Link>
          </>,
        );
      } else if (err instanceof ApiError && err.status === 403) {
        setFormError(
          <>
            Un foyer a déjà été créé sur ce serveur. Demandez un code d’invitation à son propriétaire.{' '}
            <button type="button" className="font-bold underline underline-offset-2" onClick={onSwitchToJoin}>
              Rejoindre avec un code
            </button>
          </>,
        );
      } else setFormError(errorMessage(err));
    }
  };

  return (
    <AuthSplitLayout
      top={
        <>
          <StepTop step={step} total={total} />
          {invitation && <InvitationBanner invitation={invitation} />}
        </>
      }
      panel={
        invitation
          ? {
              title: <>Votre foyer vous attend sur Kourses</>,
              description: 'Vos menus, vos recettes et votre liste de courses, rien qu’à vous. Seuls les prix du catalogue Leclerc sont partagés.',
            }
          : {
              title: <>Bienvenue dans votre future cuisine sereine</>,
              description: 'Quelques questions pour connaître la famille, et Kourses s’occupe des menus, des courses et du budget.',
            }
      }
    >
      <h1 className="font-display text-[30px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">
        {invitation ? 'Créez votre foyer' : 'Créons votre foyer'} <span aria-hidden="true">🏡</span>
      </h1>
      <p className="mt-2 text-[15px] text-ink-soft">
        {invitation
          ? 'Un foyer indépendant, dont vous serez le propriétaire : vous pourrez ensuite y inviter votre conjoint ou vos enfants.'
          : 'Vous serez le compte propriétaire : vous pourrez ensuite inviter vos proches.'}
      </p>
      <form onSubmit={(e) => void submit(e)} noValidate className="mt-7 flex flex-col gap-4">
        {formError && <FormAlert>{formError}</FormAlert>}
        <Field label="Nom du foyer" error={errors.householdName} hint="Il apparaîtra dans l’app et sur les invitations.">
          <Input
            leftIcon={<Home />}
            placeholder="Les Martin, La tribu…"
            value={values.householdName}
            maxLength={LIMITS.householdNameMax}
            onChange={(e) => onChange({ householdName: e.target.value })}
            autoComplete="off"
          />
        </Field>
        <AccountFields values={values} errors={errors} onChange={onChange} />
        <Button type="submit" size="lg" fullWidth loading={register.isPending} rightIcon={<ArrowRight />} className="mt-2">
          Créer mon foyer
        </Button>
      </form>
      {invitation && (
        <p className="mt-6 text-center text-sm text-ink-soft">
          Vous avez déjà un compte&nbsp;?{' '}
          <Link to="/connexion" className="font-semibold text-tomato-ink underline-offset-2 hover:underline">
            Se connecter
          </Link>
        </p>
      )}
    </AuthSplitLayout>
  );
}

// ---------------------------------------------------------------------------
// Rejoindre un foyer (code d'invitation)
// ---------------------------------------------------------------------------

export interface JoinStepProps {
  step: number;
  total: number;
  initialCode: string;
  onDone: (me: MeResponse) => void;
}

/** Normalise un code saisi ou collé (« abcd efgh » -> « ABCDEFGH »). */
function cleanCode(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
}

export function JoinStep({ step, total, initialCode, onDone }: JoinStepProps) {
  const register = useRegister();
  const [code, setCode] = useState(cleanCode(initialCode));
  const [values, setValues] = useState({ displayName: '', email: '', password: '' });
  const [errors, setErrors] = useState<AccountErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  const onChange = (patch: Partial<typeof values>) => {
    setValues((v) => ({ ...v, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k as keyof AccountErrors];
      return next;
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validateAccount(values);
    if (!code) errs.inviteCode = 'Saisissez le code reçu.';
    setErrors(errs);
    setFormError(null);
    if (Object.keys(errs).length) return;
    try {
      const me = await register.mutateAsync({ displayName: values.displayName.trim(), email: values.email.trim(), password: values.password, inviteCode: code });
      onDone(me);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setErrors({ inviteCode: 'Code d’invitation invalide ou expiré. Vérifiez-le auprès de la personne qui vous invite.' });
      else if (err instanceof ApiError && err.status === 409) setErrors({ email: err.message });
      else setFormError(errorMessage(err));
    }
  };

  return (
    <AuthSplitLayout
      top={total > 1 ? <StepTop step={step} total={total} /> : undefined}
      panel={{
        title: <>On vous attendait à table&nbsp;!</>,
        description: 'Avec le code reçu, vous partagez les menus, la liste de courses et le budget de votre foyer.',
      }}
    >
      <h1 className="font-display text-[30px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">
        Rejoindre un foyer <span aria-hidden="true">🔑</span>
      </h1>
      <p className="mt-2 text-[15px] text-ink-soft">Saisissez le code d’invitation qu’un proche vous a transmis, puis créez votre compte.</p>
      <form onSubmit={(e) => void submit(e)} noValidate className="mt-7 flex flex-col gap-4">
        {formError && <FormAlert>{formError}</FormAlert>}
        <Field
          label="Code d’invitation"
          error={errors.inviteCode}
          hint={
            errors.inviteCode ? undefined : code.length === HOUSEHOLD_INVITE_CODE_LENGTH ? (
              <>
                Ce code à 10 caractères est une invitation à créer <em>votre propre</em> foyer.{' '}
                <Link to={`/bienvenue?invitation=${encodeURIComponent(code)}`} className="font-semibold text-tomato-ink underline underline-offset-2">
                  Ouvrir l’invitation
                </Link>
              </>
            ) : (
              'Il figure dans la page Foyer du compte qui vous invite.'
            )
          }
        >
          <Input
            leftIcon={<KeyRound />}
            inputSize="lg"
            value={code}
            onChange={(e) => {
              setCode(cleanCode(e.target.value));
              setErrors((x) => ({ ...x, inviteCode: undefined }));
            }}
            placeholder="ABCD2345"
            autoCapitalize="characters"
            autoComplete="one-time-code"
            spellCheck={false}
            className="font-display text-xl tracking-[0.16em] uppercase placeholder:tracking-[0.16em]"
          />
        </Field>
        <AccountFields values={values} errors={errors} onChange={onChange} />
        <Button type="submit" size="lg" fullWidth loading={register.isPending} rightIcon={<Sparkles />} className="mt-2">
          Rejoindre le foyer
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-soft">
        Vous avez déjà un compte ?{' '}
        <Link to="/connexion" className="font-semibold text-tomato-ink underline-offset-2 hover:underline">
          Se connecter
        </Link>
      </p>
    </AuthSplitLayout>
  );
}
