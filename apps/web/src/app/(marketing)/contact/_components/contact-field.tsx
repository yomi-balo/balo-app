import type { ContactField } from '@/lib/contact/contact-message-schema';

interface ContactFieldProps {
  readonly field: ContactField;
  readonly label: string;
  /** Muted suffix after the label, e.g. "(optional)". */
  readonly hint?: string;
  readonly error: string | undefined;
  readonly multiline?: boolean;
  readonly type?: 'text' | 'email';
  readonly autoComplete?: string;
  readonly placeholder?: string;
  readonly value: string;
  readonly onChange: (field: ContactField, value: string) => void;
}

/**
 * BAL-717 — one labelled form control for the contact form. The label is always visible (plain
 * `<label htmlFor>`, not a floating label — the reference styles these inputs directly), and a
 * failing field carries `aria-invalid` plus an `aria-describedby` line with the reason.
 */
export function ContactFieldControl({
  field,
  label,
  hint,
  error,
  multiline = false,
  type = 'text',
  autoComplete,
  placeholder,
  value,
  onChange,
}: Readonly<ContactFieldProps>): React.JSX.Element {
  const id = `contact-${field}`;
  const errorId = `${id}-error`;
  const shared = {
    id,
    name: field,
    value,
    placeholder,
    autoComplete,
    'aria-invalid': error === undefined ? undefined : true,
    'aria-describedby': error === undefined ? undefined : errorId,
    className: 'mk4-ct-input',
  } as const;

  return (
    <div className="mk4-ct-field">
      <label htmlFor={id} className="mk4-ct-label">
        {label}
        {hint === undefined ? null : <span className="mk4-ct-hint"> {hint}</span>}
      </label>
      {multiline ? (
        <textarea {...shared} onChange={(event) => onChange(field, event.target.value)} />
      ) : (
        <input {...shared} type={type} onChange={(event) => onChange(field, event.target.value)} />
      )}
      {error === undefined ? null : (
        <p id={errorId} className="mk4-ct-error">
          {error}
        </p>
      )}
    </div>
  );
}
