import type { Metadata } from 'next';
import Link from 'next/link';
import { requireRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { DOMAIN_TITLE } from '@/lib/olympiad';
import { ReviewList, type ReviewProblem, type ReviewReport } from './ReviewList';

export const metadata: Metadata = { title: 'Олимпиада — есептерді тексеру' };
export const dynamic = 'force-dynamic';

const KIND_LABEL: Record<string, string> = { answer: 'Жауап қате', statement: 'Шартында қате', solution: 'Шешімде қате', hint: 'Кеңес', unclear: 'Түсініксіз', other: 'Басқа' };
const NONE = ['00000000-0000-0000-0000-000000000000'];

type Key = { answer_json: { value?: number } | null; solution_json: { text?: string } | null };
type Row = {
  question_id: string; topic_id: string; level: number; kind: string; verify_status: string; teacher_checked: boolean;
  questions: { body_json: { text?: string } | null; question_keys: Key | Key[] | null } | null;
};

export default async function OlympiadReviewPage({ searchParams }: { searchParams: Promise<{ topic?: string }> }) {
  await requireRole(['teacher', 'admin']);
  const { topic } = await searchParams;
  const admin = createAdminClient();
  const [{ data: topics }, { data: stats }, { data: reps }] = await Promise.all([
    admin.from('olympiad_topics').select('id, slug, title, domain, sort_order').order('sort_order'),
    admin.from('olympiad_problems').select('topic_id, verify_status, teacher_checked'),
    admin.from('olympiad_reports')
      .select('id, question_id, kind, comment, created_at, reporter:profiles!olympiad_reports_reporter_id_fkey(full_name)')
      .eq('status', 'open').order('created_at', { ascending: false }).limit(200),
  ]);
  const tlist = (topics ?? []) as { id: string; slug: string; title: string; domain: string }[];
  const title = new Map(tlist.map((t) => [t.id, t.title]));
  const agg = new Map<string, { total: number; checked: number; hidden: number; draft: number }>();
  for (const r of (stats ?? []) as { topic_id: string; verify_status: string; teacher_checked: boolean }[]) {
    const a = agg.get(r.topic_id) ?? { total: 0, checked: 0, hidden: 0, draft: 0 };
    a.total++;
    if (r.teacher_checked) a.checked++;
    if (r.verify_status === 'hidden') a.hidden++;
    if (r.verify_status === 'draft') a.draft++;
    agg.set(r.topic_id, a);
  }

  async function loadProblems(filter: { topic_id?: string; ids?: string[] }): Promise<ReviewProblem[]> {
    let q = admin.from('olympiad_problems')
      .select('question_id, topic_id, level, kind, verify_status, teacher_checked, questions!inner(body_json, question_keys(answer_json, solution_json))');
    if (filter.topic_id) q = q.eq('topic_id', filter.topic_id);
    if (filter.ids) q = q.in('question_id', filter.ids.length ? filter.ids : NONE);
    const { data } = await q.order('kind', { ascending: false }).order('level').limit(500);
    const rows = (data ?? []) as unknown as Row[];
    const ids = rows.map((r) => r.question_id);
    const { data: hints } = await admin.from('olympiad_hints').select('question_id, idx, body').in('question_id', ids.length ? ids : NONE).order('idx');
    const hmap = new Map<string, string[]>();
    for (const h of (hints ?? []) as { question_id: string; idx: number; body: string }[]) hmap.set(h.question_id, [...(hmap.get(h.question_id) ?? []), h.body]);
    return rows.map((r) => {
      const keys = r.questions?.question_keys;
      const key = Array.isArray(keys) ? keys[0] : keys;
      return {
        question_id: r.question_id,
        topic: title.get(r.topic_id) ?? '',
        level: r.level,
        kind: r.kind,
        verify_status: r.verify_status,
        teacher_checked: r.teacher_checked,
        text: r.questions?.body_json?.text ?? '',
        answer: key?.answer_json?.value ?? null,
        solution: key?.solution_json?.text ?? '',
        hints: hmap.get(r.question_id) ?? [],
      };
    });
  }

  const repRows = (reps ?? []) as unknown as { id: string; question_id: string; kind: string; comment: string | null; created_at: string; reporter: { full_name: string } | null }[];
  const reports: ReviewReport[] = repRows.map((r) => ({
    id: r.id, question_id: r.question_id, kind: KIND_LABEL[r.kind] ?? r.kind, comment: r.comment, created_at: r.created_at, student: r.reporter?.full_name ?? '',
  }));
  const reportProblems = reports.length ? await loadProblems({ ids: [...new Set(reports.map((r) => r.question_id))] }) : [];
  const sel = tlist.find((t) => t.slug === topic);
  const problems = sel ? await loadProblems({ topic_id: sel.id }) : [];
  const domains = ['number_theory', 'algebra', 'geometry', 'combinatorics'];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Олимпиада: есептерді тексеру</h1>
        <p className="text-sm text-slate-600">
          Оқушылардың «Қате бар» хабарламалары және тақырып бойынша барлық есеп. «✓ Тексерілді» — сіз қарап шыққан есеп; «Жасыру» — оқушыларға көрінбейді;
          дәлелдеу есептері «Жариялау» батырмасымен ашылады. Қайта жүктегенде сіздің шешіміңіз сақталады.
        </p>
      </div>
      <section className="card space-y-3">
        <h2 className="text-lg font-semibold">Оқушылардың хабарламалары ({reports.length})</h2>
        {reports.length === 0 ? <p className="text-sm text-slate-500">Ашық хабарлама жоқ.</p> : <ReviewList problems={reportProblems} reports={reports} />}
      </section>
      <section className="card space-y-3">
        <h2 className="text-lg font-semibold">Тақырыптар</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {domains.map((d) => (
            <div key={d}>
              <div className="mb-1 text-sm font-medium text-slate-600">{DOMAIN_TITLE[d] ?? d}</div>
              <ul className="space-y-1 text-sm">
                {tlist.filter((t) => t.domain === d).map((t) => {
                  const a = agg.get(t.id) ?? { total: 0, checked: 0, hidden: 0, draft: 0 };
                  return (
                    <li key={t.id} className="flex items-center justify-between gap-2">
                      <Link href={`/admin/olympiad/review?topic=${t.slug}`} className={t.slug === topic ? 'font-semibold underline' : 'hover:underline'}>{t.title}</Link>
                      <span className="text-xs text-slate-500">
                        ✓ {a.checked}/{a.total}{a.draft ? ` · жоба ${a.draft}` : ''}{a.hidden ? ` · жасырын ${a.hidden}` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </section>
      {sel && (
        <section className="card space-y-3">
          <h2 className="text-lg font-semibold">{sel.title}: {problems.length} есеп</h2>
          <ReviewList problems={problems} reports={[]} />
        </section>
      )}
    </div>
  );
}
