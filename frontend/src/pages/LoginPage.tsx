import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, KeyRound, Lock, Mail } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { PersonDto } from '@shared/api-types';
import { api, ApiError, errorMessage } from '@/api/client';
import { qk } from '@/api/queryKeys';
import { useAuthStatus, useLogin, useMe } from '@/api/queries/auth';
import { PageLoader } from '@/components/layout/PageLoader';
import { Button, Divider, Field, Input } from '@/components/ui';
import { AuthSplitLayout } from '@/features/foyer/AuthSplitLayout';
import { PasswordInput } from '@/features/foyer/PasswordInput';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Page demandée avant la redirection vers /connexion (chemin interne uniquement). */
function safeTarget(from: unknown): string {
  if (typeof from !== 'string' || !from.startsWith('/') || from.startsWith('//')) return '/';
  if (from.startsWith('/connexion') || from.startsWith('/bienvenue')) return '/';
  return from;
}

function loginErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return 'E-mail ou mot de passe incorrect.';
    if (err.status === 429) return 'Trop de tentatives. Patientez une minute avant de réessayer.';
  }
  return errorMessage(err);
}

/** Page « Connexion » (/connexion). */
export default function LoginPage() {
  const me = useMe();
  const status = useAuthStatus();
  const login = useLogin();
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  /** Connexion réussie, redirection en cours de calcul (ne pas rediriger trop tôt). */
  const [routing, setRouting] = useState(false);
  const qc = useQueryClient();

  const target = safeTarget((location.state as { from?: unknown } | null)?.from);
  const code = params.get('code')?.trim().toUpperCase() ?? '';
  const joinHref = code ? `/bienvenue?code=${encodeURIComponent(code)}` : '/bienvenue';

  if (me.isLoading || (status.isLoading && !status.data)) return <PageLoader />;
  if (me.data && !routing) return <Navigate to={target} replace />;
  if (status.data && !status.data.hasUsers) return <Navigate to={joinHref} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: typeof fieldErrors = {};
    const mail = email.trim();
    if (!mail) errs.email = 'Indiquez votre adresse e-mail.';
    else if (!EMAIL_RE.test(mail)) errs.email = 'Adresse e-mail invalide.';
    if (!password) errs.password = 'Indiquez votre mot de passe.';
    setFieldErrors(errs);
    setFormError(null);
    if (Object.keys(errs).length) return;
    setRouting(true);
    try {
      await login.mutateAsync({ email: mail, password });
    } catch (err) {
      setRouting(false);
      setFormError(loginErrorMessage(err));
      return;
    }
    // Foyer pas encore configuré (création interrompue) : on reprend l'accueil.
    let configured = true;
    try {
      const persons = await qc.fetchQuery({ queryKey: qk.persons(), queryFn: () => api.get<PersonDto[]>('/persons') });
      configured = persons.length > 0;
    } catch {
      // Liste indisponible : on suit la redirection prévue.
    }
    navigate(configured ? target : '/bienvenue', { replace: true });
  };

  return (
    <AuthSplitLayout>
      <h1 className="font-display text-[30px] leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">
        Bon retour parmi nous <span aria-hidden="true">👋</span>
      </h1>
      <p className="mt-2 text-[15px] text-ink-soft">Connectez-vous pour retrouver les menus, la liste de courses et le budget du foyer.</p>

      <form onSubmit={(e) => void submit(e)} noValidate className="mt-7 flex flex-col gap-4">
        {formError && (
          <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-danger/25 bg-danger-soft px-4 py-3 text-sm font-medium text-danger-ink animate-pop-in">
            <AlertCircle className="mt-px size-[18px] shrink-0" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}
        <Field label="Adresse e-mail" error={fieldErrors.email}>
          <Input
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            leftIcon={<Mail />}
            placeholder="vous@exemple.fr"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setFieldErrors((f) => ({ ...f, email: undefined }));
            }}
            inputSize="lg"
          />
        </Field>
        <Field label="Mot de passe" error={fieldErrors.password}>
          <PasswordInput
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setFieldErrors((f) => ({ ...f, password: undefined }));
            }}
            inputSize="lg"
          />
        </Field>
        <Button type="submit" size="lg" fullWidth loading={login.isPending || routing} rightIcon={<ArrowRight />} className="mt-2">
          Se connecter
        </Button>
      </form>

      <Divider label="ou" className="my-7" />

      <Link
        to={joinHref}
        className="group flex items-center gap-4 rounded-3xl border border-line-strong bg-surface p-4 transition-[border-color,background-color,transform] duration-150 hover:border-saffron/60 hover:bg-saffron-soft/50 active:scale-[0.99]"
      >
        <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-saffron-soft text-saffron-ink" aria-hidden="true">
          <KeyRound className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-ink">Rejoindre un foyer avec un code</span>
          <span className="mt-0.5 block text-[13px] text-ink-soft">Un proche vous a invité ? Créez votre compte en deux minutes.</span>
        </span>
        <ArrowRight className="size-5 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      </Link>

      <p className="mt-8 flex items-center justify-center gap-1.5 text-center text-xs text-ink-soft">
        <Lock className="size-3.5" aria-hidden="true" />
        Application privée : vos données restent sur le serveur de la famille.
      </p>
    </AuthSplitLayout>
  );
}
