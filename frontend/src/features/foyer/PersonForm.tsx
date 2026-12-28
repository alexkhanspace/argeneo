import { useId, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import type { ActivityLevel, Goal, PersonDto } from '@shared/api-types';
import { useReference } from '@/api/queries/reference';
import { Field, Input, Skeleton, Switch, TagInput, Textarea } from '@/components/ui';
import { formatKcal } from '@/lib/format';
import { cn } from '@/lib/cn';
import { AvatarPicker } from './AvatarPicker';
import { FieldGroup } from './FieldGroup';
import { ChipGroup } from './ChipGroup';
import { LIMITS } from './constants';
import { SexPicker } from './SexPicker';
import { ageFromYearText, ageLabel, currentYear, isChild, portionLabel, type DraftErrors, type PersonDraft } from './personDraft';
import { RadioCards } from './RadioCards';

const LIKE_SUGGESTIONS = ['Pâtes', 'Pizza', 'Poulet', 'Fromage', 'Soupe', 'Riz', 'Poisson', 'Gratin', 'Chocolat', 'Fruits'];
const DISLIKE_SUGGESTIONS = ['Champignons', 'Épinards', 'Poivron', 'Oignon', 'Coriandre', 'Abats', 'Choux', 'Olives', 'Piment', 'Céleri'];

function FormSection({ title, emoji, description, children, className }: { title: string; emoji: string; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <fieldset className={cn('min-w-0 border-t border-line/80 pt-5 first:border-t-0 first:pt-0', className)}>
      <legend className="float-left mb-1 flex w-full items-center gap-2 font-display text-lg font-semibold text-ink">
        <span aria-hidden="true">{emoji}</span>
        {title}
      </legend>
      <div className="clear-both">
        {description && <p className="mb-3 text-[13px] text-ink-soft">{description}</p>}
        <div className="flex flex-col gap-4">{children}</div>
      </div>
    </fieldset>
  );
}

export interface PersonFormProps {
  draft: PersonDraft;
  onChange: (patch: Partial<PersonDraft>) => void;
  errors: DraftErrors;
  /** Personne enregistrée (besoins calculés par le serveur). */
  saved?: PersonDto;
}

/** Formulaire complet d'une personne (identité, profil, activité, allergies, régimes, goûts, notes). */
export function PersonForm({ draft, onChange, errors, saved }: PersonFormProps) {
  const ref = useReference();
  const age = ageFromYearText(draft.birthYear);
  const child = isChild(age);
  const thisYear = currentYear();
  const uid = `p${useId().replace(/:/g, '')}`;

  return (
    <div className="flex flex-col gap-6">
      <FormSection title="Identité" emoji="🪪">
        <Field label="Prénom" required error={errors.name}>
          <Input
            value={draft.name}
            onChange={(e) => onChange({ name: e.target.value })}
            maxLength={LIMITS.nameMax}
            autoComplete="off"
            autoCapitalize="words"
            placeholder="Léa"
            data-autofocus
          />
        </Field>
        <AvatarPicker name={draft.name} avatar={draft.avatar} color={draft.color} onChange={onChange} collapsible />
      </FormSection>

      <FormSection
        title="Profil"
        emoji="📏"
        description="Sert à estimer les besoins et les portions (formule de Mifflin-St Jeor pour les adultes, repères par âge pour les enfants). Ces données restent sur votre serveur."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Année de naissance" optional error={errors.birthYear} hint={age !== null ? ageLabel(age) : 'Ex. 2017'}>
            <Input
              inputMode="numeric"
              value={draft.birthYear}
              onChange={(e) => onChange({ birthYear: e.target.value.replace(/[^\d]/g, '').slice(0, 4) })}
              placeholder={String(thisYear - 35)}
              autoComplete="off"
            />
          </Field>
          <FieldGroup label="Sexe" optional hint={draft.sex ? 'Touchez à nouveau pour ne pas préciser.' : undefined}>
            <SexPicker value={draft.sex} onChange={(sex) => onChange({ sex })} />
          </FieldGroup>
          <Field label="Poids" optional error={errors.weightKg}>
            <Input
              inputMode="decimal"
              value={draft.weightKg}
              onChange={(e) => onChange({ weightKg: e.target.value.replace(/[^\d.,]/g, '').slice(0, 6) })}
              placeholder={child ? '28' : '70'}
              rightSlot={<span className="px-2">kg</span>}
              autoComplete="off"
            />
          </Field>
          <Field label="Taille" optional error={errors.heightCm}>
            <Input
              inputMode="numeric"
              value={draft.heightCm}
              onChange={(e) => onChange({ heightCm: e.target.value.replace(/[^\d]/g, '').slice(0, 3) })}
              placeholder={child ? '130' : '170'}
              rightSlot={<span className="px-2">cm</span>}
              autoComplete="off"
            />
          </Field>
        </div>
        {saved && (
          <div className="flex items-start gap-2.5 rounded-2xl bg-blueberry-soft px-3.5 py-3 text-[13px] text-blueberry-ink">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              Besoins estimés actuels : <strong className="tabular">{formatKcal(saved.kcalPerDay)}</strong> par jour, portion{' '}
              <strong className="tabular">{portionLabel(saved.portionFactor)}</strong>
              {saved.bmi !== null && (
                <>
                  , IMC <strong className="tabular">{String(saved.bmi).replace('.', ',')}</strong>
                </>
              )}
              . Recalculés à l’enregistrement.
            </p>
          </div>
        )}
      </FormSection>

      <FormSection title="Activité et objectif" emoji="🏃">
        {ref.data ? (
          <RadioCards<ActivityLevel>
            aria-label="Niveau d’activité"
            size="sm"
            className="sm:grid-cols-2"
            value={draft.activityLevel}
            onChange={(v) => onChange({ activityLevel: v })}
            options={ref.data.activityLevels.map((a) => ({ value: a.code, label: a.label, emoji: a.emoji, description: a.description }))}
          />
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
        <Field label="Sport pratiqué" optional hint="Ex. « foot le mercredi et le samedi », « natation 2 fois par semaine »." error={errors.sportNotes}>
          <Input value={draft.sportNotes} onChange={(e) => onChange({ sportNotes: e.target.value })} maxLength={LIMITS.sportMax} placeholder="Foot le mercredi" />
        </Field>
        <FieldGroup label="Objectif" hint={child ? 'Pour les moins de 18 ans, les repères par âge s’appliquent : l’objectif n’est pas pris en compte.' : undefined}>
          {ref.data ? (
            <RadioCards<Goal>
              aria-label="Objectif"
              size="sm"
              className="sm:grid-cols-3"
              value={draft.goal}
              onChange={(v) => onChange({ goal: v })}
              options={ref.data.goals.map((g) => ({ value: g.code, label: g.label, emoji: g.emoji, disabled: child && g.code !== 'maintain' && draft.goal !== g.code }))}
            />
          ) : (
            <Skeleton className="h-14 w-full" />
          )}
        </FieldGroup>
      </FormSection>

      <FormSection title="Allergies" emoji="⚠️" description="Exclusion stricte : aucune recette ni aucun produit contenant ces allergènes ne sera proposé.">
        {ref.data ? (
          <ChipGroup
            aria-label="Allergènes"
            size="sm"
            tone="tomato"
            value={draft.allergens}
            onChange={(v) => onChange({ allergens: v })}
            options={ref.data.allergens.map((a) => ({ value: a.code, label: a.label, emoji: a.emoji }))}
          />
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
      </FormSection>

      <FormSection title="Régimes" emoji="🥗">
        {ref.data ? (
          <ChipGroup
            aria-label="Régimes"
            size="sm"
            tone="basil"
            value={draft.diets}
            onChange={(v) => onChange({ diets: v })}
            options={ref.data.diets.map((d) => ({ value: d.code, label: d.label, emoji: d.emoji }))}
          />
        ) : (
          <Skeleton className="h-16 w-full" />
        )}
      </FormSection>

      <FormSection title="Goûts" emoji="😋" description="Préférences douces : l’assistant favorise ce qui est aimé et évite le reste, sans exclusion stricte.">
        <Field label="Adore" htmlFor={`${uid}-likes`}>
          <TagInput
            id={`${uid}-likes`}
            aria-label="Adore"
            value={draft.likes}
            onChange={(v) => onChange({ likes: v })}
            tone="basil"
            tagIcon="👍"
            maxTags={LIMITS.prefMax}
            placeholder="Pâtes, crêpes…"
            suggestions={LIKE_SUGGESTIONS}
          />
        </Field>
        <Field label="N’aime pas" htmlFor={`${uid}-dislikes`}>
          <TagInput
            id={`${uid}-dislikes`}
            aria-label="N’aime pas"
            value={draft.dislikes}
            onChange={(v) => onChange({ dislikes: v })}
            tone="tomato"
            tagIcon="👎"
            maxTags={LIMITS.prefMax}
            placeholder="Champignons, épinards…"
            suggestions={DISLIKE_SUGGESTIONS}
          />
        </Field>
      </FormSection>

      <FormSection title="Notes" emoji="📝">
        <Field label="Notes" optional error={errors.notes} labelAside={`${draft.notes.length} / ${LIMITS.notesMax}`}>
          <Textarea
            value={draft.notes}
            onChange={(e) => onChange({ notes: e.target.value })}
            maxLength={LIMITS.notesMax}
            placeholder="Ex. « mange léger le soir », « déjeune à la cantine en semaine »"
            rows={3}
          />
        </Field>
        <Switch
          checked={draft.isActive}
          onChange={(v) => onChange({ isActive: v })}
          label="Participe aux repas"
          description="Désactivée, la personne n’est plus comptée dans les menus ni dans le budget conseillé ; son historique est conservé."
        />
      </FormSection>
    </div>
  );
}
