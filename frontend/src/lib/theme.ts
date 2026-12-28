/**
 * Thème clair / sombre.
 *
 * Stratégie : attribut data-theme="light|dark" sur <html> (variante Tailwind `dark:`).
 * Préférence enregistrée dans localStorage (« kourses-theme » : light | dark | system),
 * défaut = préférence système. Un script inline dans index.html applique le thème avant
 * le premier rendu (pas de flash) ; ce module prend le relais (bascule, suivi du système).
 */
import { useCallback, useSyncExternalStore } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'kourses-theme';

/** Couleur de la barre d'état (meta theme-color) selon le thème. */
const THEME_COLORS: Record<ResolvedTheme, string> = { light: '#FFF8F1', dark: '#17120F' };

const listeners = new Set<() => void>();
let preference: ThemePreference = readPreference();

function readPreference(): ThemePreference {
  try {
    const v = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    // stockage indisponible
  }
  return 'system';
}

function systemTheme(): ResolvedTheme {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveTheme(pref: ThemePreference = preference): ResolvedTheme {
  return pref === 'system' ? systemTheme() : pref;
}

/** Applique le thème au document (attribut, color-scheme, meta theme-color). */
export function applyTheme(pref: ThemePreference = preference): ResolvedTheme {
  const resolved = resolveTheme(pref);
  if (typeof document === 'undefined') return resolved;
  const root = document.documentElement;
  if (root.dataset.theme !== resolved) root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    m.setAttribute('content', THEME_COLORS[resolved]);
    m.removeAttribute('media');
  });
  return resolved;
}

function emit() {
  for (const l of listeners) l();
}

export function getThemePreference(): ThemePreference {
  return preference;
}

export function setThemePreference(next: ThemePreference): void {
  preference = next;
  try {
    if (next === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // stockage indisponible : la préférence vaut pour la session
  }
  applyTheme(next);
  emit();
}

// Initialisation (une fois, à l'import) : application + suivi du système et des autres onglets.
if (typeof window !== 'undefined') {
  applyTheme(preference);
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (preference === 'system') {
        applyTheme('system');
        emit();
      }
    });
  } catch {
    // matchMedia indisponible
  }
  window.addEventListener('storage', (e) => {
    if (e.key !== THEME_STORAGE_KEY) return;
    preference = readPreference();
    applyTheme(preference);
    emit();
  });
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * const { preference, resolved, setPreference, toggle } = useTheme();
 * `toggle()` bascule clair <-> sombre (et quitte le mode « système »).
 */
export function useTheme() {
  const pref = useSyncExternalStore(subscribe, getThemePreference, () => 'system' as ThemePreference);
  const resolved = useSyncExternalStore(
    subscribe,
    () => resolveTheme(getThemePreference()),
    () => 'light' as ResolvedTheme,
  );
  const toggle = useCallback(() => setThemePreference(resolveTheme() === 'dark' ? 'light' : 'dark'), []);
  return { preference: pref, resolved, setPreference: setThemePreference, toggle };
}
