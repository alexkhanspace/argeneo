import { cn } from '@/lib/cn';
import { hashString } from '@/lib/visual';

const BLOB_PATHS = [
  'M44.6,-58.3C56.9,-49.4,65.2,-34.6,69.3,-18.6C73.4,-2.6,73.3,14.6,66.2,28.2C59.1,41.8,45,51.8,29.9,58.9C14.8,66,-1.3,70.2,-17.4,67.6C-33.5,65,-49.6,55.6,-59.7,41.6C-69.8,27.6,-73.9,9,-70.9,-8C-67.9,-25,-57.8,-40.4,-44.4,-49.3C-31,-58.2,-15.5,-60.6,0.6,-61.4C16.7,-62.2,32.3,-67.2,44.6,-58.3Z',
  'M39.5,-50.6C51.6,-43.7,62.2,-32.3,66.4,-18.6C70.6,-4.9,68.4,11.1,61.4,24.2C54.4,37.3,42.6,47.5,29.3,54.2C16,60.9,1.2,64.1,-14.5,62.4C-30.2,60.7,-46.8,54.1,-57.1,42C-67.4,29.9,-71.4,12.3,-68.9,-3.8C-66.4,-19.9,-57.4,-34.5,-45.3,-41.5C-33.2,-48.5,-18,-47.9,-2.6,-44.8C12.8,-41.7,27.4,-57.5,39.5,-50.6Z',
  'M47.1,-61.6C59.4,-52.2,66.5,-36.2,69.4,-20.1C72.3,-4,71,12.2,64.6,26C58.2,39.8,46.7,51.2,33.1,58.6C19.5,66,3.8,69.4,-12.7,68.2C-29.2,67,-46.5,61.2,-57.6,49.4C-68.7,37.6,-73.6,19.8,-72.3,3.1C-71,-13.6,-63.5,-29.2,-52.4,-39.1C-41.3,-49,-26.6,-53.2,-11.6,-58.4C3.4,-63.6,34.8,-71,47.1,-61.6Z',
];

export interface BlobProps {
  className?: string;
  /** Couleur de remplissage (CSS). */
  color?: string;
  /** Choix de la forme (déterministe). */
  seed?: string | number;
  opacity?: number;
}

/** Forme organique décorative (fond d'illustration, d'en-tête…). Toujours aria-hidden. */
export function Blob({ className, color = 'var(--color-tomato-soft)', seed = 0, opacity = 1 }: BlobProps) {
  const path = BLOB_PATHS[hashString(String(seed)) % BLOB_PATHS.length];
  return (
    <svg viewBox="-80 -80 160 160" className={cn('pointer-events-none', className)} aria-hidden="true" focusable="false">
      <path d={path} fill={color} opacity={opacity} />
    </svg>
  );
}
