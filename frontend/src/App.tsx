import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/layout/AppShell';
import { PageLoader } from '@/components/layout/PageLoader';
import { useAuthStatus, useMe } from '@/api/queries/auth';
import { usePersons } from '@/api/queries/household';
import { UNAUTHORIZED_EVENT } from '@/api/client';
import { qk } from '@/api/queryKeys';

// Pages chargées à la demande (le PDF et les graphiques pèsent lourd).
const LoginPage = lazy(() => import('@/pages/LoginPage'));
const OnboardingPage = lazy(() => import('@/pages/OnboardingPage'));
const DashboardPage = lazy(() => import('@/pages/DashboardPage'));
const WeekPage = lazy(() => import('@/pages/WeekPage'));
const RecipesPage = lazy(() => import('@/pages/RecipesPage'));
const RecipeDetailPage = lazy(() => import('@/pages/RecipeDetailPage'));
const RecipeEditPage = lazy(() => import('@/pages/RecipeEditPage'));
const ShoppingPage = lazy(() => import('@/pages/ShoppingPage'));
const PantryPage = lazy(() => import('@/pages/PantryPage'));
const HouseholdPage = lazy(() => import('@/pages/HouseholdPage'));
const MemoryPage = lazy(() => import('@/pages/MemoryPage'));
const HistoryPage = lazy(() => import('@/pages/HistoryPage'));
const CatalogPage = lazy(() => import('@/pages/CatalogPage'));
const ProductPage = lazy(() => import('@/pages/ProductPage'));
const SettingsPage = lazy(() => import('@/pages/SettingsPage'));
const DesignPage = lazy(() => import('@/pages/DesignPage'));
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'));

/** Redirige vers /bienvenue (aucun compte) ou /connexion (non connecté). */
function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const status = useAuthStatus();
  const persons = usePersons({ enabled: !!me.data });
  const location = useLocation();
  if (me.isLoading || (me.data === null && status.isLoading)) return <PageLoader />;
  if (!me.data) {
    if (status.data && !status.data.hasUsers) return <Navigate to="/bienvenue" replace />;
    return <Navigate to="/connexion" replace state={{ from: location.pathname }} />;
  }
  // Foyer sans aucune personne : on reprend le parcours de bienvenue (étape des profils).
  if (persons.data && persons.data.length === 0) return <Navigate to="/bienvenue" replace />;
  return <>{children}</>;
}

/** Sur 401 global (session expirée) : on vide la session et on renvoie à la connexion. */
function UnauthorizedListener() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    const onUnauthorized = () => {
      if (location.pathname === '/connexion' || location.pathname === '/bienvenue') return;
      qc.setQueryData(qk.me(), null);
      navigate('/connexion', { replace: true });
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [qc, navigate, location.pathname]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter>
      <UnauthorizedListener />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/connexion" element={<LoginPage />} />
          <Route path="/bienvenue" element={<OnboardingPage />} />
          <Route
            element={
              <RequireAuth>
                <AppShell />
              </RequireAuth>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="semaine" element={<WeekPage />} />
            <Route path="semaine/:start" element={<WeekPage />} />
            <Route path="recettes" element={<RecipesPage />} />
            <Route path="recettes/nouvelle" element={<RecipeEditPage />} />
            <Route path="recettes/:id" element={<RecipeDetailPage />} />
            <Route path="recettes/:id/modifier" element={<RecipeEditPage />} />
            <Route path="courses" element={<ShoppingPage />} />
            <Route path="courses/:listId" element={<ShoppingPage />} />
            <Route path="placard" element={<PantryPage />} />
            <Route path="foyer" element={<HouseholdPage />} />
            <Route path="memoire" element={<MemoryPage />} />
            <Route path="historique" element={<HistoryPage />} />
            <Route path="catalogue" element={<CatalogPage />} />
            <Route path="catalogue/:id" element={<ProductPage />} />
            <Route path="reglages" element={<SettingsPage />} />
            <Route path="design" element={<DesignPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
