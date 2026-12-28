import { useEffect, useState } from 'react';
import { useLocalStorage } from '@/lib/hooks';

export interface WakeLockState {
  /** Le navigateur sait garder l'écran allumé (API Screen Wake Lock). */
  supported: boolean;
  /** L'écran est actuellement maintenu allumé. */
  active: boolean;
}

/**
 * Garde l'écran allumé tant que `enabled` est vrai (navigator.wakeLock). Le verrou est repris
 * automatiquement au retour sur l'application (le navigateur le libère quand l'onglet est masqué).
 */
export function useWakeLock(enabled: boolean): WakeLockState {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!enabled || !supported) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (sentinel || document.visibilityState !== 'visible') return;
      try {
        const s = await navigator.wakeLock.request('screen');
        if (cancelled) {
          void s.release();
          return;
        }
        sentinel = s;
        setActive(true);
        s.addEventListener('release', () => {
          if (sentinel === s) sentinel = null;
          setActive(false);
        });
      } catch {
        // Refusé (économie d'énergie, page non visible…) : on réessaiera au prochain retour.
        setActive(false);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') void acquire();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      const s = sentinel;
      sentinel = null;
      if (s) void s.release().catch(() => undefined);
      setActive(false);
    };
  }, [enabled, supported]);

  return { supported, active };
}

/** Mode magasin : texte agrandi, prix masqués, écran maintenu allumé. Mémorisé sur l'appareil. */
export function useStoreMode() {
  const [storeMode, setStoreMode] = useLocalStorage<boolean>('kourses:shopping:store-mode', false);
  const wakeLock = useWakeLock(storeMode);
  return { storeMode, setStoreMode, wakeLock };
}
