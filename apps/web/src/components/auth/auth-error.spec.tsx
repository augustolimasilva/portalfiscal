import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AuthErrorBanner } from './auth-error';

describe('AuthErrorBanner', () => {
  it('mostra só a mensagem e esconde código cru atrás de Código de suporte', () => {
    render(
      <AuthErrorBanner
        error={{
          code: 'CHECKOUT_IN_PROGRESS',
          message: 'Já existe um checkout em andamento.',
          correlationId: 'corr-abc',
          status: 409,
        }}
      />,
    );

    expect(screen.getByText('Já existe um checkout em andamento.')).toBeTruthy();
    expect(screen.queryByText(/CHECKOUT_IN_PROGRESS/)).toBeNull();
    expect(screen.getByText('Código de suporte')).toBeTruthy();
    expect(screen.getByText('corr-abc')).toBeTruthy();
  });
});
