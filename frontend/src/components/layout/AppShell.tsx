import { Suspense, useCallback, useEffect, useState, type ComponentType } from 'react';
import { clearShoppingOfflineData } from '@/api/queries/shopping';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { motion, MotionConfig } from 'motion/react';
import { toast } from 'sonner';
import {
  BookOpen,
  CalendarDays,
  History,
  House,
  LayoutGrid,
  LogOut,
  Refrigerator,
  Settings,
  ShoppingBasket,
  Sparkles,
  Store,
  Users,
  WifiOff,
  type LucideProps,
} from 'lucide-react';
import { VoiceAssistant } from '@/components/voice/VoiceAssistant';
import { useLogout, useMe } from '@/api/queries/auth';
import { errorMessage } from '@/api/client';
import { cn } from '@/lib/cn';
import { useOnline } from '@/lib/hooks';
import { Avatar } from '@/components/ui/Avatar';
import { Button, IconButton } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';
import { Sheet } from '@/components/ui/Dialog';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { PageLoader } from './PageLoader';

type NavTone = 'tomato' | 'basil' | 'saffron' | 'blueberry' | 'aubergine' | 'neutral';

export interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<LucideProps>;
  tone: NavTone;
  end?: boolean;
}

/** Navigation principale (barre d'onglets mobile + haut de la barre latérale). */
export const PRIMARY_NAV: NavItem[] = [
  { to: '/', label: 'Accueil', icon: House, tone: 'tomato', end: true },
  { to: '/semaine', label: 'Semaine', icon: CalendarDays, tone: 'saffron' },
  { to: '/recettes', label: 'Recettes', icon: BookOpen, tone: 'tomato' },
  { to: '/courses', label: 'Courses', icon: ShoppingBasket, tone: 'basil' },
  { to: '/placard', label: 'Placard', icon: Refrigerator, tone: 'blueberry' },
];

/** Navigation secondaire (bas de la barre latérale, feuille « Plus » sur mobile). */
export const SECONDARY_NAV: NavItem[] = [
  { to: '/foyer', label: 'Foyer', icon: Users, tone: 'aubergine' },
  { to: '/memoire', label: 'Mémoire', icon: Sparkles, tone: 'blueberry' },
  { to: '/historique', label: 'Historique', icon: History, tone: 'saffron' },
  { to: '/catalogue', label: 'Catalogue', icon: Store, tone: 'basil' },
  { to: '/reglages', label: 'Réglages', icon: Settings, tone: 'neutral' },
];

const TILE_TONE: Record<NavTone, string> = {
  tomato: 'bg-tomato-soft text-tomato-ink',
  basil: 'bg-basil-soft text-basil-ink',
  saffron: 'bg-saffron-soft text-saffron-ink',
  blueberry: 'bg-blueberry-soft text-blueberry-ink',
  aubergine: 'bg-aubergine-soft text-aubergine-ink',
  neutral: 'bg-surface-3 text-ink-soft',
};

/** Clé de page : les segments variables (dates, identifiants) sont neutralisés pour ne pas rejouer la transition. */
function pageKey(pathname: string): string {
  return pathname
    .split('/')
    .map((seg) => (/^\d{4}-\d{2}-\d{2}$/.test(seg) || /^\d+$/.test(seg) || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(seg) ? ':p' : seg))
    .join('/');
}

function isActivePath(pathname: string, item: NavItem): boolean {
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(item.to + '/');
}

/** Déconnexion : vide les caches hors ligne de l'API, ferme la session puis renvoie vers /connexion. */
function useLogoutFlow() {
  const logout = useLogout();
  const navigate = useNavigate();
  const run = useCallback(async () => {
    try {
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith('kourses-api')).map((k) => caches.delete(k)));
      }
    } catch {
      // Cache Storage indisponible : rien à nettoyer.
    }
    // Copie hors ligne de la liste de courses et file d'attente : rien ne reste sur l'appareil.
    try {
      clearShoppingOfflineData();
    } catch {
      // stockage local indisponible
    }
    try {
      await logout.mutateAsync();
      navigate('/connexion', { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }, [logout, navigate]);
  return { logout: run, pending: logout.isPending };
}

// ---------------------------------------------------------------------------
// Barre latérale (≥ 1024 px)
// ---------------------------------------------------------------------------

function SidebarLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        cn(
          'group relative flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold transition-colors duration-150',
          isActive ? 'text-tomato-ink' : 'text-ink-soft hover:bg-surface-2 hover:text-ink',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <motion.span layoutId="sidebar-active" className="absolute inset-0 rounded-2xl bg-tomato-soft" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
          <Icon className="relative size-5 shrink-0" strokeWidth={isActive ? 2.4 : 2} aria-hidden="true" />
          <span className="relative">{item.label}</span>
        </>
      )}
    </NavLink>
  );
}

