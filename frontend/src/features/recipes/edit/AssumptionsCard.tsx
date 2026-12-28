import { useState } from 'react';
import { ChevronDown, Lightbulb, Mic, Sparkles, X } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { DraftSource } from '../draft';

export interface AssumptionsCardProps {
  assumptions: string[];
  transcript?: string;
  source?: DraftSource;
  onDismiss: () => void;
}

const SOURCE_TEXT: Record<DraftSource, { title: string; icon: typeof Mic }> = {
  dictation: { title: 'Recette dictée\u00A0: relisez avant d’enregistrer', icon: Mic },
  voice: { title: 'Recette dictée\u00A0: relisez avant d’enregistrer', icon: Mic },
  text: { title: 'Recette mise en forme\u00A0: relisez avant d’enregistrer', icon: Sparkles },
  suggestion: { title: 'Idée de Gemini\u00A0: adaptez-la à votre goût', icon: Sparkles },
};

/** Ce que l'IA a compris ou supposé (quantités estimées, points à vérifier) et la transcription. */
export function AssumptionsCard({ assumptions, transcript, source = 'text', onDismiss }: AssumptionsCardProps) {
  const [showTranscript, setShowTranscript] = useState(false);
  const s = SOURCE_TEXT[source];
  const Icon = s.icon;
  return (
    <section
      aria-label="Points à vérifier"
      className="relative mb-6 overflow-hidden rounded-3xl border border-aubergine/20 bg-[linear-gradient(135deg,var(--color-aubergine-soft),var(--color-surface)_80%)] p-4 shadow-soft sm:p-5"
    >
      <div className="flex items-start gap-3">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-2xl bg-aubergine-strong text-white" aria-hidden="true">
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg leading-tight font-semibold text-ink">{s.title}</h2>
          {assumptions.length > 0 ? (
            <>
              <p className="mt-1 text-[13px] text-ink-soft">Hypothèses faites pendant la mise en forme{'\u00A0'}:</p>
              <ul className="mt-2 space-y-1.5">
                {assumptions.map((a, i) => (
                  <li key={i} className="flex items-start gap-2 text-[14px] leading-snug text-ink">
                    <Lightbulb className="mt-0.5 size-4 shrink-0 text-saffron-ink" aria-hidden="true" />
                    <span>{a}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-1 text-[14px] text-ink-soft">Vérifiez les quantités, les temps et les étapes, puis enregistrez.</p>
          )}
          {transcript && (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setShowTranscript((v) => !v)}
                aria-expanded={showTranscript}
                className="inline-flex items-center gap-1 text-[13px] font-semibold text-aubergine-ink hover:underline"
              >
                <ChevronDown className={cn('size-4 transition-transform', showTranscript && 'rotate-180')} aria-hidden="true" />
                {showTranscript ? 'Masquer la transcription' : 'Voir ce que j’ai entendu'}
              </button>
              {showTranscript && <p className="mt-2 rounded-2xl bg-surface/80 px-3.5 py-2.5 text-[14px] leading-relaxed text-ink-soft italic">«{'\u00A0'}{transcript}{'\u00A0'}»</p>}
            </div>
          )}
        </div>
        <IconButton aria-label="Masquer ces remarques" icon={<X />} size="sm" onClick={onDismiss} className="-mt-1 -mr-1" />
      </div>
    </section>
  );
}
