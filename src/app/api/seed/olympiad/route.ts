import { createHash } from 'node:crypto';
import { handler, json, ApiError } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import mvp from '@/data/olympiad-mvp-2026-11-30.json';

/**
 * Олимпиада мазмұнын жүктеу: GET /api/seed/olympiad?set=<жинақ>&token=<бір реттік токен>.
 * Қорғаныс — seed_tokens кестесінде purpose = 'seed:olympiad:<жинақ>'. Id-лер тұрақты, сондықтан қайта жүктеу — upsert.
 */
interface Topic {
  id: string; slug: string; domain: string; title: string; summary: string; theory: string; sort_order: number;
  prereq: string[]; examples: { problem: string; idea: string | null; solution: string; alt_solution: string | null; method: string }[];
}
interface Problem {
  id: string; topic_id: string; level: number; kind: string; text: string; marks: number; difficulty: number; type: string;
  answer: Record<string, unknown>; solution: string; rubric: unknown[]; hints: string[]; verify: string;
}
interface Pack { source: string; topics: Topic[]; problems: Problem[] }

const SETS: Record<string, Pack> = { 'mvp-2026-11-30': mvp as Pack };
const SUBJECT = '00000000-0000-0000-0000-000000000001';

export const maxDuration = 60;

function chunks<T>(a: T[], n = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
}

export const GET = handler(async (req: Request) => {
  const url = new URL(req.url);
  const name = url.searchParams.get('set') ?? '';
  const pack = SETS[name];
  const token = url.searchParams.get('token') ?? '';
  if (!pack || token.length < 32) throw new ApiError(404, 'Табылмады');
  const hash = createHash('sha256').update(token).digest('hex');
  const admin = createAdminClient();
  const { data: tok } = await admin
    .from('seed_tokens').select('token_hash, used_at')
    .eq('token_hash', hash).eq('purpose', `seed:olympiad:${name}`).maybeSingle();
  if (!tok || tok.used_at) throw new ApiError(404, 'Табылмады');
  await admin.from('seed_tokens').update({ used_at: new Date().toISOString() }).eq('token_hash', hash);

  const must = (e: { message: string } | null, what: string) => { if (e) throw new ApiError(500, `${what}: ${e.message}`); };
  const ids = pack.topics.map((t) => t.id);

  let r = await admin.from('olympiad_topics').upsert(
    pack.topics.map((t) => ({ id: t.id, slug: t.slug, domain: t.domain, title: t.title, summary: t.summary, theory: t.theory, sort_order: t.sort_order, status: 'published' })),
    { onConflict: 'id' });
  must(r.error, 'topics');
  r = await admin.from('olympiad_examples').delete().in('topic_id', ids); must(r.error, 'examples.delete');
  r = await admin.from('olympiad_examples').insert(pack.topics.flatMap((t) => t.examples.map((e, i) => ({ topic_id: t.id, sort_order: i, ...e }))));
  must(r.error, 'examples');
  r = await admin.from('olympiad_topic_prerequisites').delete().in('topic_id', ids); must(r.error, 'prereq.delete');
  const pre = pack.topics.flatMap((t) => t.prereq.map((p) => ({ topic_id: t.id, prereq_id: p })));
  if (pre.length) { r = await admin.from('olympiad_topic_prerequisites').insert(pre); must(r.error, 'prereq'); }

  for (const c of chunks(pack.problems)) {
    r = await admin.from('questions').upsert(c.map((p) => ({
      id: p.id, subject_id: SUBJECT, grade: 8, unit_id: null, body_json: { text: p.text }, question_type: p.type, marks: p.marks,
      difficulty: p.difficulty, exam_types: ['OLYMP'], component: `OL:${pack.topics.find((t) => t.id === p.topic_id)?.slug}`,
      status: 'published', source_kind: 'authored', source: pack.source,
    })), { onConflict: 'id' });
    must(r.error, 'questions');
    r = await admin.from('question_keys').upsert(c.map((p) => ({
      question_id: p.id, answer_json: p.answer, solution_json: { text: p.solution }, rubric_json: p.rubric,
    })), { onConflict: 'question_id' });
    must(r.error, 'keys');
    // Мұғалімнің шешімі (жариялау/жасыру/тексерілді) қайта жүктегенде сақталады: бар жолдарда verify_status өзгертілмейді
    const { data: ex } = await admin.from('olympiad_problems').select('question_id').in('question_id', c.map((p) => p.id));
    const have = new Set((ex ?? []).map((e) => e.question_id as string));
    const fresh = c.filter((p) => !have.has(p.id)), old = c.filter((p) => have.has(p.id));
    if (fresh.length) {
      r = await admin.from('olympiad_problems').insert(fresh.map((p) => ({
        question_id: p.id, topic_id: p.topic_id, level: p.level, kind: p.kind, grade: 8, verify_status: p.verify, source: 'Claude',
      })));
      must(r.error, 'problems.insert');
    }
    if (old.length) {
      r = await admin.from('olympiad_problems').upsert(old.map((p) => ({
        question_id: p.id, topic_id: p.topic_id, level: p.level, kind: p.kind, grade: 8, source: 'Claude',
      })), { onConflict: 'question_id' });
      must(r.error, 'problems.update');
    }
    r = await admin.from('olympiad_hints').upsert(c.flatMap((p) => p.hints.map((h, i) => ({ question_id: p.id, idx: i + 1, body: h }))), { onConflict: 'question_id,idx' });
    must(r.error, 'hints');
  }
  // Мәтіні өзгерген (жаңа id алған) ескі есептер оқушылардан жасырылады — жауаптар тарихы сақталады
  const keep = new Set(pack.problems.map((p) => p.id));
  const { data: mine } = await admin.from('questions').select('id').eq('source', pack.source).contains('exam_types', ['OLYMP']);
  const stale = ((mine ?? []) as { id: string }[]).map((q) => q.id).filter((id) => !keep.has(id));
  for (const c of chunks(stale)) {
    r = await admin.from('olympiad_problems').update({ verify_status: 'hidden' }).in('question_id', c);
    must(r.error, 'stale');
  }
  return json({ ok: true, topics: pack.topics.length, problems: pack.problems.length, hidden_stale: stale.length });
});
