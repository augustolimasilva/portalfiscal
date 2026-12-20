import { forwardRef, type ButtonHTMLAttributes } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'amber';

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-emerald text-bg hover:brightness-110 disabled:bg-surface3 disabled:text-text3',
  secondary:
    'border border-border2 bg-surface2 text-text hover:bg-surface3 disabled:opacity-60',
  danger:
    'bg-[color:var(--red)] text-white hover:brightness-110 disabled:opacity-60',
  ghost: 'text-text2 hover:bg-surface2 hover:text-text disabled:opacity-60',
  amber:
    'border border-amber bg-[color:var(--amber-soft)] text-amber hover:brightness-110 disabled:opacity-60',
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  fullWidth?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = 'primary',
      fullWidth = false,
      className = '',
      type = 'button',
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={[
          'inline-flex min-h-touch min-w-touch items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-semibold transition',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo',
          variantClasses[variant],
          fullWidth ? 'w-full' : '',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...props}
      />
    );
  },
);
