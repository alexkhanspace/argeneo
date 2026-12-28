import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { AlertCircle, Keyboard, Mic, MicOff } from 'lucide-react';
import { errorMessage } from '@/api/client';
import { Button, Dialog, Field, TabPanel, Tabs, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useIsMobile, useLocalStorage } from '@/lib/hooks';
import { getRecordingSupport } from '@/lib/audio/useVoiceRecorder';
import { MicRecorder } from './MicRecorder';

/**
 * Fenêtre « Dicter ou écrire » réutilisable (recettes, placard/DLC…) — agent gemini.
 * L'utilisateur parle (micro → WAV 16 kHz mono, envoyé dès la fin de l'enregistrement) ou
 * tape un texte puis valide ; onSubmit reçoit l'un ou l'autre. Le parent fait l'appel API et
 * gère la suite (aperçu du résultat en `children`, fermeture). Une promesse rejetée affiche
 * son message dans la fenêtre ; le texte saisi est conservé pour corriger et renvoyer.
 *   <DictationDialog open={open} onClose={close} title="Ajouter au placard"
 *     hint="Dites les produits et leur date limite." examples={['Les yaourts périment le 5']}
 *     onSubmit={async (input) => setDraft(await parse.mutateAsync(input))} busy={parse.isPending}>
 *     {draft && <Apercu draft={draft} />}
 *   </DictationDialog>
 */
export interface DictationDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Consigne affichée sous le titre. */
  hint?: string;
  /** Exemples cliquables (remplissent le champ texte). */
  examples?: string[];
  onSubmit: (input: { audio?: Blob; text?: string }) => Promise<void>;
  busy?: boolean;
  /** Contenu additionnel (ex. aperçu du résultat). */
  children?: ReactNode;
}

type DictationMode = 'speak' | 'write';

/** Longueur maximale du texte saisi (caractères). */
const TEXT_MAX_LENGTH = 4000;

export function DictationDialog({ open, onClose, title, hint, examples, onSubmit, busy = false, children }: DictationDialogProps) {
  const tabsId = `dictee${useId().replace(/:/g, '')}`;
  const isMobile = useIsMobile();
  const [support] = useState(getRecordingSupport);
  const [preferredMode, setPreferredMode] = useLocalStorage<DictationMode>('kourses:dictation-mode', 'speak');
  const mode: DictationMode = support.supported && preferredMode !== 'write' ? 'speak' : 'write';

  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const micAreaRef = useRef<HTMLDivElement>(null);
  // Focus initial : le bouton micro en mode « Parler », sinon le champ texte (data-autofocus).
  const initialFocusRef = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return micAreaRef.current?.querySelector<HTMLElement>('button:not([disabled])') ?? null;
      },
    }),
    [],
  );

  // Chaque ouverture repart d'un formulaire vierge.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setText('');
      setError(null);
      setSubmitting(false);
    }
  }

  const isBusy = busy || submitting;
  const trimmed = text.trim();
  const usefulExamples = (examples ?? []).map((e) => e.trim()).filter(Boolean);

  const submit = async (input: { audio?: Blob; text?: string }) => {
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit(input);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const submitText = () => {
    if (!trimmed || isBusy) return;
    void submit({ text: trimmed });
  };

  const onTextKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submitText();
    }
  };

  const pickExample = (example: string) => {
    setText(example.slice(0, TEXT_MAX_LENGTH));
    setError(null);
    if (mode !== 'write') setPreferredMode('write');
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 30);
  };

  const examplesBlock =
    usefulExamples.length > 0 ? (
      <div className={cn(mode === 'speak' ? 'mt-3' : 'mt-5')}>
        <p className="mb-2 text-xs font-bold tracking-[0.06em] text-ink-soft uppercase">{mode === 'speak' ? 'Par exemple, dites\u00A0:' : 'Exemples'}</p>
        <ul className="flex flex-col gap-2">
          {usefulExamples.map((example) => (
            <li key={example}>
              <button
                type="button"
                onClick={() => pickExample(example)}
                disabled={isBusy}
                className="flex min-h-11 w-full items-center rounded-2xl border border-line bg-surface-2 px-4 py-2.5 text-left text-sm leading-snug text-ink transition-colors duration-150 hover:border-line-strong hover:bg-surface-3 disabled:opacity-50"
                aria-label={`Utiliser l’exemple\u00A0: ${example}`}
              >
                <span className="min-w-0">«&nbsp;{example}&nbsp;»</span>
              </button>
            </li>
          ))}
        </ul>
        {mode === 'speak' && <p className="mt-2 text-xs text-ink-soft">Choisissez un exemple pour l’adapter au clavier.</p>}
      </div>
    ) : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={hint}
      size="md"
      initialFocusRef={initialFocusRef}
      footer={
        mode === 'write' ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Annuler
            </Button>
            <Button onClick={submitText} disabled={!trimmed} loading={isBusy}>
              Valider
            </Button>
          </>
        ) : undefined
      }
    >
      <Tabs<DictationMode>
        id={tabsId}
        value={mode}
        onChange={setPreferredMode}
        aria-label="Mode de saisie"
        className="mb-5"
        items={[
          { value: 'speak', label: 'Parler', icon: support.supported ? <Mic /> : <MicOff />, disabled: !support.supported || (isBusy && mode !== 'speak') },
          { value: 'write', label: 'Écrire', icon: <Keyboard />, disabled: isBusy && mode !== 'write' },
        ]}
      />

      <TabPanel tabsId={tabsId} value="speak" active={mode === 'speak'} className="pt-1">
        <div ref={micAreaRef} className="flex justify-center">
          <MicRecorder onAudio={(wav) => submit({ audio: wav })} busy={isBusy} size="lg" />
        </div>
        {examplesBlock}
      </TabPanel>

      <TabPanel tabsId={tabsId} value="write" active={mode === 'write'}>
        {!support.supported && (
          <p className="mb-4 flex items-start gap-2 rounded-2xl bg-blueberry-soft px-4 py-3 text-sm text-blueberry-ink">
            <MicOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{support.message}</span>
          </p>
        )}
        <Field
          label="Votre texte"
          hint={isMobile ? undefined : 'Astuce\u00A0: Ctrl + Entrée pour valider.'}
          labelAside={text.length > TEXT_MAX_LENGTH * 0.8 ? <span className="tabular">{`${text.length.toLocaleString('fr-FR')} / ${TEXT_MAX_LENGTH.toLocaleString('fr-FR')}`}</span> : undefined}
        >
          <Textarea
            ref={textareaRef}
            data-autofocus
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={onTextKeyDown}
            maxLength={TEXT_MAX_LENGTH}
            rows={4}
            readOnly={isBusy}
            placeholder={usefulExamples[0] ? `Par exemple\u00A0: ${usefulExamples[0]}` : 'Tapez votre texte ici…'}
            enterKeyHint="enter"
          />
        </Field>
        {examplesBlock}
      </TabPanel>

      {error && (
        <p role="alert" className="mt-5 flex items-start gap-2 rounded-2xl bg-danger-soft px-4 py-3 text-sm font-medium text-danger-ink">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {children !== undefined && children !== null && children !== false && <div className="mt-5">{children}</div>}
    </Dialog>
  );
}
