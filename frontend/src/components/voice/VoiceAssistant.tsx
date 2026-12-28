import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Mic, X } from 'lucide-react';
import { usePersons } from '@/api/queries/household';
import { Button, Sheet } from '@/components/ui';
import { cn } from '@/lib/cn';
import { plural } from '@/lib/format';
import { useIsDesktop, useLocalStorage, usePrefersReducedMotion } from '@/lib/hooks';
import { VoicePanel, type VoiceMode } from '@/features/voice/VoicePanel';
import { useVoicePageContext } from '@/features/voice/pageContext';
import { useVoiceSession } from '@/features/voice/useVoiceSession';

/**
 * Masque le bouton pendant un défilement vers le bas (il ne cache pas les boutons de la page
 * qui passent dessous) ; il réapparaît en remontant ou dès que le défilement s'arrête.
 */
function useHiddenWhileScrollingDown(): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let timer = 0;
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - last;
      last = y;
      if (dy > 6 && y > 80) setHidden(true);
      else if (dy < -6) setHidden(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHidden(false), 900);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(timer);
    };
  }, []);
  return hidden;
}

/**
 * Assistant vocal global (agent voice) — monté une seule fois dans AppShell, aucune prop.
 * Bouton micro flottant au-dessus de la barre d'onglets (raccourci clavier « M » sur ordinateur)
 * qui ouvre le panneau « Je vous écoute » : l'enregistrement démarre aussitôt (ou saisie au
 * clavier), Kourses propose des actions éditables, l'utilisateur confirme, puis les actions
 * sont exécutées une à une via l'API.
 *
 * Une page dotée d'une barre fixée en bas peut remonter le bouton :
 *   document.documentElement.style.setProperty('--voice-fab-lift', '72px')
 */
