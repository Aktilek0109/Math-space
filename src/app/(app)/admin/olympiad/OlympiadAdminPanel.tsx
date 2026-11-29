'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, failureText } from '@/lib/client-api';
import { ErrorBox } from '@/components/ErrorBox';

interface Student { id: string; full_name: string; username: string; current_grade: number | null; is_active: boolean }
interface Access { student_id: string; is_active: boolean; granted_at: string; revoked_at: string | null }
interface Group { id: string; name: string; teacher_id: string | null }

export function OlympiadAdminPanel(props: {
  students: Student[]; teachers: { id: string; full_name: string }[]; access: Access[]; groups: Group[]; members: { group_id: string; student_id: string }[];
}) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [grade, setGrade] = useState<number | 0>(0);
  const [only, setOnly] = useState<'all' | 'on' | 'off'>('all');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string[] | null>(null);
  const [newGroup, setNewGroup] = useState('');
  const [newTeacher, setNewTeacher] = useState('');
  const [targetGroup, setTargetGroup] = useState('');

  const acc = useMemo(() => new Map(props.access.map((a) => [a.student_id, a])), [props.access]);
  const byId = useMemo(() => new Map(props.students.map((s) => [s.id, s])), [props.students]);
  const list = props.students.filter((s) => {
    const a = acc.get(s.id)?.is_active ?? false;
    if (only === 'on' && !a) return false;
    if (only === 'off' && a) return false;
    if (grade && s.current_grade !== grade) return false;
    const t = q.trim().toLowerCase();
    return !t || s.full_name.toLowerCase().includes(t) || s.username.toLowerCase().includes(t);
  });
  const grades = [...new Set(props.students.map((s) => s.current_grade).filter(Boolean))].sort((a, b) => Number(a) - Number(b)) as number[];

  async function call(body: object) {
    setBusy(true); setError(null);
    const res = await apiFetch('/api/admin/olympiad', { method: 'POST', json: body });
    setBusy(false);
    if (!res.ok) { setError(failureText(res.failure)); return false; }
    router.refresh();
    return true;
  }
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allShown = list.length > 0 && list.every((s) => sel.has(s.id));

  return (
    <div className="space-y-6">
      <ErrorBox lines={error} />
      <section className="card space-y-3">
        <h2 className="font-semibold">Оқушыларға рұқсат</h2>
        <div className="grid gap-2 sm:grid-cols-4">
          <input className="input sm:col-span-2" placeholder="Аты-жөні немесе логин" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Іздеу" />
          <select className="input" value={grade} onChange={(e) => setGrade(Number(e.target.value))} aria-label="Сынып">
            <option value={0}>Барлық сынып</option>
            {grades.map((g) => <option key={g} value={g}>{g}-сынып</option>)}
          </select>
          <select className="input" value={only} onChange={(e) => setOnly(e.target.value as 'all' | 'on' | 'off')} aria-label="Күйі">
            <option value="all">Барлығы</option><option value="on">Рұқсаты бар</option><option value="off">Рұқсаты жоқ</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Таңдалды: {sel.size}</span>
          <button className="btn btn-primary" disabled={busy || !sel.size} onClick={async () => { if (await call({ action: 'grant', student_ids: [...sel] })) setSel(new Set()); }}>Рұқсат беру</button>
          <button className="btn btn-secondary" disabled={busy || !sel.size} onClick={async () => { if (await call({ action: 'revoke', student_ids: [...sel] })) setSel(new Set()); }}>Рұқсатты тоқтату</button>
          {props.groups.length > 0 && (
            <>
              <select className="input w-auto" value={targetGroup} onChange={(e) => setTargetGroup(e.target.value)} aria-label="Топ">
                <option value="">Топқа қосу…</option>
                {props.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
              <button className="btn btn-secondary" disabled={busy || !sel.size || !targetGroup} onClick={async () => { if (await call({ action: 'add_members', group_id: targetGroup, student_ids: [...sel] })) setSel(new Set()); }}>Қосу</button>
            </>
          )}
        </div>
        <div className="max-h-[28rem] overflow-y-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left">
              <tr>
                <th className="p-2"><input type="checkbox" checked={allShown} onChange={() => setSel((s) => { const n = new Set(s); list.forEach((x) => (allShown ? n.delete(x.id) : n.add(x.id))); return n; })} aria-label="Барлығын таңдау" /></th>
                <th className="p-2">Оқушы</th><th className="p-2">Сынып</th><th className="p-2">Рұқсат</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => {
                const a = acc.get(s.id);
                return (
                  <tr key={s.id} className="border-t border-slate-100">
                    <td className="p-2"><input type="checkbox" checked={sel.has(s.id)} onChange={() => toggle(s.id)} aria-label={s.full_name} /></td>
                    <td className="p-2">{s.full_name} <span className="text-xs text-slate-500">{s.username}</span>{!s.is_active && <span className="ml-1 text-xs text-red-600">бұғатталған</span>}</td>
                    <td className="p-2">{s.current_grade ?? '—'}</td>
                    <td className="p-2">{a?.is_active ? <span className="chip bg-emerald-50 text-emerald-700">ашық</span> : a ? <span className="chip">тоқтатылған</span> : <span className="text-slate-400">жоқ</span>}</td>
                  </tr>
                );
              })}
              {!list.length && <tr><td colSpan={4} className="p-3 text-slate-500">Оқушы табылмады</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Олимпиада топтары</h2>
        <div className="flex flex-wrap gap-2">
          <input className="input w-auto flex-1" placeholder="Топ атауы (мысалы, 9-сынып желілік)" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} aria-label="Топ атауы" />
          <select className="input w-auto" value={newTeacher} onChange={(e) => setNewTeacher(e.target.value)} aria-label="Мұғалім">
            <option value="">Мұғалімсіз</option>
            {props.teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
          </select>
          <button className="btn btn-primary" disabled={busy || newGroup.trim().length < 2} onClick={async () => { if (await call({ action: 'create_group', name: newGroup.trim(), teacher_id: newTeacher || null })) { setNewGroup(''); setNewTeacher(''); } }}>Топ құру</button>
        </div>
        {props.groups.map((g) => {
          const mem = props.members.filter((m) => m.group_id === g.id).map((m) => byId.get(m.student_id)).filter(Boolean) as Student[];
          return (
            <div key={g.id} className="rounded-lg border border-slate-200 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{g.name}</span>
                <span className="text-xs text-slate-500">{mem.length} оқушы</span>
                <select className="input ml-auto w-auto" value={g.teacher_id ?? ''} onChange={(e) => call({ action: 'update_group', group_id: g.id, teacher_id: e.target.value || null })} aria-label="Мұғалімді бекіту">
                  <option value="">Мұғалім бекітілмеген</option>
                  {props.teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
                </select>
                <button className="btn btn-secondary" disabled={busy} onClick={() => { if (confirm(`«${g.name}» тобын жою керек пе? Оқушылардың нәтижелері сақталады.`)) call({ action: 'delete_group', group_id: g.id }); }}>Жою</button>
              </div>
              {mem.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-1 text-sm">
                  {mem.map((s) => (
                    <li key={s.id} className="chip">
                      {s.full_name}{!(acc.get(s.id)?.is_active) && <span className="ml-1 text-amber-600">(рұқсат жоқ)</span>}
                      <button className="ml-1 text-slate-500 hover:text-red-600" aria-label={`${s.full_name} топтан шығару`} onClick={() => call({ action: 'remove_member', group_id: g.id, student_id: s.id })}>×</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        {!props.groups.length && <p className="text-sm text-slate-500">Әзірге топ жоқ.</p>}
      </section>
    </div>
  );
}
