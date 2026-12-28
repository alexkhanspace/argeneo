import { createContext, useContext, useId, type ComponentProps, type ReactNode } from 'react';
import { AlertCircle, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';

interface FieldContextValue {
  id: string;
  describedBy?: string;
  invalid: boolean;
  required?: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

/** Identifiants fournis par un <Field> parent (id, aria-describedby, aria-invalid). */
export function useFieldControl(props: { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: ComponentProps<'input'>['aria-invalid']; required?: boolean }) {
  const ctx = useContext(FieldContext);
  return {
    id: props.id ?? ctx?.id,
    'aria-describedby': cn(ctx?.describedBy, props['aria-describedby']) || undefined,
    'aria-invalid': props['aria-invalid'] ?? (ctx?.invalid ? true : undefined),
    required: props.required ?? ctx?.required,
  };
}

export interface FieldProps {
  label: ReactNode;
  /** Texte d'aide sous le champ. */
  hint?: ReactNode;
  /** Message d'erreur (remplace l'aide, passe le champ en rouge). */
  error?: ReactNode;
  required?: boolean;
  /** Mention « facultatif » à côté du libellé. */
  optional?: boolean;
  /** id du contrôle (sinon généré et transmis automatiquement à Input/Textarea/Select). */
  htmlFor?: string;
  /** Élément à droite du libellé (lien, compteur). */
  labelAside?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * Libellé + contrôle + aide/erreur, câblage ARIA automatique :
 *   <Field label="Budget de la semaine" hint="En euros" error={errors.budget}>
 *     <Input type="number" value={…} onChange={…} />
 *   </Field>
 */
export function Field({ label, hint, error, required, optional, htmlFor, labelAside, className, children }: FieldProps) {
  const autoId = useId();
  const id = htmlFor ?? `f${autoId.replace(/:/g, '')}`;
  const hintId = hint && !error ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <FieldContext.Provider value={{ id, describedBy: errorId ?? hintId, invalid: !!error, required }}>
      <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={id} className="text-sm font-semibold text-ink">
            {label}
            {required && (
              <span className="ml-0.5 text-tomato-ink" aria-hidden="true">
                *
              </span>
            )}
            {optional && <span className="ml-1.5 text-xs font-medium text-ink-soft">facultatif</span>}
          </label>
          {labelAside && <div className="text-xs text-ink-soft">{labelAside}</div>}
        </div>
        {children}
        {error ? (
          <p id={errorId} role="alert" className="flex items-start gap-1.5 text-[13px] font-medium text-danger-ink">
            <AlertCircle className="mt-px size-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : hint ? (
          <p id={hintId} className="text-[13px] text-ink-soft">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

const CONTROL =
  'w-full min-w-0 rounded-2xl border border-line-strong bg-surface text-[16px] text-ink shadow-[inset_0_1px_2px_rgb(74_46_24/0.04)] ' +
  'transition-[border-color,box-shadow,background-color] duration-150 placeholder:text-ink-faint ' +
  'hover:border-ink-faint/60 focus:border-tomato focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-tomato)_18%,transparent)] focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:opacity-60 ' +
  'aria-[invalid=true]:border-danger aria-[invalid=true]:focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-danger)_18%,transparent)]';

export interface InputProps extends ComponentProps<'input'> {
  /** Icône à gauche (lucide). */
  leftIcon?: ReactNode;
  /** Élément à droite (unité « € », bouton…). */
  rightSlot?: ReactNode;
  inputSize?: 'md' | 'lg';
}

/** Champ texte (16 px : pas de zoom iOS). Se câble tout seul dans un <Field>. */
export function Input({ leftIcon, rightSlot, inputSize = 'md', className, ...props }: InputProps) {
  const a11y = useFieldControl(props);
  const input = (
    <input
      {...props}
      {...a11y}
      className={cn(CONTROL, inputSize === 'lg' ? 'h-13 px-4.5' : 'h-12 px-4', leftIcon && 'pl-11', rightSlot && 'pr-12', !leftIcon && !rightSlot && className)}
    />
  );
  if (!leftIcon && !rightSlot) return input;
  return (
    <div className={cn('relative flex items-center', className)}>
      {leftIcon && <span className="pointer-events-none absolute left-4 inline-flex text-ink-faint [&_svg]:size-[18px]">{leftIcon}</span>}
      {input}
      {rightSlot && <span className="absolute right-2 inline-flex items-center text-sm font-semibold text-ink-soft">{rightSlot}</span>}
    </div>
  );
}

export interface TextareaProps extends ComponentProps<'textarea'> {
  /** Ajuste la hauteur au contenu (CSS field-sizing). */
  autoGrow?: boolean;
}

export function Textarea({ autoGrow = true, className, rows = 3, ...props }: TextareaProps) {
  const a11y = useFieldControl(props);
  return (
    <textarea
      rows={rows}
      {...props}
      {...a11y}
      className={cn(CONTROL, 'min-h-24 resize-y px-4 py-3 leading-relaxed', autoGrow && '[field-sizing:content] max-h-[50vh]', className)}
    />
  );
}

export interface SelectProps extends ComponentProps<'select'> {
  /** Options simples (sinon passer des <option> en enfants). */
  options?: { value: string; label: string; disabled?: boolean }[];
  placeholder?: string;
}

/** Liste déroulante native stylée. */
export function Select({ options, placeholder, className, children, ...props }: SelectProps) {
  const a11y = useFieldControl(props);
  return (
    <div className={cn('relative', className)}>
      <select {...props} {...a11y} className={cn(CONTROL, 'h-12 appearance-none pr-11 pl-4')}>
        {placeholder !== undefined && (
          <option value="" disabled={props.required}>
            {placeholder}
          </option>
        )}
        {options?.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-4 size-[18px] -translate-y-1/2 text-ink-soft" aria-hidden="true" />
    </div>
  );
}
