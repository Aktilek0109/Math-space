'use client';

import { useState } from 'react';
import { apiFetch, failureText } from '@/lib/client-api';
import { ErrorBox } from '@/components/ErrorBox';

type Mode = 'topic' | 'mixed' | 'nohelp' | 'single';

/** Олимпиада жаттығуын бастау батырмасы (кез келген режим). */
export function StartPractice({ label, body, className }: { label: string; body: { mode: Mode; topic?: string; domains?: string[]; level?: number; count?: number; question_id?: string }; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string[] | null>(null);
  async function go() {
    setBusy(true); setError(null);
    const res = await apiFetch<{ redirect: string }>('/api/olympiad/practice', { method: 'POST', json: body });
    if (!res.ok) { setError(failureText(res.failure)); setBusy(false); return; }
    window.location.assign(res.data.redirect);
  }
  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" className={className ?? 'btn btn-secondary'} onClick={go} disabled={busy}>{busy ? 'Дайындалуда…' : label}</button>
      <ErrorBox lines={error} />
    </span>
  );
}
