import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { cn } from '@/lib/cn';
import { IconButton } from './Button';

export interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Petit sur-titre (« Semaine 1 », « Recette »). */
  eyebrow?: ReactNode;
  /** Actions à droite (passent sous le titre sur mobile si nécessaire). */
  actions?: ReactNode;
  /** Bouton retour : true = historique (repli sur `/`), ou chemin explicite. */
  back?: boolean | string;
  backLabel?: string;
  /** Emoji décoratif (sticker) à droite du titre. */
  emoji?: string;
  className?: string;
}

/**
 * En-tête de page (titre Fraunces).
 *   <PageHeader title="Recettes" subtitle="42 recettes de famille" emoji="📖" actions={<LinkButton …/>} />
 */
export function PageHeader({ title, subtitle, eyebrow, actions, back, backLabel = 'Retour', emoji, className }: PageHeaderProps) {
  const navigate = useNavigate();
  const goBack = () => {
    if (typeof back === 'string') navigate(back);
    else if (window.history.state && typeof window.history.state.idx === 'number' && window.history.state.idx > 0) navigate(-1);
    else navigate('/');
  };
  return (
    <header className={cn('mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {back && <IconButton aria-label={backLabel} icon={<ArrowLeft />} variant="outline" className="mt-0.5 shrink-0" onClick={goBack} />}
        <div className="min-w-0 flex-1">
          {eyebrow && <div className="mb-1 text-xs font-bold tracking-[0.1em] text-tomato-ink uppercase">{eyebrow}</div>}
          <h1 className="flex items-center gap-3 font-display text-[30px] leading-[1.1] font-semibold tracking-[-0.025em] text-ink sm:text-[38px]">
            <span className="min-w-0 break-words">{title}</span>
            {emoji && (
              <span className="inline-block shrink-0 rotate-[-8deg] text-[0.85em] leading-none select-none" aria-hidden="true">
                {emoji}
              </span>
            )}
          </h1>
          {subtitle && <p className="mt-1.5 text-[15px] text-ink-soft sm:text-base">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
