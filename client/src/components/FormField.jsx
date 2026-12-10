import { useId } from 'react';

/** Labelled input with its server/client error underneath (linked for screen readers). */
export default function FormField({ label, error, hint, as = 'input', children, ...inputProps }) {
  const id = useId();
  const describedBy = [error ? `${id}-err` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;
  const Control = as;
  return (
    <div className={`field${error ? ' field--error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children ? (
        <Control id={id} aria-invalid={Boolean(error)} aria-describedby={describedBy} {...inputProps}>
          {children}
        </Control>
      ) : (
        <Control id={id} aria-invalid={Boolean(error)} aria-describedby={describedBy} {...inputProps} />
      )}
      {hint && !error && (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field__error" id={`${id}-err`}>
          {error}
        </p>
      )}
    </div>
  );
}