function Sidebar({ onLogout, loggingOut }: { onLogout: () => void; loggingOut: boolean }) {
  const me = useMe();
  const user = me.data?.user;
  const household = me.data?.household;
  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 hidden w-[272px] flex-col border-r border-line bg-surface bg-[radial-gradient(90%_40%_at_100%_0%,color-mix(in_oklab,var(--color-tomato-soft)_80%,transparent),transparent_70%)] lg:flex"
      aria-label="Navigation"
    >
      <div className="relative px-6 pt-7 pb-6">
        <NavLink to="/" className="relative inline-flex rounded-xl" aria-label="Kourses — accueil">
          <Logo size="md" tagline="Menus · courses · budget" />
        </NavLink>
      </div>
      <nav className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pb-4" aria-label="Navigation principale">
        <div className="flex flex-col gap-0.5">
          <p className="px-3 pb-2 text-[11px] font-bold tracking-[0.12em] text-ink-soft uppercase">Au quotidien</p>
          {PRIMARY_NAV.map((item) => (
            <SidebarLink key={item.to} item={item} />
          ))}
        </div>
        <div className="flex flex-col gap-0.5">
          <p className="px-3 pb-2 text-[11px] font-bold tracking-[0.12em] text-ink-soft uppercase">Le foyer</p>
          {SECONDARY_NAV.map((item) => (
            <SidebarLink key={item.to} item={item} />
          ))}
        </div>
        <div className="relative mt-auto overflow-hidden rounded-3xl bg-gradient-to-br from-saffron-soft to-tomato-soft p-4 [@media(max-height:860px)]:hidden">
          <span className="absolute top-2 right-2.5 rotate-12 text-3xl" aria-hidden="true">
            🎙️
          </span>
          <p className="pr-10 text-[13px] font-bold text-ink">Pensez au micro</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-soft">« Il n’y a plus de lait », « le poulet périme mardi »… Kourses s’occupe du reste.</p>
        </div>
      </nav>
      <div className="flex items-center gap-2 border-t border-line py-3.5 pr-2.5 pl-4">
        <Avatar name={user?.displayName ?? 'Kourses'} size="md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-ink">{user?.displayName ?? '—'}</p>
          <p className="truncate text-xs text-ink-soft">{household?.name ?? ''}</p>
        </div>
        <ThemeToggle />
        <IconButton aria-label="Se déconnecter" icon={<LogOut />} onClick={onLogout} loading={loggingOut} />
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Barre d'onglets (mobile, < 1024 px)
// ---------------------------------------------------------------------------

function TabBar({ onMore, moreActive }: { onMore: () => void; moreActive: boolean }) {
  const { pathname } = useLocation();
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line/80 bg-surface/90 pb-safe backdrop-blur-xl backdrop-saturate-150 lg:hidden" aria-label="Navigation principale">
      <ul className="mx-auto flex h-[68px] max-w-xl items-stretch justify-around px-1">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = isActivePath(pathname, item);
          return (
            <li key={item.to} className="flex flex-1">
              <NavLink to={item.to} end={item.end} className="flex flex-1 flex-col items-center justify-center gap-1 rounded-2xl">
                <span className="relative flex h-8 w-14 items-center justify-center">
                  {active && <motion.span layoutId="tab-active" className="absolute inset-0 rounded-full bg-tomato-soft" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
                  <Icon className={cn('relative size-[22px] transition-colors', active ? 'text-tomato-ink' : 'text-ink-soft')} strokeWidth={active ? 2.4 : 2} aria-hidden="true" />
                </span>
                <span className={cn('text-[11px] leading-none tracking-tight', active ? 'font-bold text-ink' : 'font-semibold text-ink-soft')}>{item.label}</span>
              </NavLink>
            </li>
          );
        })}
        <li className="flex flex-1">
          <button type="button" onClick={onMore} className="flex flex-1 flex-col items-center justify-center gap-1 rounded-2xl" aria-haspopup="dialog">
            <span className="relative flex h-8 w-14 items-center justify-center">
              {moreActive && <motion.span layoutId="tab-active" className="absolute inset-0 rounded-full bg-tomato-soft" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
              <LayoutGrid className={cn('relative size-[22px]', moreActive ? 'text-tomato-ink' : 'text-ink-soft')} strokeWidth={moreActive ? 2.4 : 2} aria-hidden="true" />
            </span>
            <span className={cn('text-[11px] leading-none tracking-tight', moreActive ? 'font-bold text-ink' : 'font-semibold text-ink-soft')}>Plus</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

function MoreSheet({ open, onClose, onLogout, loggingOut }: { open: boolean; onClose: () => void; onLogout: () => void; loggingOut: boolean }) {
  const me = useMe();
  const user = me.data?.user;
  const household = me.data?.household;
  return (
    <Sheet open={open} onClose={onClose} side="bottom" title="Plus" description={household ? `Foyer « ${household.name} »` : undefined}>
      <ul className="grid grid-cols-3 gap-2.5 pt-1">
        {SECONDARY_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <li key={item.to}>
              <NavLink
                to={item.to}
                onClick={onClose}
                className={({ isActive }) =>
                  cn(
                    'flex h-full min-h-24 flex-col items-center justify-center gap-2 rounded-3xl border p-3 text-center transition-[transform,background-color] duration-150 active:scale-95',
                    isActive ? 'border-tomato/30 bg-tomato-soft/60' : 'border-line bg-surface-2/60 hover:bg-surface-2',
                  )
                }
              >
                <span className={cn('inline-flex size-11 items-center justify-center rounded-2xl', TILE_TONE[item.tone])}>
                  <Icon className="size-[22px]" aria-hidden="true" />
                </span>
                <span className="text-[13px] font-semibold text-ink">{item.label}</span>
              </NavLink>
            </li>
          );
        })}
      </ul>
      <div className="mt-5 flex items-center justify-between gap-3 rounded-3xl bg-surface-2/70 p-2 pl-4">
        <span className="text-sm font-semibold text-ink">Thème</span>
        <ThemeToggle variant="segmented" />
      </div>
      <div className="mt-3 flex items-center gap-3 rounded-3xl border border-line p-3">
        <Avatar name={user?.displayName ?? 'Kourses'} size="md" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-ink">{user?.displayName ?? '—'}</p>
          <p className="truncate text-xs text-ink-soft">{user?.email ?? ''}</p>
        </div>
        <Button variant="outline" size="sm" leftIcon={<LogOut />} onClick={onLogout} loading={loggingOut}>
          Déconnexion
        </Button>
      </div>
    </Sheet>
  );
}

