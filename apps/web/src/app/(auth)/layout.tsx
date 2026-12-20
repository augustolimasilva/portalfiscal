import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg2 px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-border bg-surface p-6 shadow-brand">
        {children}
      </div>
    </div>
  );
}
