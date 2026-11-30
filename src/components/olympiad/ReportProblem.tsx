'use client';

import { useState } from 'react';
import { apiFetch, failureText } from '@/lib/client-api';

const KINDS: [string, string][] = [
  ['answer', 'Жауап қате'],
  ['statement', 'Есептің шартында қате'],
  ['solution', 'Шешімде қате немесе секіріс'],
  ['hint', 'Кеңес көмектеспейді / қате'],
  ['unclear', 'Түсініксіз жазылған'],
  ['other', 'Басқа'],
];

/** «Қате бар» — оқушы есептегі қатені мұғалімге хабарлайды. */
export function ReportProblem({ itemId }: { itemId: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('answer');
  const [comment, setComment] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [err, setErr] = useState<string | null>(null);

  async function send() {
    setState('busy'); setErr(null);
    const res = await apiFetch('/api/olympiad/report', { method: 'POST', json: { item_id: itemId, kind, comment: comment.trim() || undefined } });
    if (!res.ok) { setErr(failureText(res.failure).join(' ')); setState('idle'); return; }
    setState('done'); setOpen(false);
  }

  if (state === 'done') return <span className="text-xs text-emerald-700">Рақмет! Мұғалім тексереді.</span>;
  if (!open) return (
    <button type="button" className="text-xs text-slate-500 underline hover:text-slate-700" onClick={() => setOpen(true)}>⚠ Қате бар ма?</button>
  );
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      <div className="font-medium">Не дұрыс емес?</div>
      <div className="flex flex-wrap gap-2">
        {KINDS.map(([k, label]) => (
          <label key={k} className="flex items-center gap-1">
            <input type="radio" name={`rk-${itemId}`} checked={kind === k} onChange={() => setKind(k)} /> {label}
          </label>
        ))}
      </div>
      <textarea className="input w-full" rows={2} maxLength={1000} placeholder="Қысқаша түсіндіріңіз (міндетті емес): қай жерде, неге қате деп ойлайсыз?" value={comment} onChange={(e) => setComment(e.target.value)} />
      {err && <div className="text-xs text-red-600">{err}</div>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" disabled={state === 'busy'} onClick={send}>Жіберу</button>
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(false)}>Болдырмау</button>
      </div>
    </div>
  );
}
