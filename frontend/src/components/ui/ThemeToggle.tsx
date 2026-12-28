import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePreference } from '@/lib/theme';
import { IconButton } from './Button';
import { SegmentedControl } from './SegmentedControl';

export interface ThemeToggleProps {
  /** icon = bouton qui bascule clair/sombre ; segmented = Clair / Sombre / Auto. */
  variant?: 'icon' | 'segmented';
  className?: string;
}

/** Bascule du thème (préférence mémorisée, défaut = système). */
export function ThemeToggle({ variant = 'icon', className }: ThemeToggleProps) {
  const { preference, resolved, setPreference, toggle } = useTheme();
  if (variant === 'segmented') {
    return (
      <SegmentedControl<ThemePreference>
        aria-label="Thème de l’application"
        value={preference}
        onChange={setPreference}
        size="sm"
        className={className}
        options={[
          { value: 'light', label: 'Clair', icon: <Sun /> },
          { value: 'dark', label: 'Sombre', icon: <Moon /> },
          { value: 'system', label: 'Auto', icon: <Monitor /> },
        ]}
      />
    );
  }
  return (
    <IconButton
      aria-label={resolved === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre'}
      icon={resolved === 'dark' ? <Sun /> : <Moon />}
      onClick={toggle}
      className={className}
    />
  );
}
