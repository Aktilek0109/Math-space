import Link from 'next/link';
import type { Metadata } from 'next';
import { requireOlympiad, loadTopics, studentProgress, OLYMP_DOMAINS, TOPIC_STATUS } from '@/lib/olympiad';
import { isStaff } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export const metadata: Metadata = { title: 'Олимпиада — оқу картасы' };

const TONE: Record<string, string> = {
  locked: 'border-slate-200 bg-slate-50 text-slate-400',
  available: 'border-slate-300 bg-white',
  in_progress: 'border-sky-400 bg-sky-50',
  in_review: 'border-amber-400 bg-amber-50',
  mastered: 'border-emerald-500 bg-emerald-50',
  needs_review: 'border-rose-400 bg-rose-50',
};

/** ТЗ §7: төрт әлем, байланысқан тақырыптар, күйлер. */
export default async function OlympiadMap() {
  const profile = await requireOlympiad();
  const admin = createAdminClient();
  const topics = await loadTopics(admin, isStaff(profile));
  const prog = await studentProgress(profile.id, topics.map((t) => t.id));
  const { data: pre } = await admin.from('olympiad_topic_prerequisites').select('topic_id, prereq_id');
  const prereqs = new Map<string, string[]>();
  for (const r of (pre ?? []) as { topic_id: string; prereq_id: string }[]) prereqs.set(r.topic_id, [...(prereqs.get(r.topic_id) ?? []), r.prereq_id]);
  const title = new Map(topics.map((t) => [t.id, t.title]));
  // Алғышарты меңгерілмеген тақырып — «басталмаған» (бірақ мұғалім ашып бере алады)
  const state = (id: string) => {
    const p = prog.get(id);
    const need = prereqs.get(id) ?? [];
    if ((!p || p.status === 'available') && need.some((n) => prog.get(n)?.status !== 'mastered')) return 'locked';
    return p?.status ?? 'available';
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Оқу картасы</h1>
        <p className="text-sm text-slate-600">Төрт әлем, әрқайсысында тақырыптар ретімен. Түсі — тақырыптың күйі.</p>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {Object.entries(TOPIC_STATUS).map(([k, v]) => <span key={k} className={`rounded-md border px-2 py-0.5 ${TONE[k]}`}>{v}</span>)}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {OLYMP_DOMAINS.map((d) => {
          const ts = topics.filter((t) => t.domain === d.slug);
          return (
            <section key={d.slug} id={d.slug} className="card space-y-3">
              <div>
                <div className="text-xs uppercase tracking-wide text-slate-500">{d.world}</div>
                <h2 className="font-semibold">{d.title}</h2>
              </div>
              <ol className="space-y-2">
                {ts.map((t, i) => {
                  const st = state(t.id);
                  const p = prog.get(t.id);
                  return (
                    <li key={t.id} className="relative">
                      {i > 0 && <div aria-hidden className="mx-auto mb-2 h-3 w-px bg-slate-300" />}
                      <Link href={`/olympiad/topic/${t.slug}`} className={`block rounded-xl border-2 p-3 transition hover:shadow-sm ${TONE[st]}`}>
                        <div className="font-medium">{t.title}</div>
                        <div className="text-xs">{TOPIC_STATUS[st]}{p && p.mastery !== null ? ` · ${p.mastery}%` : p?.attempted ? ` · ${p.attempted} есеп` : ''}</div>
                        {(prereqs.get(t.id) ?? []).length > 0 && (
                          <div className="mt-1 text-xs text-slate-500">Алдымен: {(prereqs.get(t.id) ?? []).map((x) => title.get(x)).filter(Boolean).join(', ')}</div>
                        )}
                      </Link>
                    </li>
                  );
                })}
                {!ts.length && <li className="text-sm text-slate-500">Тақырып әзірленуде.</li>}
              </ol>
            </section>
          );
        })}
      </div>
    </div>
  );
}
