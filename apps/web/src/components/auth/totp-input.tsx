'use client';

import { TextInput } from './form-field';

type TotpInputProps = {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
};

export function TotpInput({
  id,
  value,
  onChange,
  disabled,
  autoFocus,
}: TotpInputProps) {
  return (
    <TextInput
      id={id}
      name={id}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="\d{6}"
      maxLength={6}
      placeholder="000000"
      mono
      value={value}
      disabled={disabled}
      autoFocus={autoFocus}
      onChange={(event) => {
        const next = event.target.value.replace(/\D/g, '').slice(0, 6);
        onChange(next);
      }}
      aria-label="Código de autenticação de 6 dígitos"
    />
  );
}
