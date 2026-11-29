import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireOlympiad, loadTopics, studentProgress, masteryBand, DOMAIN_TITLE, OLYMP_LEVELS, LEVEL_HINT, TOPIC_STATUS } from '@/lib/olympiad';
import { isStaff } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { MathText } from '@/components/MathText';
import { OlympText } from '@/components/OlympText';
import { StartPractice } from '@/components/olympiad/StartPractice';
import { TheoryRead } from '@/components/olympiad/TheoryRead';

interface Example { id: string; problem: string; idea: string; solution: string; alt_solution: string | null; method: string }

/** ТЗ §8: теория → мысалдар → бастапқы жаттығу → күрделі жаттығу → дәлелдеу → BOSS. */
export default async function TopicPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const profile = await requireOlympiad();
  const staff = isStaff(profile);
  const admin = createAdminClient();
  const topics = await loadTopics(admin, staff);
  const t = topics.find((x) => x.slug === slug);
  if (!t) notFound();
  let pq = admin.from('olympiad_problems').select('level, kind').eq('topic_id', t.id);
  if (!staff) pq = pq.eq('verify_status', 'published');
  const [{ data: ex }, { data: probs }, { data: pr }] = await Promise.all([
    admin.from('olympiad_examples').select('id, problem, idea, solution, alt_solution, method').eq('topic_id', t.id).order('sort_order'),
    pq,
    admin.from('olympiad_progress').select('theory_read_at').eq('student_id', profile.id).eq('topic_id', t.id).maybeSingle(),
  ]);
  const counts = [0, 0, 0, 0, 0, 0];
  let proofs = 0;
  for (const p of (probs ?? []) as { level: number; kind: string }[]) { if (p.kind === 'practice') counts[p.level] += 1; else if (p.kind === 'proof') proofs += 1; }
  const prog = (await studentProgress(profile.id, [t.id])).get(t.id);
  const examples = (ex ?? []) as Example[];

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <nav className="text-sm text-slate-500"><Link href="/olympiad/map" className="underline">Оқу картасы</Link> › {DOMAIN_TITLE[t.domain]}</nav>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t.title}</h1>
        <div className="text-sm text-slate-600">{TOPIC_STATUS[prog?.status ?? 'available']} · меңгеру: {prog?.mastery === null || !prog ? masteryBand(null) : `${prog.mastery}% (${masteryBand(prog.mastery)}${prog.preliminary ? ', алдын ала' : ''})`}</div>
      </div>
      {t.status !== 'published' && <p className="card border-amber-300 bg-amber-50 text-sm text-amber-900">Жоба күйінде: оқушыларға әлі көрінбейді.</p>}

      <section className="card space-y-2">
        <h2 className="text-lg font-semibold">1. Теория</h2>
        <OlympText text={t.theory || t.summary} />
        <TheoryRead topicId={t.id} done={!!pr?.theory_read_at} />
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">2. Шешілген мысалдар</h2>
        {examples.map((e, i) => (
          <article key={e.id} className="card space-y-2">
            <div className="flex items-center gap-2"><span className="chip">{i + 1}-мысал</span>{e.method && <span className="text-xs text-slate-500">Әдіс: {e.method}</span>}</div>
            <OlympText text={e.problem} />
            <details>
              <summary className="cursor-pointer text-sm font-medium text-brand-700">Идея</summary>
              <div className="mt-1"><OlympText text={e.idea} /></div>
            </details>
            <details>
              <summary className="cursor-pointer text-sm font-medium text-brand-700">Қадамдық шешім</summary>
              <div className="mt-1"><OlympText text={e.solution} /></div>
            </details>
            {e.alt_solution && (
              <details>
                <summary className="cursor-pointer text-sm font-medium text-brand-700">Балама шешім</summary>
                <div className="mt-1"><OlympText text={e.alt_solution} /></div>
              </details>
            )}
          </article>
        ))}
        {!examples.length && <p className="text-sm text-slate-500">Мысалдар әзірленуде.</p>}
      </section>

      <section className="card space-y-3">
        <h2 className="text-lg font-semibold">3–4. Жаттығу</h2>
        <p className="text-sm text-slate-600">Деңгейді таңда. Жауап бергеннен кейін шешімі ашылады; үш сатылы кеңес балды азайтпайды, бірақ есеп «кеңеспен шығарылған» болып саналады.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {[1, 2, 3, 4, 5].map((l) => (
            <div key={l} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2">
              <div className="text-sm"><b>{l}. {OLYMP_LEVELS[l]}</b> <span className="text-slate-500">— {LEVEL_HINT[l]} · {counts[l]} есеп</span></div>
              {counts[l] > 0 && <StartPractice label="Бастау" body={{ mode: 'topic', topic: t.slug, level: l, count: Math.min(5, counts[l]) }} />}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <StartPractice label="Аралас деңгей (6 есеп)" className="btn btn-primary" body={{ mode: 'topic', topic: t.slug, level: 0, count: 6 }} />
          <StartPractice label="Көмексіз (кеңес пен шешім соңында)" body={{ mode: 'nohelp', topic: t.slug, level: 0, count: 5 }} />
        </div>
      </section>

      <section className="card space-y-1">
        <h2 className="text-lg font-semibold">5. Дәлелдеу</h2>
        <p className="text-sm text-slate-600">{proofs ? `${proofs} дәлелдеу есебі дайын.` : 'Дәлелдеу есептері дайындалуда.'} Шешімді дәптерге жазып, суретін жүктеу мүмкіндігі келесі кезеңде қосылады.</p>
      </section>
      <section className="card space-y-1">
        <h2 className="text-lg font-semibold">6. BOSS</h2>
        <p className="text-sm text-slate-600">Кеңессіз қорытынды бақылау (5 есеп, 60 минут) кейінгі кезеңде қосылады.</p>
      </section>
      <p className="text-xs text-slate-400"><MathText text={t.summary} /></p>
    </div>
  );
}
