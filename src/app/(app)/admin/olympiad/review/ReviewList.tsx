'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MathText } from '@/components/MathText';
import { apiFetch, failureText } from '@/lib/client-api';

export interface ReviewProblem {
  question_id: string; topic: string; level: number; kind: string; verify_status: string; teacher_checked: boolean;
  text: string; answer: number | null; solution: string; hints: string[];
}
export interface ReviewReport { id: string; question_id: string; kind: string; comment: string | null; created_at: string; student: string }

const STATUS: Record<string, string> = { published: 'жарияланған', draft: 'жоба', hidden: 'жасырын' };
type Action = 'check' | 'uncheck' | 'publish' | 'hide';

export function ReviewList({ problems, reports }: { problems: ReviewProblem[]; reports: ReviewReport[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [openSol, setOpenSol] = useState<Set<string>>(new Set());

  async function act(qid: string, action: Action) {
    setBusy(qid); setErr(null);
    const res = await apiFetch('/api/admin/olympiad/problem', { method: 'POST', json: { question_id: qid, action } });
    setBusy(null);
    if (!res.ok) { setErr(failureText(res.failure).join(' ')); return; }
    router.refresh();
  }
  async function resolve(id: string, status: 'fixed' | 'rejected') {
    setBusy(id); setErr(null);
    const res = await apiFetch('/api/olympiad/report', { method: 'PATCH', json: { id, status, teacher_note: notes[id]?.trim() || undefined } });
    setBusy(null);
    if (!res.ok) { setErr(failureText(res.failure).join(' ')); return; }
    router.refresh();
  }
  function toggle(qid: string) {
    setOpenSol((s) => {
      const n = new Set(s);
      if (n.has(qid)) n.delete(qid); else n.add(qid);
      return n;
    });
  }

  return (
    <div className="space-y-3">
      {err && <div className="text-sm text-red-600">{err}</div>}
      {problems.map((p) => (
        <div key={p.question_id} className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip">{p.topic}</span>
            <span className="chip">{p.kind === 'proof' ? 'Дәлелдеу' : `${p.level}-деңгей`}</span>
            <span className={p.verify_status === 'published' ? 'chip bg-emerald-50 text-emerald-700' : 'chip bg-amber-50 text-amber-700'}>{STATUS[p.verify_status] ?? p.verify_status}</span>
            {p.teacher_checked && <span className="chip bg-sky-50 text-sky-700">✓ тексерілді</span>}
          </div>
          <MathText text={p.text} className="block" />
          {p.answer !== null && <div><b>Жауап:</b> {p.answer}</div>}
          <button type="button" className="text-xs text-slate-600 underline" onClick={() => toggle(p.question_id)}>
            {openSol.has(p.question_id) ? 'Шешімді жасыру' : 'Шешімі мен кеңестерін көрсету'}
          </button>
          {openSol.has(p.question_id) && (
            <div className="space-y-2 rounded-md bg-slate-50 p-2">
              <MathText text={p.solution} className="block" />
              {p.hints.length > 0 && (
                <ol className="list-decimal pl-5 text-slate-600">
                  {p.hints.map((h, i) => <li key={i}><MathText text={h} /></li>)}
                </ol>
              )}
            </div>
          )}
          {reports.filter((r) => r.question_id === p.question_id).map((r) => (
            <div key={r.id} className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-2">
              <div><b>{r.student}</b> · {r.kind} · {new Date(r.created_at).toLocaleDateString('kk-KZ')}</div>
              {r.comment && <div className="whitespace-pre-wrap">{r.comment}</div>}
              <input
                className="input w-full"
                placeholder="Жазба (міндетті емес)"
                value={notes[r.id] ?? ''}
                onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
              />
              <div className="flex gap-2">
                <button type="button" className="btn btn-secondary" disabled={busy === r.id} onClick={() => resolve(r.id, 'fixed')}>Түзетілді</button>
                <button type="button" className="btn btn-secondary" disabled={busy === r.id} onClick={() => resolve(r.id, 'rejected')}>Қате емес</button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {p.teacher_checked
              ? <button type="button" className="btn btn-secondary" disabled={busy === p.question_id} onClick={() => act(p.question_id, 'uncheck')}>Белгіні алу</button>
              : <button type="button" className="btn btn-secondary" disabled={busy === p.question_id} onClick={() => act(p.question_id, 'check')}>✓ Тексерілді</button>}
            {p.verify_status !== 'published' && (
              <button type="button" className="btn btn-primary" disabled={busy === p.question_id} onClick={() => act(p.question_id, 'publish')}>Жариялау</button>
            )}
            {p.verify_status !== 'hidden' && (
              <button type="button" className="btn btn-secondary" disabled={busy === p.question_id} onClick={() => act(p.question_id, 'hide')}>Жасыру</button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