export function VoiceAssistant() {
  const session = useVoiceSession();
  const pageCtx = useVoicePageContext();
  const persons = usePersons();
  const isDesktop = useIsDesktop();
  const reducedMotion = usePrefersReducedMotion();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useLocalStorage<VoiceMode>('kourses:voice-mode', 'speak');
  const [text, setText] = useState('');
  const [autoStartToken, setAutoStartToken] = useState(0);
  const scrollHidden = useHiddenWhileScrollingDown();

  const openAssistant = useCallback(() => {
    setOpen(true);
    // Nouvelle écoute, sauf si des propositions attendent encore une décision.
    if (session.phase !== 'result' || session.decided) {
      if (session.phase === 'result') session.startOver();
      if (mode === 'speak') setAutoStartToken((t) => t + 1);
    }
  }, [mode, session]);

  // Raccourci « M » (hors champ de saisie et hors fenêtre déjà ouverte).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'm' && e.key !== 'M') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest('[role="textbox"], [contenteditable="true"]'))) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      openAssistant();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [openAssistant]);

  // Après un envoi réussi, le champ texte est vidé.
  useEffect(() => {
    if (session.phase === 'result') setText('');
  }, [session.phase]);

  const close = () => setOpen(false);
  const pendingCount = session.cards.filter((c) => !c.ignored && c.status !== 'done').length;
  const hasError = session.cards.some((c) => c.status === 'error');
  const allSettled = session.phase === 'result' && (session.decided || pendingCount === 0);

  const title = session.phase === 'result' ? 'Voici ce que j’ai compris' : session.phase === 'thinking' ? 'Un instant…' : 'Je vous écoute';
  const description =
    session.phase === 'input'
      ? 'Ce qui manque, une absence, une recette, une date limite, un repas pas cuisiné…'
      : session.phase === 'result' && pendingCount > 0 && !session.decided && session.cards.every((c) => c.status === 'idle')
        ? 'Rien n’est enregistré avant votre confirmation.'
        : undefined;

  const newCommand = () => {
    session.startOver();
    if (mode === 'speak') setAutoStartToken((t) => t + 1);
  };

  const footer =
    session.phase !== 'result' ? undefined : allSettled ? (
      <>
        <Button variant="ghost" onClick={close} className="flex-1 sm:flex-none">
          Fermer
        </Button>
        <Button leftIcon={<Mic />} onClick={newCommand} className="flex-1 sm:ml-auto sm:flex-none">
          Nouvelle commande
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" leftIcon={<X />} onClick={session.reject} disabled={session.running} className="flex-1 sm:flex-none">
          {session.cards.some((c) => c.status === 'done') ? 'Terminer' : 'Annuler'}
        </Button>
        <Button leftIcon={hasError ? undefined : <Check />} onClick={() => void session.confirmAll()} loading={session.running} disabled={pendingCount === 0} className="flex-1 sm:ml-auto sm:flex-none">
          {hasError ? 'Réessayer' : pendingCount > 1 ? `Tout confirmer (${pendingCount})` : 'Confirmer'}
        </Button>
      </>
    );

  return (
    <>
      <button
        type="button"
        onClick={openAssistant}
        aria-label={session.phase === 'result' && pendingCount > 0 && !session.decided ? `Parler à Kourses : ${pendingCount} ${plural(pendingCount, 'proposition attend', 'propositions attendent')} votre confirmation (raccourci : M)` : 'Parler à Kourses (raccourci : M)'}
        aria-keyshortcuts="M"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          'fixed right-4 z-50 inline-flex size-14 items-center justify-center rounded-full text-white outline-offset-4 select-none lg:right-8',
          'bg-[linear-gradient(140deg,#f47a5f_0%,var(--color-tomato-strong)_55%,#b8361f_100%)] shadow-[0_12px_28px_-10px_rgb(212_66_43/0.75),0_2px_6px_rgb(0_0_0/0.12)]',
          'transition-[transform,opacity] duration-200 hover:scale-105 active:scale-95 motion-reduce:transition-none',
          open && 'pointer-events-none scale-90 opacity-0',
          scrollHidden && !open && 'pointer-events-none translate-y-6 scale-90 opacity-0',
        )}
        style={{ bottom: 'calc(var(--app-bottom-offset) + var(--voice-fab-lift, 0px) + 1rem)' }}
      >
        {!reducedMotion && !open && (
          <>
            <motion.span
              aria-hidden="true"
              className="absolute inset-0 rounded-full bg-tomato/45"
              initial={{ scale: 1, opacity: 0.55 }}
              animate={{ scale: 1.6, opacity: 0 }}
              transition={{ duration: 2.4, repeat: Infinity, ease: 'easeOut' }}
            />
            <motion.span
              aria-hidden="true"
              className="absolute inset-0 rounded-full bg-saffron/40"
              initial={{ scale: 1, opacity: 0.45 }}
              animate={{ scale: 1.35, opacity: 0 }}
              transition={{ duration: 2.4, delay: 1.2, repeat: Infinity, ease: 'easeOut' }}
            />
          </>
        )}
        <span aria-hidden="true" className="absolute inset-[3px] rounded-full bg-[radial-gradient(circle_at_30%_25%,rgb(255_255_255/0.35),transparent_55%)]" />
        <Mic className="relative size-6" strokeWidth={2.3} aria-hidden="true" />
        {session.phase === 'result' && pendingCount > 0 && !session.decided && !open && (
          <span className="absolute -top-1 -right-1 inline-flex min-w-5 items-center justify-center rounded-full bg-ink px-1.5 text-[11px] leading-5 font-bold text-canvas tabular" aria-hidden="true">
            {pendingCount}
          </span>
        )}
      </button>

      <Sheet open={open} onClose={close} side={isDesktop ? 'right' : 'bottom'} width="lg" title={title} description={description} footer={footer} className={cn(!isDesktop && 'sm:max-w-xl')}>
        <VoicePanel
          session={session}
          pageCtx={pageCtx}
          persons={persons.data ?? []}
          mode={mode}
          onModeChange={setMode}
          autoStartToken={autoStartToken}
          text={text}
          onTextChange={setText}
        />
        {session.phase === 'result' && session.decided && pendingCount > 0 && (
          <p className="mt-2 text-center text-xs text-ink-soft">
            {pendingCount} {plural(pendingCount, 'action non effectuée', 'actions non effectuées')}.
          </p>
        )}
      </Sheet>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {session.announcement}
      </div>
    </>
  );
}
