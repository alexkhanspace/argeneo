import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { motion } from 'motion/react';
import { CircleAlert, History, Keyboard, Mic, MicOff, RotateCcw, Send, Sparkles } from 'lucide-react';
import type { PersonDto } from '@shared/api-types';
import { MicRecorder } from '@/components/voice/MicRecorder';
import { Badge, Button, TabPanel, Tabs, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatTimeFr, NBSP } from '@/lib/format';
import { usePrefersReducedMotion } from '@/lib/hooks';
import { getRecordingSupport } from '@/lib/audio/useVoiceRecorder';
import { ActionCard } from './ActionCard';
import { VOICE_EXAMPLES, type VoicePageContext } from './pageContext';
import type { VoiceHistoryEntry, VoiceSession } from './useVoiceSession';

export type VoiceMode = 'speak' | 'write';

const TEXT_MAX = 2000;

export interface VoicePanelProps {
  session: VoiceSession;
  pageCtx: VoicePageContext;
  persons: PersonDto[];
  mode: VoiceMode;
  onModeChange: (mode: VoiceMode) => void;
  /** Incrémenté à chaque ouverture « parler » : démarre l'enregistrement aussitôt. */
  autoStartToken: number;
  text: string;
  onTextChange: (text: string) => void;
}

/** Corps du panneau « Je vous écoute » (le pied de page est rendu par VoiceAssistant). */
export function VoicePanel({ session, pageCtx, persons, mode, onModeChange, autoStartToken, text, onTextChange }: VoicePanelProps) {
  if (session.phase === 'thinking') return <Thinking text={session.pendingText} />;
  if (session.phase === 'result') return <Results session={session} persons={persons} />;
  return <InputView session={session} pageCtx={pageCtx} mode={mode} onModeChange={onModeChange} autoStartToken={autoStartToken} text={text} onTextChange={onTextChange} />;
}

// ---------------------------------------------------------------------------
// Saisie
// ---------------------------------------------------------------------------