function OfflineBanner() {
  return (
    <div role="status" className="sticky top-0 z-30 border-b border-saffron/30 bg-saffron-soft/95 pt-safe backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-2.5 px-4 py-2 text-[13px] font-semibold text-saffron-ink sm:px-6 lg:px-10">
        <WifiOff className="size-4 shrink-0" aria-hidden="true" />
        <span>Hors ligne : les données affichées peuvent dater. La liste de courses reste consultable.</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shell
// ---------------------------------------------------------------------------

/**
 * Mise en page authentifiée : barre latérale (desktop) ou barre d'onglets + « Plus » (mobile),
 * bandeau hors ligne, transition douce entre pages, assistant vocal global.
 * Les pages sont rendues dans <main> (largeur max 6xl, marges latérales incluses) : ne pas en
 * rajouter. Éléments fixés en bas : utilitaire `bottom-app` ou var(--app-bottom-offset).
 */
export function AppShell() {
  const { pathname } = useLocation();
  const online = useOnline();
  const [moreOpen, setMoreOpen] = useState(false);
  const { logout, pending } = useLogoutFlow();
  const key = pageKey(pathname);
  const moreActive = SECONDARY_NAV.some((item) => isActivePath(pathname, item));

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
    setMoreOpen(false);
  }, [key]);

  return (
    <MotionConfig reducedMotion="user">
      <div data-app-shell="" className="min-h-dvh lg:pl-[272px]">
        <a href="#contenu" className="sr-only z-[100] rounded-full bg-ink px-4 py-2 text-sm font-semibold text-canvas focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
          Aller au contenu
        </a>
        <Sidebar onLogout={logout} loggingOut={pending} />
        {!online && <OfflineBanner />}
        <main
          id="contenu"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[calc(var(--app-bottom-offset)+6rem)] outline-none sm:px-6 lg:px-10 lg:pt-10"
        >
          <Suspense fallback={<PageLoader variant="inline" />}>
            <motion.div key={key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
              <Outlet />
            </motion.div>
          </Suspense>
        </main>
        <TabBar onMore={() => setMoreOpen(true)} moreActive={moreActive || moreOpen} />
        <MoreSheet open={moreOpen} onClose={() => setMoreOpen(false)} onLogout={logout} loggingOut={pending} />
        <VoiceAssistant />
      </div>
    </MotionConfig>
  );
}
