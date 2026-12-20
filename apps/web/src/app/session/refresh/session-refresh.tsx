'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { AuthRealm } from '@/lib/api/client';
import { refreshSession } from '@/lib/api/client';
import {
  loginPathForRealm,
  sanitizeNextPath,
} from '@/lib/auth/safe-next';

type SessionRefreshProps = {
  realm: AuthRealm;
  nextPath: string;
};

export function SessionRefresh({ realm, nextPath }: SessionRefreshProps) {
  const router = useRouter();
  const [message, setMessage] = useState('Renovando sessão…');

  useEffect(() => {
    let cancelled = false;
    const next = sanitizeNextPath(nextPath, realm);

    async function run() {
      let refreshed = await refreshSession(realm);
      // Impersonação usa cookies de plataforma nas rotas /app; se o refresh
      // do escritório falhar, tenta o realm da plataforma antes de desistir.
      if (!refreshed && realm === 'tenant') {
        refreshed = await refreshSession('platform');
      }
      if (cancelled) {
        return;
      }
      if (refreshed) {
        router.replace(next);
        router.refresh();
        return;
      }
      setMessage('Sessão expirada. Redirecionando para o login…');
      router.replace(loginPathForRealm(realm));
      router.refresh();
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [nextPath, realm, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <p className="text-sm text-text2">{message}</p>
    </div>
  );
}