function InputView({
  session,
  pageCtx,
  mode,
  onModeChange,
  autoStartToken,
  text,
  onTextChange,
}: Omit<VoicePanelProps, 'persons'>) {
  const tabsId = `voix${useId().replace(/:/g, '')}`;
  const [support] = useState(getRecordingSupport);
  const effectiveMode: VoiceMode = support.supported ? mode : 'write';
  const micRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const examples = VOICE_EXAMPLES[pageCtx.page] ?? VOICE_EXAMPLES.other;
  const trimmed = text.trim();

  // Démarrage immédiat de l'enregistrement à l'ouverture (bouton principal de MicRecorder).
  useEffect(() => {
    if (!autoStartToken || effectiveMode !== 'speak' || session.error) return;
    const t = window.setTimeout(() => {
      const button = micRef.current?.querySelector<HTMLButtonElement>('button');
      if (button && !button.disabled && button.getAttribute('aria-busy') !== 'true' && /commencer/i.test(button.getAttribute('aria-label') ?? '')) button.click();
    }, 120);
    return () => window.clearTimeout(t);
    // Uniquement à chaque nouvelle ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartToken]);

  const sendText = () => {
    if (!trimmed) return;
    void session.submit({ text: trimmed.slice(0, TEXT_MAX) }, pageCtx).catch(() => undefined);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      sendText();
    }
  };

  const pickExample = (example: string) => {
    onTextChange(example);
    session.clearError();
    onModeChange('write');
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 40);
  };

  return (
    <div className="flex flex-col gap-5 pb-2">
      <Tabs<VoiceMode>
        id={tabsId}
        value={effectiveMode}
        onChange={(m) => {
          session.clearError();
          onModeChange(m);
        }}
        aria-label="Mode de saisie"
        items={[
          { value: 'speak', label: 'Parler', icon: support.supported ? <Mic /> : <MicOff />, disabled: !support.supported },
          { value: 'write', label: 'Écrire', icon: <Keyboard /> },
        ]}
      />

      {session.error && (
        <div role="alert" className="flex flex-col gap-3 rounded-3xl bg-danger-soft px-4 py-3.5 text-danger-ink sm:flex-row sm:items-center">
          <p className="flex flex-1 items-start gap-2 text-sm font-semibold">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {session.error.message}
          </p>
          {session.error.aiUnavailable && effectiveMode === 'speak' && (
            <Button size="sm" variant="secondary" leftIcon={<Keyboard />} onClick={() => onModeChange('write')} className="shrink-0">
              Écrire à la place
            </Button>
          )}
        </div>
      )}

      <TabPanel tabsId={tabsId} value="speak" active={effectiveMode === 'speak'}>
        <div ref={micRef} className="relative flex justify-center overflow-hidden rounded-[28px] bg-[radial-gradient(70%_60%_at_50%_35%,color-mix(in_oklab,var(--color-tomato-soft)_90%,transparent),transparent_75%)] pt-4 pb-1">
          <MicRecorder onAudio={(wav) => session.submit({ audio: wav }, pageCtx)} size="lg" label="Appuyez et parlez" />
        </div>
      </TabPanel>

      <TabPanel tabsId={tabsId} value="write" active={effectiveMode === 'write'}>
        {!support.supported && (
          <p className="mb-3 flex items-start gap-2 rounded-2xl bg-blueberry-soft px-4 py-3 text-sm text-blueberry-ink">
            <MicOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{support.message}</span>
          </p>
        )}
        <label htmlFor={`${tabsId}-text`} className="mb-1.5 block text-sm font-semibold text-ink">
          Votre demande
        </label>
        <Textarea
          id={`${tabsId}-text`}
          ref={textareaRef}
          data-autofocus
          value={text}
          onChange={(e) => {
            onTextChange(e.target.value);
            if (session.error) session.clearError();
          }}
          onKeyDown={onKeyDown}
          maxLength={TEXT_MAX}
          rows={3}
          placeholder="Il manque du beurre, Léa n’est pas là jeudi soir…"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="text-xs text-ink-soft">Entrée pour envoyer, Maj + Entrée pour aller à la ligne.</p>
          <Button size="sm" onClick={sendText} disabled={!trimmed} rightIcon={<Send />} className="shrink-0">
            Envoyer
          </Button>
        </div>
      </TabPanel>

      <section aria-labelledby={`${tabsId}-ex`}>
        <h3 id={`${tabsId}-ex`} className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-[0.06em] text-ink-soft uppercase">
          <Sparkles className="size-3.5" aria-hidden="true" />
          Par exemple
        </h3>
        <ul className="flex flex-wrap gap-2">
          {examples.map((example) => (
            <li key={example} className="max-w-full">
              <button
                type="button"
                onClick={() => pickExample(example)}
                className="min-h-11 max-w-full rounded-2xl border border-line bg-surface-2 px-3.5 py-2 text-left text-sm leading-snug text-ink transition-colors duration-150 hover:border-tomato/30 hover:bg-tomato-soft/50"
                aria-label={`Utiliser l’exemple${NBSP}: ${example}`}
              >
                «{NBSP}{example}{NBSP}»
              </button>
            </li>
          ))}
        </ul>
      </section>

      {session.history.length > 0 && <HistoryList entries={session.history} onReuse={pickExample} />}
    </div>
  );
}

const HISTORY_BADGE: Record<VoiceHistoryEntry['status'], { label: string; tone: 'basil' | 'neutral' | 'blueberry' | 'saffron' }> = {
  confirmed: { label: 'Fait', tone: 'basil' },
  partial: { label: 'En partie', tone: 'saffron' },
  rejected: { label: 'Annulé', tone: 'neutral' },
  answered: { label: 'Réponse', tone: 'blueberry' },
};

