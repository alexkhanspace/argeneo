import { useLocation } from 'react-router-dom';
import { BookOpen, CalendarDays, House, ShoppingBasket } from 'lucide-react';
import { Blob, LinkButton } from '@/components/ui';

/** Page « introuvable » (route inconnue dans l'application). */
export default function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <div className="relative flex min-h-[70dvh] flex-col items-center justify-center overflow-hidden px-2 py-10 text-center">
      <div className="relative mb-8 flex h-56 w-72 items-center justify-center sm:h-64 sm:w-80" aria-hidden="true">
        <Blob className="absolute inset-0 size-full" color="var(--color-tomato-soft)" seed="404" />
        <Blob className="absolute -inset-4 size-[calc(100%+2rem)] rotate-[30deg] opacity-60" color="var(--color-saffron-soft)" seed="introuvable" />
        <span className="relative font-display text-[112px] leading-none font-bold tracking-[-0.06em] text-tomato sm:text-[132px]">
          4<span className="inline-block -translate-y-1 animate-float text-[0.82em] [--k-rotate:-10deg]">🍳</span>4
        </span>
        <span className="absolute top-3 right-6 rotate-12 text-3xl animate-float [animation-delay:-2s]">🥕</span>
        <span className="absolute bottom-5 left-5 -rotate-12 text-3xl animate-float [animation-delay:-4s]">🧀</span>
      </div>
      <p className="text-xs font-bold tracking-[0.12em] text-tomato-ink uppercase">Page introuvable</p>
      <h1 className="mt-2 max-w-lg font-display text-3xl leading-tight font-semibold tracking-[-0.02em] text-ink sm:text-4xl">Ce plat n’est pas au menu</h1>
      <p className="mt-3 max-w-md text-[15px] text-ink-soft">
        L’adresse <span className="rounded-md bg-surface-3 px-1.5 py-0.5 font-mono text-[13px] break-all text-ink">{pathname}</span> ne mène nulle part. Elle a
        peut-être changé, ou la page a été retirée.
      </p>
      <div className="mt-7 flex flex-col items-center gap-2.5 sm:flex-row">
        <LinkButton to="/" leftIcon={<House />} size="lg">
          Retour à l’accueil
        </LinkButton>
        <LinkButton to="/semaine" variant="outline" size="lg" leftIcon={<CalendarDays />}>
          Voir la semaine
        </LinkButton>
      </div>
      <div className="mt-8 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm font-semibold">
        <LinkButton to="/recettes" variant="ghost" size="sm" leftIcon={<BookOpen />}>
          Recettes
        </LinkButton>
        <LinkButton to="/courses" variant="ghost" size="sm" leftIcon={<ShoppingBasket />}>
          Liste de courses
        </LinkButton>
      </div>
    </div>
  );
}
