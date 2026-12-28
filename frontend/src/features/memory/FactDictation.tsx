import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import { Check, Info, Trash2 } from 'lucide-react';
import type { MemoryCategory, MemoryFactDto, PersonDto, Uuid, VoiceAction } from '@shared/api-types';
import { ApiError, errorMessage } from '@/api/client';
import { useCreateFact } from '@/api/queries/memory';
import { useVoiceConfirm, useVoiceInterpret } from '@/api/queries/voice';
import { DictationDialog } from '@/components/voice/DictationDialog';
import { Button, Dialog, IconButton, Select, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NBSP, plural, todayIso } from '@/lib/format';
import { CategoryBubble } from './FactItem';
import { CATEGORIES, FACT_TEXT_MAX, FACT_TEXT_MIN } from './meta';

/** Exemples proposés dans la fenêtre de dictée. */
export const MEMORY_DICTATION_EXAMPLES = ['Retiens que Léa ne mange pas de champignons', 'Le vendredi soir, c’est pizza maison', 'On n’a pas de micro-ondes, mais un robot cuiseur'];

interface DraftRow {
  key: string;
  text: string;
  personId: Uuid | null;
  /** null = catégorie devinée par le serveur. */
  category: MemoryCategory | null;
  /** Erreur du serveur pour cette ligne (doublon…). */
  error?: string;
}

type AddMemoryAction = Extract<VoiceAction, { type: 'add_memory_fact' }>;

let rowSeq = 0;
const newKey = () => `m${++rowSeq}`;

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Retire la formule d'appel (« retiens que… ») d'un texte tapé quand l'analyse n'a rien trouvé. */
function stripLeadIn(text: string): string {
  const t = clean(text).replace(/^(?:retiens|retenez|note|notez|n['’]oublie pas|souviens[- ]toi)\s*(?:bien\s*)?(?:que|qu['’]|:)\s*/i, '');
  return t ? t.charAt(0).toLocaleUpperCase('fr-FR') + t.slice(1) : t;
}

export interface FactDictationProps {
  open: boolean;
  onClose: () => void;
  persons: PersonDto[];
}

/**
 * Dicter (ou écrire) des faits : POST /voice/interpret (page « memory ») → actions « add_memory_fact »
 * relues et modifiables (texte, personne, catégorie) → POST /memory/facts (source « voice ») pour chacune,
 * puis POST /voice/confirm. Sans action reconnue, la transcription devient le texte du fait.
 */
