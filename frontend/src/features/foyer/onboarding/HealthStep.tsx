import { useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import type { PersonDto } from '@shared/api-types';
import { errorMessage } from '@/api/client';
import { useUpdatePerson } from '@/api/queries/household';
import { useReference } from '@/api/queries/reference';
import { PersonAvatar } from '@/components/persons/PersonAvatar';
import { Button, Card, Field, Input, Skeleton, Tabs } from '@/components/ui';
import { ChipGroup } from '../ChipGroup';
import { diffInput, draftToInput, otherAllergyOf, withOtherAllergy, type PersonDraft } from '../personDraft';
import { StepFooter, StepHeader } from './WizardShell';

const FORM_ID = 'onboarding-health';

export interface HealthStepProps {
  step: number;
  total: number;
  drafts: PersonDraft[];
  onDraftsChange: (drafts: PersonDraft[]) => void;
  saved: PersonDto[];
  onBack: () => void;
  onNext: () => void;
}

/** Étape « Allergies et régimes » : puces par personne (exclusions strictes pour l'assistant). */
export function HealthStep({ step, total, drafts, onDraftsChange, saved, onBack, onNext }: HealthStepProps) {
  const ref = useReference();
  const update = useUpdatePerson();
  const [current, setCurrent] = useState(0);
  const [others, setOthers] = useState<string[]>(() => drafts.map((d) => otherAllergyOf(d.notes)));
  const [saving, setSaving] = useState(false);
  const index = Math.min(current, drafts.length - 1);
  const d = drafts[index];

  const patch = (i: number, p: Partial<PersonDraft>) => onDraftsChange(drafts.map((x, k) => (k === i ? { ...x, ...p } : x)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const next = drafts.map((x, i) => ({ ...x, notes: withOtherAllergy(x.notes, others[i] ?? '') }));
      onDraftsChange(next);
      for (const x of next) {
        const existing = x.id ? saved.find((p) => p.id === x.id) : undefined;
        if (!existing) continue;
        const full = diffInput(existing, draftToInput(x));
        const body = { allergens: full.allergens, diets: full.diets, notes: full.notes };
        const clean = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined));
        if (Object.keys(clean).length) await update.mutateAsync({ id: existing.id, patch: clean });
      }
      onNext();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (!d) return null;
  const count = (x: PersonDraft, i: number) => x.allergens.length + x.diets.length + (others[i]?.trim() ? 1 : 0);

  return (
    <>
      <StepHeader
        step={step}
        total={total}
        emoji="🥜"
        title="Allergies et régimes"
        description="Les allergies sont des exclusions strictes : aucune recette ni aucun produit concerné ne sera proposé. Rien à signaler ? Passez simplement à la suite."
      />
      <form id={FORM_ID} onSubmit={(e) => void submit(e)} noValidate>
        {drafts.length > 1 && (
          <Tabs
            id="sante"
            variant="pills"
            aria-label="Personne"
            value={String(index)}
            onChange={(v) => setCurrent(Number(v))}
            className="mb-4 -mx-1 px-1 pb-1"
            items={drafts.map((x, i) => ({
              value: String(i),
              label: x.name || `Personne ${i + 1}`,
              icon: <PersonAvatar person={{ name: x.name || '?', avatar: x.avatar, color: x.color }} size="xs" />,
              count: count(x, i) || undefined,
            }))}
          />
        )}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={index}
            role={drafts.length > 1 ? 'tabpanel' : undefined}
            id={drafts.length > 1 ? `sante-panel-${index}` : undefined}
            aria-labelledby={drafts.length > 1 ? `sante-tab-${index}` : undefined}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <Card className="flex flex-col gap-6">
              <div className="flex items-center gap-3">
                <PersonAvatar person={{ name: d.name, avatar: d.avatar, color: d.color }} size="lg" />
                <div className="min-w-0">
                  <p className="truncate font-display text-xl font-semibold text-ink">{d.name}</p>
                  <p className="text-[13px] text-ink-soft">
                    {count(d, index) ? `${count(d, index)} restriction${count(d, index) > 1 ? 's' : ''} indiquée${count(d, index) > 1 ? 's' : ''}` : 'Aucune restriction pour l’instant'}
                  </p>
                </div>
              </div>

              <div>
                <h2 className="mb-1 flex items-center gap-2 text-[15px] font-bold text-ink">
                  <ShieldAlert className="size-[18px] text-danger-ink" aria-hidden="true" />
                  Allergies (14 allergènes réglementaires)
                </h2>
                <p className="mb-3 text-[13px] text-ink-soft">Touchez pour sélectionner.</p>
                {ref.data ? (
                  <ChipGroup
                    aria-label={`Allergies de ${d.name}`}
                    size="sm"
                    tone="tomato"
                    value={d.allergens}
                    onChange={(v) => patch(index, { allergens: v })}
                    options={ref.data.allergens.map((a) => ({ value: a.code, label: a.label, emoji: a.emoji }))}
                  />
                ) : (
                  <Skeleton className="h-28 w-full" />
                )}
              </div>

              <Field label="Autre allergie ou intolérance" optional hint="Ex. kiwi, fraise, piment : l’assistant en tiendra compte.">
                <Input
                  value={others[index] ?? ''}
                  onChange={(e) => {
                    const value = e.target.value;
                    setOthers((o) => {
                      const next = [...o];
                      next[index] = value;
                      return next;
                    });
                  }}
                  maxLength={120}
                  placeholder="Kiwi…"
                  autoComplete="off"
                />
              </Field>

              <div>
                <h2 className="mb-3 text-[15px] font-bold text-ink">
                  <span aria-hidden="true">🥗 </span>Régime alimentaire
                </h2>
                {ref.data ? (
                  <ChipGroup
                    aria-label={`Régimes de ${d.name}`}
                    size="sm"
                    tone="basil"
                    value={d.diets}
                    onChange={(v) => patch(index, { diets: v })}
                    options={ref.data.diets.map((x) => ({ value: x.code, label: x.label, emoji: x.emoji }))}
                  />
                ) : (
                  <Skeleton className="h-16 w-full" />
                )}
              </div>

              {index < drafts.length - 1 && (
                <div className="flex justify-end">
                  <Button variant="soft" size="sm" rightIcon={<ArrowRight />} onClick={() => setCurrent(index + 1)}>
                    Au tour de {drafts[index + 1].name || `la personne ${index + 2}`}
                  </Button>
                </div>
              )}
            </Card>
          </motion.div>
        </AnimatePresence>
      </form>
      <StepFooter formId={FORM_ID} onBack={onBack} loading={saving} />
    </>
  );
}
