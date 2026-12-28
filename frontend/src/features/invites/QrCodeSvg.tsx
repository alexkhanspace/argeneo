import { useMemo } from 'react';
import { cn } from '@/lib/cn';
import { encodeQr, qrPath } from './qr';

export interface QrCodeSvgProps {
  value: string;
  /** Côté affiché en px. */
  size?: number;
  /** Texte alternatif (lecteurs d'écran). */
  label: string;
  className?: string;
}

/**
 * QR code en SVG (encodeur maison, sans dépendance). Toujours noir sur blanc, y compris en
 * thème sombre : c'est ce que les appareils photo lisent le mieux. Marge de 4 modules incluse.
 */
export function QrCodeSvg({ value, size = 176, label, className }: QrCodeSvgProps) {
  const qr = useMemo(() => {
    try {
      return encodeQr(value, { ecLevel: 'M' });
    } catch {
      return null;
    }
  }, [value]);
  if (!qr) return null;
  const quiet = 4;
  const dim = qr.size + quiet * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${dim} ${dim}`}
      shapeRendering="crispEdges"
      className={cn('block rounded-2xl bg-white', className)}
    >
      <rect width={dim} height={dim} fill="#ffffff" />
      <path d={qrPath(qr, quiet)} fill="#1c1410" />
    </svg>
  );
}
