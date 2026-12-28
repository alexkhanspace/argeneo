import type { ReactNode } from 'react';
import { CheckCircle2, CircleDashed, KeyRound, PlugZap, RefreshCw, Sparkles, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { AiStatus } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useMe } from '@/api/queries/auth';
import { useAiCheck, useAiStatus } from '@/api/queries/ai';
import { Badge, Button, Card, CardDescription, CardTitle, Skeleton, SkeletonText, type Tone } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatTimeFr, relativeDayFr } from '@/lib/format';

/**
 * Carte « Assistant IA » (agent gemini) : clé Gemini configurée ou non, modèles utilisés,
 * résultat du dernier test et bouton « Tester la connexion » (responsable du foyer).
 *   <AiStatusCard />   (réglages, foyer)
 */
export interface AiStatusCardProps {
  className?: string;
}

type Health = 'unconfigured' | 'untested' | 'ok' | 'failed';

function healthOf(status: AiStatus): Health {
  if (!status.configured) return 'unconfigured';
  if (!status.lastCheck) return 'untested';
  return status.lastCheck.ok ? 'ok' : 'failed';
}

const HEALTH_BADGE: Record<Health, { tone: Tone; label: string }> = {
  unconfigured: { tone: 'neutral', label: 'Non configuré' },
  untested: { tone: 'blueberry', label: 'Configuré' },
  ok: { tone: 'basil', label: 'Opérationnel' },
  failed: { tone: 'danger', label: 'En erreur' },
};

const DOT: Record<Tone, string> = {
  neutral: 'bg-ink-faint',
  tomato: 'bg-tomato',
  basil: 'bg-basil',
  saffron: 'bg-saffron',
  blueberry: 'bg-blueberry',
  aubergine: 'bg-aubergine',
  danger: 'bg-danger',
};

/** « aujourd’hui à 14 h 05 », « le jeudi 2 janv. à 9 h 30 ». */
function checkedAt(iso: string): string {
  const day = relativeDayFr(iso);
  const prefix = day === 'aujourd’hui' || day === 'hier' || day === 'demain' ? day : `le ${day}`;
  return `${prefix} à ${formatTimeFr(iso)}`;
}

