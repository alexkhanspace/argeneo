import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Home, KeyRound, Mail, Sparkles, UserRound } from 'lucide-react';
import type { MeResponse } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useRegister } from '@/api/queries/auth';
import { Button, Field, Input, ProgressBar } from '@/components/ui';
import { AuthSplitLayout } from '../AuthSplitLayout';
import { LIMITS } from '../constants';
import { PasswordInput } from '../PasswordInput';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

export interface CreateAccountStepProps {
  step: number;
  total: number;
  onDone: (me: MeResponse) => void;
  /** Un foyer existe déjà (création concurrente) : basculer sur « rejoindre ». */
  onSwitchToJoin: () => void;
}

export function CreateAccountStep({ step, total, onDone, onSwitchToJoin }: CreateAccountStepProps) {
  const register = useRegister();
  const [values, setValues] = useState({ displayName: '', email: '', password: '', householdName: '' });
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
      });
      onDone(me);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) setErrors({ email: err.message });
      else if (err instanceof ApiError && err.status === 403) {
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
      top={<StepTop step={step} total={total} />}
      panel={{
        title: <>Bienvenue dans votre future cuisine sereine</>,
        description: 'Quelques questions pour connaître la famille, et Kourses s’occupe des menus, des courses et du budget.',
      }}
    >
      <h1 className="font-display text-[30px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">
        Créons votre foyer <span aria-hidden="true">🏡</span>
      </h1>
      <p className="mt-2 text-[15px] text-ink-soft">Vous serez le compte propriétaire : vous pourrez ensuite inviter vos proches.</p>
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
          Créer le foyer
        </Button>
      </form>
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
        <Field label="Code d’invitation" error={errors.inviteCode} hint={!errors.inviteCode ? 'Il figure dans la page Foyer du compte qui vous invite.' : undefined}>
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
