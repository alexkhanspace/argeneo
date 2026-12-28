import type { AllergenCode, DietFlag } from '@shared/api-types';
import { useReference } from '@/api/queries/reference';
import { cn } from '@/lib/cn';
import { ALLERGEN_FALLBACK, DIET_FLAG_FALLBACK } from '../constants';

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export interface AllergenPickerProps {
  allergens: AllergenCode[];
  dietFlags: DietFlag[];
  onAllergensChange: (v: AllergenCode[]) => void;
  onDietFlagsChange: (v: DietFlag[]) => void;
}

/** Les 14 allergènes réglementaires et les marqueurs de régime, en puces avec emoji. */
export function AllergenPicker({ allergens, dietFlags, onAllergensChange, onDietFlagsChange }: AllergenPickerProps) {
  const ref = useReference();
  const allAllergens = ref.data?.allergens ?? ALLERGEN_FALLBACK;
  const allFlags = ref.data?.dietFlags ?? DIET_FLAG_FALLBACK;

  return (
    <div className="space-y-4">
      <p className="rounded-2xl bg-blueberry-soft px-3.5 py-2.5 text-[13px] leading-snug text-blueberry-ink">
        Kourses ajoute aussi ceux qu’il repère dans les ingrédients (crème → lait, lardons → porc, pâtes → gluten…) pour protéger les allergiques.
      </p>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-ink">Allergènes</legend>
        <div className="flex flex-wrap gap-1.5">
          {allAllergens.map((a) => {
            const on = allergens.includes(a.code);
            return (
              <button
                key={a.code}
                type="button"
                aria-pressed={on}
                onClick={() => onAllergensChange(toggle(allergens, a.code))}
                className={cn(
                  "relative inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition-colors after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']",
                  on ? 'border-tomato/40 bg-tomato-soft text-tomato-ink' : 'border-line-strong bg-surface text-ink-soft hover:bg-surface-2',
                )}
              >
                <span aria-hidden="true">{a.emoji}</span>
                {a.label}
              </button>
            );
          })}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-ink">Contient</legend>
        <div className="flex flex-wrap gap-1.5">
          {allFlags.map((f) => {
            const on = dietFlags.includes(f.code);
            return (
              <button
                key={f.code}
                type="button"
                aria-pressed={on}
                onClick={() => onDietFlagsChange(toggle(dietFlags, f.code))}
                className={cn(
                  "relative inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition-colors after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']",
                  on ? 'border-aubergine/40 bg-aubergine-soft text-aubergine-ink' : 'border-line-strong bg-surface text-ink-soft hover:bg-surface-2',
                )}
              >
                <span aria-hidden="true">{f.emoji}</span>
                {f.label}
              </button>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}