export function AiStatusCard({ className }: AiStatusCardProps = {}) {
  const status = useAiStatus();
  const me = useMe();
  const check = useAiCheck();
  // La configuration de Gemini est commune au serveur : seul l'administrateur peut la tester.
  const isOwner = me.data?.user.isAdmin === true;

  const runCheck = () => {
    check.mutate(undefined, {
      onSuccess: (s) => {
        if (s.lastCheck?.ok) toast.success('Connexion à Gemini réussie.');
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const data = status.data;
  const health = data ? healthOf(data) : null;
  const badge = health ? HEALTH_BADGE[health] : null;

  return (
    <Card className={className} aria-busy={status.isLoading || undefined}>
      <div className="flex items-center justify-between gap-3">
        <CardTitle icon={<Sparkles className="text-aubergine-ink" />}>Assistant IA</CardTitle>
        {badge ? (
          <Badge tone={badge.tone} size="md" icon={<span className={cn('size-2 rounded-full', DOT[badge.tone])} />}>
            {badge.label}
          </Badge>
        ) : status.isLoading ? (
          <Skeleton className="h-7 w-28 rounded-full" />
        ) : null}
      </div>
      <CardDescription className="mb-4">Gemini compose les menus, comprend vos dictées et illustre vos recettes.</CardDescription>

      {status.isLoading ? (
        <div className="flex flex-col gap-4 pt-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </div>
          <SkeletonText lines={2} />
        </div>
      ) : status.isError || !data ? (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-2xl bg-danger-soft px-4 py-3.5 text-sm text-danger-ink">
          <p className="font-medium">Impossible de lire l’état de l’assistant IA. {errorMessage(status.error)}</p>
          <Button size="sm" variant="outline" leftIcon={<RefreshCw />} onClick={() => void status.refetch()} loading={status.isFetching}>
            Réessayer
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {!data.configured && <NotConfiguredNotice isOwner={isOwner} />}

          <dl className="grid gap-3 sm:grid-cols-2">
            <ModelTile label="Modèle de texte" value={data.model} hint="Menus, dictées, recettes" muted={!data.configured} />
            <ModelTile label="Modèle d’images" value={data.imageModel} hint="Photos de recettes" muted={!data.configured} />
          </dl>

          {data.configured && <LastCheck lastCheck={data.lastCheck} pending={check.isPending} />}

          <div className="flex flex-col gap-2 border-t border-line/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {isOwner ? (
              <>
                <p className="text-[13px] text-ink-soft">
                  {data.configured ? 'Un court appel de test vérifie la clé et les modèles.' : 'Le test sera possible une fois la clé ajoutée.'}
                </p>
                <Button variant="outline" leftIcon={<PlugZap />} onClick={runCheck} loading={check.isPending} disabled={!data.configured} className="shrink-0">
                  Tester la connexion
                </Button>
              </>
            ) : (
              <p className="text-[13px] text-ink-soft">Seul le responsable du foyer peut tester la connexion.</p>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function ModelTile({ label, value, hint, muted }: { label: string; value: string; hint: string; muted?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line/70 bg-surface-2 px-4 py-3">
      <dt className="text-xs font-semibold text-ink-soft">{label}</dt>
      <dd className={cn('mt-0.5 truncate font-mono text-[13px] font-semibold', muted ? 'text-ink-soft' : 'text-ink')} title={value}>
        {value || '—'}
      </dd>
      <dd className="mt-0.5 text-xs text-ink-soft">{hint}</dd>
    </div>
  );
}

function NotConfiguredNotice({ isOwner }: { isOwner: boolean }) {
  return (
    <div className="flex gap-3 rounded-2xl bg-saffron-soft px-4 py-3.5 text-sm text-ink">
      <KeyRound className="mt-0.5 size-5 shrink-0 text-saffron-ink" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">L’assistant n’est pas encore activé.</p>
        <p className="mt-1 text-ink-soft">
          Kourses fonctionne déjà sans IA&nbsp;: les menus sont composés à partir de vos recettes et tout se saisit au clavier. La dictée, l’import de recettes en texte libre et
          les photos générées demandent une clé Gemini.
        </p>
        {isOwner ? (
          <>
            <p className="mt-2 text-ink-soft">
              Pour l’activer, ajoutez la clé <Code>GEMINI_API_KEY</Code> sur le serveur (secret GitHub du dépôt, repris à chaque déploiement, ou fichier{' '}
              <Code>/etc/kourses/kourses.env</Code>), puis redémarrez le service&nbsp;:
            </p>
            <pre className="mt-2 rounded-xl bg-surface/80 px-3 py-2 font-mono text-[12.5px] font-semibold whitespace-pre-wrap text-ink [overflow-wrap:anywhere] dark:bg-surface-3">
              <code>sudo systemctl restart kourses-backend</code>
            </pre>
          </>
        ) : (
          <p className="mt-2 text-ink-soft">
            Demandez au responsable du foyer d’ajouter la clé <Code>GEMINI_API_KEY</Code> sur le serveur.
          </p>
        )}
      </div>
    </div>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded-md bg-surface/70 px-1.5 py-0.5 font-mono text-[12.5px] font-semibold [overflow-wrap:anywhere] text-ink dark:bg-surface-3">{children}</code>;
}

function LastCheck({ lastCheck, pending }: { lastCheck: AiStatus['lastCheck']; pending: boolean }) {
  if (pending) {
    return (
      <p role="status" className="flex items-center gap-2.5 rounded-2xl bg-blueberry-soft px-4 py-3 text-sm text-blueberry-ink">
        <RefreshCw className="size-4 shrink-0 animate-spin" aria-hidden="true" />
        <span>Test en cours… cela peut prendre jusqu’à une minute.</span>
      </p>
    );
  }
  if (!lastCheck) {
    return (
      <p className="flex items-center gap-2.5 rounded-2xl border border-dashed border-line-strong px-4 py-3 text-sm text-ink-soft">
        <CircleDashed className="size-4 shrink-0" aria-hidden="true" />
        <span>Connexion pas encore testée depuis le dernier démarrage du serveur.</span>
      </p>
    );
  }
  const ok = lastCheck.ok;
  return (
    <div role="status" className={cn('flex gap-3 rounded-2xl px-4 py-3 text-sm', ok ? 'bg-basil-soft' : 'bg-danger-soft')}>
      {ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-basil-ink" aria-hidden="true" /> : <XCircle className="mt-0.5 size-5 shrink-0 text-danger-ink" aria-hidden="true" />}
      <div className="min-w-0">
        <p className={cn('font-semibold', ok ? 'text-basil-ink' : 'text-danger-ink')}>{ok ? 'Connexion réussie' : 'Échec du dernier test'}</p>
        {lastCheck.message && <p className="mt-0.5 break-words text-ink">{lastCheck.message}</p>}
        <p className="mt-1 text-xs text-ink-soft">Testé {checkedAt(lastCheck.at)}</p>
      </div>
    </div>
  );
}
