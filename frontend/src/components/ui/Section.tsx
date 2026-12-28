import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface SectionProps extends Omit<ComponentProps<'section'>, 'title'> {
  title?: ReactNode;
  description?: ReactNode;
  /** Action à droite du titre (lien « Tout voir », bouton). */
  action?: ReactNode;
  /** Emoji ou icône devant le titre. */
  icon?: ReactNode;
}

/** Bloc de page avec titre de section (h2) et action optionnelle. */
export function Section({ title, description, action, icon, className, children, ...rest }: SectionProps) {
  return (
    <section className={cn('mt-8 first:mt-0 sm:mt-10', className)} {...rest}>
      {(title || action) && (
        <div className="mb-4 flex items-end justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h2 className="flex items-center gap-2 font-display text-[22px] leading-tight font-semibold tracking-[-0.015em] text-ink">
                {icon && <span className="inline-flex shrink-0 text-xl leading-none [&_svg]:size-5 [&_svg]:text-tomato-ink">{icon}</span>}
                <span className="min-w-0">{title}</span>
              </h2>
            )}
            {description && <p className="mt-1 text-sm text-ink-soft">{description}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
