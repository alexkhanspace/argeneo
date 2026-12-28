/**
 * Bouton d'enregistrement micro — STUB, propriétaire : agent gemini (vague 1).
 * Enregistre puis appelle onAudio avec un Blob audio/wav (16 kHz mono).
 */
export interface MicRecorderProps {
  onAudio: (wav: Blob) => void | Promise<void>;
  disabled?: boolean;
  busy?: boolean;
  size?: 'md' | 'lg';
  label?: string;
  className?: string;
}
export function MicRecorder(_props: MicRecorderProps) {
  return null;
}
