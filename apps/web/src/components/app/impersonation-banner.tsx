'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { impersonationApi } from '@/lib/api/auth';
import { isApiError } from '@/lib/api/types';
import { formatCountdown } from '@/lib/format';

type ImpersonationBannerProps = {
  tenantName: string;
  mode: string;
  expiresAt: string;
};

const BANNER_HEIGHT_VAR = '--impersonation-banner-height';

export function ImpersonationBanner({
  tenantName,
  mode,
  expiresAt,
}: ImpersonationBannerProps) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(() =>
    Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000)),
  );
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const tick = () => {
      const next = Math.max(
        0,
        Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000),
      );
      setRemainingSeconds(next);
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  useEffect(() => {
    if (remainingSeconds > 0) {
      return;
    }
    router.replace('/admin');
    router.refresh();
  }, [remainingSeconds, router]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;

    const publishHeight = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      document.documentElement.style.setProperty(
        BANNER_HEIGHT_VAR,
        `${height}px`,
      );
    };

    publishHeight();
    const observer = new ResizeObserver(publishHeight);
    observer.observe(el);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty(BANNER_HEIGHT_VAR);
    };
  }, []);

  async function endSession() {
    setEnding(true);
    setError(null);
    try {
      await impersonationApi.end();
      router.replace('/admin');
      router.refresh();
    } catch (err) {
      if (isApiError(err) && err.code === 'IMPERSONATION_NOT_ACTIVE') {
        router.replace('/admin');
        router.refresh();
        return;
      }
      setError(
        isApiError(err)
          ? err.message
          : 'Não foi possível encerrar a sessão de impersonação.',
      );
      setEnding(false);
    }
  }

  const modeLabel =
    mode === 'READ_ONLY' ? 'SOMENTE LEITURA' : mode.replaceAll('_', ' ');

  return (
    <div
      ref={rootRef}
      role="status"
      data-testid="impersonation-banner"
      className="sticky top-0 z-40 border-b border-amber bg-[color:var(--amber-banner)] px-3 py-2 text-amber laptop:px-4"
    >
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-2 tablet:flex-row tablet:items-center tablet:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded border border-amber px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase">
              {modeLabel}
            </span>
            <p className="truncate text-sm font-semibold text-text">
              Impersonando: {tenantName}
            </p>
          </div>
          <p className="font-mono text-xs tabular-nums text-text2">
            Expira em {formatCountdown(remainingSeconds)}
            {remainingSeconds === 0 ? ' · sessão expirada' : ''}
          </p>
          {error ? <p className="text-xs text-[color:var(--red)]">{error}</p> : null}
        </div>
        <Button
          variant="amber"
          className="min-h-touch w-full shrink-0 tablet:w-auto"
          disabled={ending || remainingSeconds === 0}
          data-testid="impersonation-end-session"
          onClick={() => void endSession()}
        >
          {ending ? 'Encerrando…' : 'Encerrar Sessão'}
        </Button>
      </div>
    </div>
  );
}
