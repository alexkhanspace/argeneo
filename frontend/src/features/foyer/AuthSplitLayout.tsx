import type { ReactNode } from 'react';
import { ThemeToggle } from '@/components/ui';
import { FoodCollagePanel, type FoodCollagePanelProps } from './FoodCollage';

export interface AuthSplitLayoutProps {
  children: ReactNode;
  /** Personnalisation du panneau illustré. */
  panel?: FoodCollagePanelProps;
  /** Contenu au-dessus de la carte (barre de progression…). */
  top?: ReactNode;
}

/**
 * Écrans publics (connexion, création du foyer, invitation) : panneau illustré à gauche sur
 * ordinateur, bandeau en haut sur mobile, carte de formulaire qui chevauche le bandeau.
 */
export function AuthSplitLayout({ children, panel, top }: AuthSplitLayoutProps) {
  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[minmax(0,46%)_minmax(0,1fr)]">
      <FoodCollagePanel {...panel} className="rounded-b-[36px] lg:sticky lg:top-0 lg:h-dvh lg:rounded-none" />
      <main className="relative z-10 -mt-8 px-4 pb-[max(2.5rem,env(safe-area-inset-bottom))] lg:mt-0 lg:flex lg:min-h-dvh lg:items-center lg:justify-center lg:px-12 lg:py-12">
        <div className="absolute top-6 right-6 hidden lg:block">
          <ThemeToggle />
        </div>
        <div className="mx-auto w-full max-w-md rounded-[28px] border border-line/70 bg-surface p-6 shadow-lift sm:p-8 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none">
          {top}
          {children}
        </div>
      </main>
    </div>
  );
}