function HistoryList({ entries, onReuse }: { entries: VoiceHistoryEntry[]; onReuse: (text: string) => void }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-2 flex items-center gap-1.5 text-xs font-bold tracking-[0.06em] text-ink-soft uppercase">
        <History className="size-3.5" aria-hidden="true" />
        Dernières commandes
      </h3>
      <ul className="flex flex-col divide-y divide-line/70 rounded-3xl border border-line/80 bg-surface">
        {entries.map((e) => {
          const badge = HISTORY_BADGE[e.status];
          return (
            <li key={e.id} className="flex items-start gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">{e.transcript ? `«${NBSP}${e.transcript}${NBSP}»` : 'Commande vocale'}</p>
                <p className="mt-0.5 line-clamp-2 text-xs text-ink-soft">{e.done.length ? e.done.join(' · ') : e.reply}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge tone={badge.tone} size="sm">
                  {badge.label}
                </Badge>
                <span className="text-[11px] text-ink-faint tabular">{formatTimeFr(new Date(e.at).toISOString())}</span>
              </div>
              {e.transcript && (
                <Button size="sm" variant="ghost" className="-mr-2 shrink-0 px-2" aria-label={`Réutiliser «${NBSP}${e.transcript}${NBSP}»`} onClick={() => onReuse(e.transcript)}>
                  <RotateCcw className="size-4" aria-hidden="true" />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Réflexion
// ---------------------------------------------------------------------------

function Thinking({ text }: { text: string | null }) {
  const reduced = usePrefersReducedMotion();
  return (
    <div className="flex flex-col items-center gap-5 py-10 text-center" aria-busy="true">
      {text && <UserBubble text={text} />}
      <div className="relative flex size-24 items-center justify-center">
        {!reduced && (
          <motion.span
            aria-hidden="true"
            className="absolute inset-0 rounded-full bg-[conic-gradient(from_0deg,var(--color-tomato),var(--color-saffron),var(--color-basil),var(--color-blueberry),var(--color-tomato))] opacity-80 blur-md"
            animate={{ rotate: 360 }}
            transition={{ duration: 3, repeat: Infinity, ease: 'linear' }}
          />
        )}
        <span className="relative flex size-20 items-center justify-center rounded-full bg-surface shadow-pop">
          <Sparkles className="size-8 text-tomato-ink" aria-hidden="true" />
        </span>
      </div>
      <div>
        <p className="font-display text-lg font-semibold text-ink">Kourses réfléchit…</p>
        <p className="mt-1 text-sm text-ink-soft">Je prépare les actions à vous faire valider.</p>
      </div>
      <div className="flex w-full max-w-sm flex-col gap-2" aria-hidden="true">
        {[0, 1].map((i) => (
          <div key={i} className="h-20 animate-pulse rounded-3xl bg-surface-2" style={{ animationDelay: `${i * 150}ms` }} />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Résultats
// ---------------------------------------------------------------------------

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-tomato-strong px-4 py-2.5 text-left text-[15px] leading-snug text-white shadow-glow">
        <span className="sr-only">Vous avez dit{NBSP}: </span>
        {text}
      </div>
    </div>
  );
}

function AssistantBubble({ children, tone = 'default' }: { children: string; tone?: 'default' | 'answer' }) {
  return (
    <div className="flex items-end gap-2">
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-tomato to-saffron text-white shadow-soft" aria-hidden="true">
        <Sparkles className="size-4" />
      </span>
      <div className={cn('max-w-[85%] rounded-3xl rounded-bl-lg px-4 py-2.5 text-[15px] leading-snug', tone === 'answer' ? 'bg-blueberry-soft text-blueberry-ink' : 'bg-surface-2 text-ink')}>
        <span className="sr-only">Kourses{NBSP}: </span>
        {children}
      </div>
    </div>
  );
}

function Results({ session, persons }: { session: VoiceSession; persons: PersonDto[] }) {
  const interp = session.interpretation;
  if (!interp) return null;
  const answers = session.answers.filter((a) => a.trim() !== interp.reply.trim());
  const pending = session.cards.filter((c) => !c.ignored && c.status !== 'done').length;
  return (
    <div className="flex flex-col gap-4 pb-2">
      <div className="flex flex-col gap-3">
        {interp.transcript && <UserBubble text={interp.transcript} />}
        {interp.reply && <AssistantBubble tone={session.cards.length ? 'default' : 'answer'}>{interp.reply}</AssistantBubble>}
        {answers.map((a, i) => (
          <AssistantBubble key={i} tone="answer">
            {a}
          </AssistantBubble>
        ))}
        {interp.source === 'fallback' && (
          <p className="self-start pl-10">
            <Badge tone="saffron" size="sm">
              Analyse simplifiée, sans assistant IA
            </Badge>
          </p>
        )}
      </div>

      {session.cards.length > 0 && (
        <section aria-label="Actions proposées">
          <div className="mb-2.5">
            <h3 className="font-display text-base font-semibold text-ink">{session.cards.length > 1 ? `${session.cards.length} actions proposées` : 'Action proposée'}</h3>
            {pending > 0 && !session.decided && <p className="mt-0.5 text-xs text-ink-soft">Vérifiez, modifiez si besoin, cochez « Ignorer » pour écarter une action, puis confirmez.</p>}
          </div>
          <ul className="flex flex-col gap-3">
            {session.cards.map((card) => (
              <ActionCard
                key={card.key}
                card={card}
                today={session.today}
                persons={persons}
                locked={session.running}
                swapPending={session.swapPending === card.key}
                onChange={(action) => session.setCardAction(card.key, action)}
                onToggleIgnore={(ignored) => session.setCardIgnored(card.key, ignored)}
                onRetry={() => void session.retry(card.key)}
                onChooseSwap={(i) => void session.chooseSwap(card.key, i)}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