export function FactDictation({ open, onClose, persons }: FactDictationProps) {
  const interpret = useVoiceInterpret();
  const confirm = useVoiceConfirm();
  const create = useCreateFact();

  const [phase, setPhase] = useState<'dictate' | 'review'>('dictate');
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [meta, setMeta] = useState<{ voiceLogId: string; transcript: string; spoken: boolean } | null>(null);
  /** La commande vocale a déjà été journalisée (confirmée) : ne plus la confirmer ni la refuser. */
  const [logged, setLogged] = useState(false);
  const [saving, setSaving] = useState(false);

  // Chaque ouverture repart de la dictée.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPhase('dictate');
      setRows([]);
      setMeta(null);
      setLogged(false);
      setSaving(false);
    }
  }

  const activePersons = persons.filter((p) => p.isActive);
  const knownPerson = (id: Uuid | null | undefined) => (id && persons.some((p) => p.id === id) ? id : null);

  const onSubmit = async (input: { audio?: Blob; text?: string }) => {
    const res = await interpret.mutateAsync({ ...input, context: { page: 'memory', today: todayIso() } });
    const facts = res.actions.filter((a): a is AddMemoryAction => a.type === 'add_memory_fact');
    let drafts: DraftRow[] = facts
      .map((a) => ({ key: newKey(), text: clean(a.text).slice(0, FACT_TEXT_MAX), personId: knownPerson(a.personId), category: a.category }))
      .filter((d) => d.text.length >= FACT_TEXT_MIN);
    if (!drafts.length) {
      const fallback = stripLeadIn(input.text ?? res.transcript ?? '').slice(0, FACT_TEXT_MAX);
      if (fallback.length < FACT_TEXT_MIN) {
        void confirm.mutateAsync({ voiceLogId: res.voiceLogId, status: 'rejected' }).catch(() => undefined);
        throw new Error('Je n’ai rien entendu à retenir. Essayez par exemple\u00A0: «\u00A0Léa ne mange pas de champignons\u00A0».');
      }
      drafts = [{ key: newKey(), text: fallback, personId: null, category: null }];
    }
    setRows(drafts);
    setMeta({ voiceLogId: res.voiceLogId, transcript: res.transcript, spoken: !!input.audio });
    setLogged(false);
    setPhase('review');
  };

  /** Fermeture sans enregistrer : la commande vocale est journalisée comme refusée. */
  const cancel = () => {
    if (saving) return;
    if (meta && !logged) void confirm.mutateAsync({ voiceLogId: meta.voiceLogId, status: 'rejected' }).catch(() => undefined);
    onClose();
  };

  const patchRow = (key: string, patch: Partial<DraftRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, error: undefined } : r)));
  const removeRow = (key: string) => setRows((rs) => rs.filter((r) => r.key !== key));

  const invalid = rows.some((r) => clean(r.text).length < FACT_TEXT_MIN || clean(r.text).length > FACT_TEXT_MAX);

  const save = async () => {
    if (!rows.length || invalid) return;
    setSaving(true);
    const saved: MemoryFactDto[] = [];
    const failed: DraftRow[] = [];
    for (const r of rows) {
      try {
        saved.push(
          await create.mutateAsync({
            text: clean(r.text),
            personId: r.personId,
            ...(r.category ? { category: r.category } : {}),
            source: meta?.spoken ? 'voice' : 'user',
          }),
        );
      } catch (err) {
        failed.push({ ...r, error: err instanceof ApiError ? err.message : errorMessage(err) });
      }
    }
    if (saved.length) {
      const actions: VoiceAction[] = saved.map((f) => ({ type: 'add_memory_fact', text: f.text, personId: f.personId, category: f.category }));
      if (meta && !logged) {
        setLogged(true);
        void confirm.mutateAsync({ voiceLogId: meta.voiceLogId, status: 'confirmed', actions }).catch(() => undefined);
      }
      toast.success(saved.length > 1 ? `${saved.length}${NBSP}faits retenus` : 'C’est noté\u00A0: Kourses s’en souviendra.');
    }
    setSaving(false);
    if (failed.length) {
      // Les lignes refusées (doublon…) restent affichées avec leur message, pour corriger ou retirer.
      setRows(failed);
      return;
    }
    onClose();
  };

  return (
    <>
      <DictationDialog
        open={open && phase === 'dictate'}
        onClose={onClose}
        title="Dicter un fait"
        hint="Dites ce que Kourses doit retenir&nbsp;: goûts, allergies, habitudes, matériel de cuisine…"
        examples={MEMORY_DICTATION_EXAMPLES}
        onSubmit={onSubmit}
        busy={interpret.isPending}
      />
      <Dialog
        open={open && phase === 'review'}
        onClose={cancel}
        dismissible={!saving}
        title={rows.length > 1 ? `${rows.length}${NBSP}faits à retenir` : 'Fait à retenir'}
        description="Relisez et corrigez si besoin avant d’enregistrer."
        emoji="🧠"
        footer={
          <>
            <Button variant="ghost" onClick={cancel} disabled={saving}>
              Annuler
            </Button>
            <Button leftIcon={<Check />} onClick={() => void save()} loading={saving} disabled={!rows.length || invalid}>
              {rows.length > 1 ? `Retenir les ${rows.length}` : 'Retenir'}
            </Button>
          </>
        }
      >
        {meta?.transcript && meta.spoken && (
          <p className="mb-4 flex items-start gap-2 rounded-2xl bg-surface-2 px-4 py-3 text-sm text-ink-soft">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Entendu&nbsp;: «&nbsp;<span className="text-ink">{meta.transcript}</span>&nbsp;»
            </span>
          </p>
        )}
        <ul className="flex flex-col gap-3">
          <AnimatePresence initial={false}>
            {rows.map((r, i) => {
              const len = clean(r.text).length;
              const rowError = r.error ?? (len < FACT_TEXT_MIN ? `${FACT_TEXT_MIN}${NBSP}caractères minimum.` : len > FACT_TEXT_MAX ? `${FACT_TEXT_MAX}${NBSP}caractères maximum.` : null);
              return (
                <motion.li
                  key={r.key}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0 }}
                  className={cn('rounded-3xl border bg-surface p-3.5', rowError ? 'border-danger/40' : 'border-line/80')}
                >
                  <div className="flex items-start gap-3">
                    <CategoryBubble category={r.category ?? 'preference'} className={cn('mt-1', r.category === null && 'opacity-60')} />
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`${r.key}-text`} className="sr-only">
                        Texte du fait {i + 1}
                      </label>
                      <Textarea
                        id={`${r.key}-text`}
                        value={r.text}
                        rows={2}
                        maxLength={FACT_TEXT_MAX + 40}
                        onChange={(e) => patchRow(r.key, { text: e.target.value })}
                        aria-invalid={rowError ? true : undefined}
                        aria-describedby={rowError ? `${r.key}-error` : undefined}
                        className="min-h-0"
                        readOnly={saving}
                      />
                      {rowError && (
                        <p id={`${r.key}-error`} role="alert" className="mt-1.5 text-[13px] font-medium text-danger-ink">
                          {rowError}
                        </p>
                      )}
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor={`${r.key}-person`} className="sr-only">
                            Personne concernée
                          </label>
                          <Select
                            id={`${r.key}-person`}
                            value={r.personId ?? ''}
                            onChange={(e) => patchRow(r.key, { personId: e.target.value || null })}
                            disabled={saving}
                            options={[{ value: '', label: '🏠 Tout le foyer' }, ...activePersons.map((p) => ({ value: p.id, label: `${p.avatar ?? '👤'} ${p.name}` }))]}
                          />
                        </div>
                        <div>
                          <label htmlFor={`${r.key}-cat`} className="sr-only">
                            Catégorie
                          </label>
                          <Select
                            id={`${r.key}-cat`}
                            value={r.category ?? ''}
                            onChange={(e) => patchRow(r.key, { category: (e.target.value || null) as MemoryCategory | null })}
                            disabled={saving}
                            options={[{ value: '', label: '✨ Automatique' }, ...CATEGORIES.map((c) => ({ value: c.value, label: `${c.emoji} ${c.label}` }))]}
                          />
                        </div>
                      </div>
                    </div>
                    {rows.length > 1 && <IconButton aria-label={`Retirer le fait ${i + 1}`} icon={<Trash2 />} size="sm" variant="danger" onClick={() => removeRow(r.key)} disabled={saving} />}
                  </div>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
        {rows.length > 1 && (
          <p className="mt-3 text-xs text-ink-soft">
            {rows.length}
            {NBSP}
            {plural(rows.length, 'fait')} : chacun est enregistré séparément.
          </p>
        )}
      </Dialog>
    </>
  );
}
