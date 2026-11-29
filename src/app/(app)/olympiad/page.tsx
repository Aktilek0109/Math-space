import Link from 'next/link';
import type { Metadata } from 'next';
import { requireOlympiad, loadTopics, studentProgress, masteryBand, OLYMP_DOMAINS, TOPIC_STATUS } from '@/lib/olympiad';
import { isStaff } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export const metadata: Metadata = { title: 'Олимпиадаға дайындық' };

export default async function OlympiadHome() {
  const profile = await requireOlympiad();
  const admin = createAdminClient();
  const topics = await loadTopics(admin, isStaff(profile));
  const prog = await studentProgress(profile.id, topics.map((t) => t.id));
  const { data: recent } = await admin
    .from('practice_sessions')
    .select('id, parameters_json, started_at, status, results(percent, marks_earned, marks_possible)')
    .eq('owner_id', profile.id).eq('exam_type', 'OLYMP').order('started_at', { ascending: false }).limit(5);
  const started = [...prog.values()].filter((p) => p.lastAt).sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
  const cont = started.length ? topics.find((t) => t.id === started[0].topic_id) : topics[0];
  const known = [...prog.values()].filter((p) => p.mastery !== null);
  const level = known.length ? Math.round(known.reduce((a, p) => a + (p.mastery ?? 0), 0) / known.length) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Олимпиадаға дайындық</h1>
          <p className="text-sm text-slate-600">{profile.full_name}{profile.current_grade ? ` · ${profile.current_grade}-сынып` : ''} · математикалық деңгей: <b>{level === null ? 'әлі анықталмаған' : `${level}% (${masteryBand(level)})`}</b></p>
        </div>
        {cont && <Link href={`/olympiad/topic/${cont.slug}`} className="btn btn-primary">Дайындықты жалғастыру: {cont.title}</Link>}
      </div>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {OLYMP_DOMAINS.map((d) => {
          const ts = topics.filter((t) => t.domain === d.slug);
          const done = ts.filter((t) => prog.get(t.id)?.status === 'mastered').length;
          const tried = ts.reduce((a, t) => a + (prog.get(t.id)?.attempted ?? 0), 0);
          return (
            <Link key={d.slug} href={`/olympiad/map#${d.slug}`} className="card block space-y-1 hover:border-brand-400">
              <div className="text-xs uppercase tracking-wide text-slate-500">{d.world}</div>
              <div className="font-semibold">{d.title}</div>
              <div className="h-2 overflow-hidden rounded bg-slate-100"><div className="h-full bg-brand-500" style={{ width: `${ts.length ? (done / ts.length) * 100 : 0}%` }} /></div>
              <div className="text-xs text-slate-600">{done}/{ts.length} тақырып меңгерілді · {tried} есеп шешілді</div>
            </Link>
          );
        })}
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold">Тақырыптар</h2>
        {!topics.length && <p className="text-sm text-slate-500">Әзірге жарияланған тақырып жоқ.</p>}
        <ul className="divide-y divide-slate-100 text-sm">
          {topics.map((t) => {
            const p = prog.get(t.id);
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
                <Link href={`/olympiad/topic/${t.slug}`} className="font-medium hover:underline">{t.title}</Link>
                {t.status !== 'published' && <span className="chip bg-amber-50 text-amber-700">жоба</span>}
                <span className="chip">{TOPIC_STATUS[p?.status ?? 'available']}</span>
                <span className="ml-auto text-slate-600">{p?.mastery === null || p?.mastery === undefined ? `${p?.attempted ?? 0} есеп` : `${p.mastery}%${p.preliminary ? ' (алдын ала)' : ''}`}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold">Соңғы жаттығулар</h2>
        {!(recent ?? []).length && <p className="text-sm text-slate-500">Әзірге жаттығу жоқ.</p>}
        <ul className="space-y-1 text-sm">
          {(recent ?? []).map((r) => {
            const pj = (r.parameters_json ?? {}) as { title?: string };
            const res = (Array.isArray(r.results) ? r.results[0] : r.results) as { percent: number } | null;
            return (
              <li key={r.id as string}>
                <Link className="hover:underline" href={r.status === 'in_progress' ? `/practice/${r.id}` : `/results/${r.id}`}>{pj.title ?? 'жаттығу'}</Link>
                <span className="ml-2 text-slate-500">{new Date(r.started_at as string).toLocaleDateString('kk-KZ')} · {r.status === 'in_progress' ? 'жалғасуда' : res ? `${Math.round(Number(res.percent))}%` : 'тексерілуде'}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
