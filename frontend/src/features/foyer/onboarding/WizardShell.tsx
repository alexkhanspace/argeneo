import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Blob, Button, Logo, ProgressBar, ThemeToggle } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface WizardShellProps {
  /** Position courante (1-based) et nombre d'étapes affichées dans la barre. */
  current: number;
  total: number;
  children: ReactNode;
}

/** Cadre des étapes de configuration : logo, progression, contenu centré. */
export function WizardShell({ current, total, children }: WizardShellProps) {
  const ratio = total > 0 ? Math.min(1, current / total) : 1;
  return (
    <div className="relative isolate min-h-dvh overflow-x-clip bg-canvas">
      <Blob className="pointer-events-none absolute -top-40 -right-40 -z-10 size-[34rem] opacity-60" color="var(--color-tomato-soft)" seed="wizard-a" />
      <Blob className="pointer-events-none absolute top-1/2 -left-48 -z-10 size-[30rem] opacity-50" color="var(--color-saffron-soft)" seed="wizard-b" />
      <header className="sticky top-0 z-30 border-b border-line/60 bg-canvas/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center gap-4 px-4 py-3 sm:px-6">
          <Logo size="sm" className="shrink-0 max-[379px]:[&>span:last-child]:hidden" />
          <div className="min-w-0 flex-1">
            <ProgressBar value={ratio} tone="tomato" size="xs" aria-label={`Progression : étape ${Math.min(current, total)} sur ${total}`} />
          </div>
          <span className="tabular shrink-0 text-xs font-bold text-ink-soft" aria-hidden="true">
            {Math.min(current, total)}/{total}
          </span>
          <ThemeToggle className="-mr-2" />
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl px-4 pt-6 pb-40 sm:px-6 sm:pt-10">{children}</main>
    </div>
  );
}

export interface StepHeaderProps {
  step: number;
  total: number;
  title: ReactNode;
  description?: ReactNode;
  emoji?: string;
}

/** Titre d'étape (Fraunces) avec sur-titre « Étape n sur N ». */
export function StepHeader({ step, total, title, description, emoji }: StepHeaderProps) {
  return (
    <div className="mb-7 flex items-start justify-between gap-4 sm:mb-9">
      <div className="min-w-0">
        <p className="mb-2 text-xs font-bold tracking-[0.12em] text-tomato-ink uppercase">
          Étape {step} sur {total}
        </p>
        <h1 className="font-display text-[30px] leading-[1.08] font-semibold tracking-[-0.025em] text-balance text-ink sm:text-[40px]">{title}</h1>
        {description && <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-ink-soft sm:text-base">{description}</p>}
      </div>
      {emoji && (
        <span className="mt-6 inline-block shrink-0 rotate-[-8deg] animate-float text-[52px] leading-none drop-shadow-[0_10px_14px_rgb(74_46_24/0.18)] select-none sm:text-[72px]" aria-hidden="true">
          {emoji}
        </span>
      )}
    </div>
  );
}

export interface StepFooterProps {
  onBack?: () => void;
  /** Libellé du bouton principal (soumet le formulaire `formId`). */
  nextLabel?: string;
  formId: string;
  loading?: boolean;
  disabled?: boolean;
  /** Action secondaire (« Plus tard »). */
  aside?: ReactNode;
  className?: string;
}

/**
 * Barre d'actions fixée en bas (Retour / Continuer), au-dessus de la zone sûre iOS. Rendue en
 * portail : les étapes sont animées (transform), ce qui casserait un `position: fixed` imbriqué.
 */
export function StepFooter({ onBack, nextLabel = 'Continuer', formId, loading, disabled, aside, className }: StepFooterProps) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={cn('fixed inset-x-0 bottom-0 z-30 border-t border-line/70 bg-surface/92 backdrop-blur-md', className)}>
      {aside && <div className="flex justify-center pt-1.5 sm:hidden">{aside}</div>}
      <div className={cn('mx-auto flex max-w-3xl items-center gap-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-3', aside ? 'pt-1.5' : 'pt-3')}>
        {onBack && (
          <Button variant="outline" leftIcon={<ArrowLeft />} onClick={onBack} disabled={loading} className="max-sm:px-4">
            <span className="max-[359px]:sr-only">Retour</span>
          </Button>
        )}
        {aside && <div className="hidden sm:block">{aside}</div>}
        <Button type="submit" form={formId} size="lg" rightIcon={<ArrowRight />} loading={loading} disabled={disabled} className="ml-auto flex-1 sm:flex-none sm:px-8">
          {nextLabel}
        </Button>
      </div>
    </div>,
    document.body,
  );
}
