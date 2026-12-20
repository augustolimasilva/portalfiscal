'use client';

import { useEffect, useState } from 'react';

import type { AuthRealm } from '@/lib/api/client';
import { refreshSession } from '@/lib/api/client';
import { loginPathForRealm, sanitizeNextPath } from '@/lib/auth/safe-next';

type RefreshClientProps = {
  realm: AuthRealm;
  nextPath: string;
};

export function RefreshClient({ realm, nextPath }: RefreshClientProps) {
  const [message, setMessage] = useState('Renovando sessão…');

  useEffect(() => {
    let cancelled = false;
    const next = sanitizeNextPath(nextPath, realm);

    async function run() {
      let refreshed = await refreshSession(realm);
      // Impersonação em /app usa cookies de plataforma; se o refresh do
      // escritório falhar, tenta o realm da plataforma antes de desistir.
      if (!refreshed && realm === 'tenant') {
        refreshed = await refreshSession('platform');
      }
      if (cancelled) {
        return;
      }
      if (refreshed) {
        window.location.replace(next);
        return;
      }
      setMessage('Sessão expirada. Redirecionando para o login…');
      window.location.replace(loginPathForRealm(realm));
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [nextPath, realm]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <p className="text-sm text-text2">{message}</p>
    </div>
  );
}
