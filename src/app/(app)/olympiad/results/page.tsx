import Link from 'next/link';
import type { Metadata } from 'next';
import { requireOlympiad, loadTopics, studentProgress, masteryBand, DOMAIN_TITLE, TOPIC_STATUS } from '@/lib/olympiad';
import { isStaff } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export const metadata: Metadata = { title: 'Олимпиада — менің нәтижелерім' };

export default async function OlympResults() {
  const profile = await requireOlympiad();
  const admin = createAdminClient();
  const topics = await loadTopics(admin, isStaff(profile));
  const prog = await studentProgress(profile.id, topics.map((t) => t.id));
  const { data: sessions } = await admin
    .from('practice_sessions')
    .select('id, mode, parameters_json, started_at, status, results(percent, marks_earned, marks_possible)')
    .eq('owner_id', profile.id).eq('exam_type', 'OLYMP').order('started_at', { ascending: false }).limit(50);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Менің нәтижелерім</h1>
      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr><th className="p-2">Тақырып</th><th className="p-2">Күйі</th><th className="p-2">Шешілген</th><th className="p-2">Дұрыс (көмексіз)</th><th className="p-2">Кеңеспен</th><th className="p-2">Меңгеру</th></tr>
          </thead>
          <tbody>
            {topics.map((t) => {
              const p = prog.get(t.id)!;
              return (
                <tr key={t.id} className="border-t border-slate-100">
                  <td className="p-2"><Link href={`/olympiad/topic/${t.slug}`} className="hover:underline">{t.title}</Link> <span className="text-xs text-slate-500">{DOMAIN_TITLE[t.domain]}</span></td>
                  <td className="p-2">{TOPIC_STATUS[p.status]}</td>
                  <td className="p-2">{p.attempted}</td>
                  <td className="p-2">{p.correct} ({p.correctNoHint})</td>
                  <td className="p-2">{p.hinted}</td>
                  <td className="p-2">{p.mastery === null ? masteryBand(null) : `${p.mastery}% · ${masteryBand(p.mastery)}${p.preliminary ? ' (алдын ала)' : ''}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">Әр есептің тек бірінші әрекеті саналады. Меңгеру кемінде 5 есептен кейін есептеледі: көмексіз жаттығу 40%, дәлелдеу 30%, қорытынды сынақ 20%, қайталау 10% — дерегі бар бөліктер ғана қосылады.</p>
      </section>
      <section className="card space-y-1">
        <h2 className="font-semibold">Жаттығулар тарихы</h2>
        {!(sessions ?? []).length && <p className="text-sm text-slate-500">Әзірге жаттығу жоқ.</p>}
        <ul className="space-y-1 text-sm">
          {(sessions ?? []).map((s) => {
            const pj = (s.parameters_json ?? {}) as { title?: string };
            const r = (Array.isArray(s.results) ? s.results[0] : s.results) as { percent: number; marks_earned: number; marks_possible: number } | null;
            return (
              <li key={s.id as string}>
                <Link className="hover:underline" href={s.status === 'in_progress' ? `/practice/${s.id}` : `/results/${s.id}`}>{pj.title ?? 'жаттығу'}</Link>
                <span className="ml-2 text-slate-500">{new Date(s.started_at as string).toLocaleDateString('kk-KZ')} · {s.mode === 'exam' ? 'көмексіз' : 'кеңеспен'} · {s.status === 'in_progress' ? 'жалғасуда' : r ? `${Number(r.marks_earned)}/${Number(r.marks_possible)} (${Math.round(Number(r.percent))}%)` : '—'}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
