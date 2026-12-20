import type { InputHTMLAttributes, ReactNode } from 'react';

type FormFieldProps = {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  children: ReactNode;
};

export function FormField({
  label,
  htmlFor,
  error,
  hint,
  children,
}: FormFieldProps) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-text">
        {label}
      </label>
      {children}
      {hint && !error ? (
        <p className="text-xs text-text3">{hint}</p>
      ) : null}
      {error ? (
        <p className="text-xs text-[color:var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type TextInputProps = InputHTMLAttributes<HTMLInputElement> & {
  mono?: boolean;
};

export function TextInput({ mono = false, className = '', ...props }: TextInputProps) {
  return (
    <input
      {...props}
      className={[
        'min-h-touch w-full rounded-md border border-border bg-surface2 px-3 py-2 text-sm text-text outline-none transition',
        'placeholder:text-text3 focus:border-border2 focus:ring-2 focus:ring-[color:var(--indigo-soft)]',
        'disabled:cursor-not-allowed disabled:opacity-60',
        mono ? 'font-mono tabular-nums' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    />
  );
}
