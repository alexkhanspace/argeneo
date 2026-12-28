import { clsx, type ClassValue } from 'clsx';

/** Concatène des classes conditionnelles : cn('p-4', active && 'bg-tomato-soft', { 'opacity-50': disabled }). */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}

export type { ClassValue };
