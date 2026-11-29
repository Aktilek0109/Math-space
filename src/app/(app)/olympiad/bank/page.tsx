import Link from 'next/link';
import type { Metadata } from 'next';
import { requireOlympiad, loadTopics, DOMAIN_TITLE, OLYMP_LEVELS, OLYMP_DOMAINS, STAGE_TITLE } from '@/lib/olympiad';
import { isStaff } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { MathText } from '@/components/MathText';
import { StartPractice } from '@/components/olympiad/StartPractice';

export const metadata: Metadata = { title: 'Олимпиада — есептер банкі' };
type SP = { domain?: string; topic?: string; level?: string; kind?: string; state?: string; page?: string };
const PER = 20;

/** ТЗ §10: сүзгілер — бағыт, тақырып, қиындық, түр, шығарылған/шығарылмаған/қате. */
export default async function OlympBank({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const profile = await requireOlympiad();
  const staff = isStaff(profile);
  const admin = createAdminClient();
  const topics = await loadTopics(admin, staff);
  const tById = new Map(topics.map((t) => [t.id, t]));
  let q = admin.from('olympiad_problems')
    .select('question_id, topic_id, level, kind, stage, grade, verify_status, source, questions!inner(body_json, status)')
    .in('topic_id', topics.map((t) => t.id).concat(['00000000-0000-0000-0000-000000000000']))
    .order('topic_id').order('level');
  if (!staff) q = q.eq('verify_status', 'published');
  if (sp.topic) q = q.eq('topic_id', sp.topic);
  else if (sp.domain) q = q.in('topic_id', topics.filter((t) => t.domain === sp.domain).map((t) => t.id).concat(['00000000-0000-0000-0000-000000000000']));
  if (Number(sp.level)) q = q.eq('level', Number(sp.level));
  if (sp.kind === 'practice' || sp.kind === 'proof') q = q.eq('kind', sp.kind);
  const { data } = await q.limit(2000);
  type Row = { question_id: string; topic_id: string; level: number; kind: string; stage: string | null; verify_status: string; source: string | null; questions: { body_json: { text: string } } };
  let rows = (data ?? []) as unknown as Row[];

  // Оқушының осы есептер бойынша соңғы нәтижесі
  const state = new Map<string, 'ok' | 'wrong'>();
  const { data: sess } = await admin.from('practice_sessions').select('id').eq('owner_id', profile.id).eq('exam_type', 'OLYMP').limit(500);
  const sIds = (sess ?? []).map((s) => s.id as string);
  if (sIds.length) {
    const { data: its } = await admin.from('practice_items').select('question_id, max_marks, responses(awarded_marks, revealed)').in('session_id', sIds).limit(5000);
    for (const it of (its ?? []) as unknown as { question_id: string; max_marks: number; responses: { awarded_marks: number | null; revealed: boolean }[] | { awarded_marks: number | null; revealed: boolean } | null }[]) {
      const r = Array.isArray(it.responses) ? it.responses[0] : it.responses;
      if (!r || r.awarded_marks === null) continue;
      if (Number(r.awarded_marks) >= Number(it.max_marks)) state.set(it.question_id, 'ok');
      else if (state.get(it.question_id) !== 'ok') state.set(it.question_id, 'wrong');
    }
  }
  if (sp.state === 'solved') rows = rows.filter((r) => state.get(r.question_id) === 'ok');
  if (sp.state === 'unsolved') rows = rows.filter((r) => !state.has(r.question_id));
  if (sp.state === 'wrong') rows = rows.filter((r) => state.get(r.question_id) === 'wrong');
  const page = Math.max(1, Number(sp.page) || 1);
  const pages = Math.max(1, Math.ceil(rows.length / PER));
  const shown = rows.slice((page - 1) * PER, page * PER);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Есептер банкі</h1>
      <form className="card grid grid-cols-2 gap-2 sm:grid-cols-6" action="/olympiad/bank">
        <select name="domain" defaultValue={sp.domain ?? ''} className="input" aria-label="Бағыт"><option value="">Барлық бағыт</option>{OLYMP_DOMAINS.map((d) => <option key={d.slug} value={d.slug}>{d.title}</option>)}</select>
        <select name="topic" defaultValue={sp.topic ?? ''} className="input sm:col-span-2" aria-label="Тақырып"><option value="">Барлық тақырып</option>{topics.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
        <select name="level" defaultValue={sp.level ?? ''} className="input" aria-label="Деңгей"><option value="">Барлық деңгей</option>{[1, 2, 3, 4, 5].map((l) => <option key={l} value={l}>{l} · {OLYMP_LEVELS[l]}</option>)}</select>
        <select name="kind" defaultValue={sp.kind ?? ''} className="input" aria-label="Түрі"><option value="">Барлық түр</option><option value="practice">Жауабы бар</option><option value="proof">Дәлелдеу</option></select>
        <select name="state" defaultValue={sp.state ?? ''} className="input" aria-label="Күйі"><option value="">Барлығы</option><option value="unsolved">Шығарылмаған</option><option value="solved">Шығарылған</option><option value="wrong">Қате</option></select>
        <button className="btn btn-secondary col-span-2 sm:col-span-6">Сүзу</button>
      </form>
      <p className="text-sm text-slate-600">Табылды: {rows.length}</p>
      <div className="space-y-3">
        {shown.map((r) => {
          const t = tById.get(r.topic_id);
          const st = state.get(r.question_id);
          return (
            <article key={r.question_id} className="card space-y-2">
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="chip">{t ? `${DOMAIN_TITLE[t.domain]} · ${t.title}` : '—'}</span>
                <span className="chip">{r.level} · {OLYMP_LEVELS[r.level]}</span>
                {r.stage && <span className="chip">{STAGE_TITLE[r.stage]}</span>}
                {r.kind === 'proof' && <span className="chip">дәлелдеу</span>}
                {staff && r.verify_status !== 'published' && <span className="chip bg-amber-50 text-amber-700">{r.verify_status}</span>}
                {st === 'ok' && <span className="chip bg-emerald-50 text-emerald-700">шығарылған</span>}
                {st === 'wrong' && <span className="chip bg-rose-50 text-rose-700">қате болған</span>}
              </div>
              <MathText text={r.questions.body_json.text} className="block" />
              {r.kind === 'practice' && <StartPractice label="Шешу" body={{ mode: 'single', question_id: r.question_id }} />}
            </article>
          );
        })}
      </div>
      {pages > 1 && (
        <nav className="flex flex-wrap justify-center gap-2" aria-label="Беттер">
          {Array.from({ length: pages }, (_, i) => i + 1).slice(0, 30).map((p) => {
            const params = new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v)), page: String(p) });
            return <Link key={p} href={`/olympiad/bank?${params}`} className={`btn ${p === page ? 'btn-primary' : 'btn-secondary'} px-3 py-1`}>{p}</Link>;
          })}
        </nav>
      )}
    </div>
  );
}
