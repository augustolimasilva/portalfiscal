'use client';

import { useEffect, useState } from 'react';

type QrCodeProps = {
  value: string;
  size?: number;
  label?: string;
};

export function QrCode({
  value,
  size = 180,
  label = 'QR Code TOTP',
}: QrCodeProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function render() {
      try {
        const QRCode = (await import('qrcode')).default;
        const url = await QRCode.toDataURL(value, {
          width: size,
          margin: 1,
          color: { dark: '#09090B', light: '#FFFFFF' },
        });
        if (!cancelled) {
          setDataUrl(url);
          setFailed(false);
        }
      } catch {
        if (!cancelled) {
          setFailed(true);
          setDataUrl(null);
        }
      }
    }

    void render();
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (failed) {
    return (
      <p className="text-sm text-text2">
        Não foi possível gerar o QR Code. Use o segredo manual abaixo.
      </p>
    );
  }

  if (!dataUrl) {
    return (
      <div
        className="flex items-center justify-center rounded-md border border-border bg-surface2 text-sm text-text3"
        style={{ width: size, height: size }}
      >
        Gerando QR…
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      alt={label}
      width={size}
      height={size}
      className="rounded-md border border-border bg-white p-2"
    />
  );
}
