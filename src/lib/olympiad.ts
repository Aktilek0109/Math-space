import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from './supabase/admin';
import { ApiError, apiUser } from './api';
import { isStaff, requireUser, type Profile } from './auth';
import { createRng, newSeed } from './generator';
import { persistSession, questionDrafts, type QuestionRow } from './sessions';
import type { OlympPracticeInput } from './validation';

export const OLYMP_DOMAINS: { slug: string; title: string; world: string }[] = [
  { slug: 'number_theory', title: 'Сандар теориясы', world: 'Number Theory' },
  { slug: 'algebra', title: 'Алгебра', world: 'Algebra' },
  { slug: 'geometry', title: 'Геометрия', world: 'Geometry' },
  { slug: 'combinatorics', title: 'Комбинаторика', world: 'Combinatorics' },
];
export const DOMAIN_TITLE: Record<string, string> = Object.fromEntries([...OLYMP_DOMAINS.map((d) => [d.slug, d.title]), ['proof', 'Дәлелдеу әдістері']]);
/** ТЗ §9: қиындық деңгейлері */
export const OLYMP_LEVELS: Record<number, string> = { 1: 'Beginner', 2: 'Explorer', 3: 'Challenger', 4: 'Expert', 5: 'Master' };
export const LEVEL_HINT: Record<number, string> = {
  1: 'әдісті түсіну', 2: 'өздігінен қолдану', 3: 'бірнеше қадам', 4: 'бірнеше әдіс', 5: 'стандартты емес идея',
};
export const STAGE_TITLE: Record<string, string> = { school: 'Мектепішілік', network: 'Желілік', republic: 'Республикалық', international: 'Халықаралық' };
export const TOPIC_STATUS: Record<string, string> = {
  locked: 'Басталмаған', available: 'Қолжетімді', in_progress: 'Орындалуда', in_review: 'Тексерілуде', mastered: 'Меңгерілген', needs_review: 'Қайталау қажет',
};

/** Олимпиада бөліміне рұқсат: мұғалім/әкімші — әрқашан, оқушы — әкімші ашқанда ғана (ТЗ §3). */
export const hasOlympiadAccess = cache(async (profile: Profile): Promise<boolean> => {
  if (isStaff(profile)) return true;
  if (!profile.is_active) return false;
  const { data } = await createAdminClient().from('olympiad_access').select('is_active').eq('student_id', profile.id).maybeSingle();
  return !!data?.is_active;
});

export async function requireOlympiad(): Promise<Profile> {
  const profile = await requireUser();
  if (!(await hasOlympiadAccess(profile))) redirect('/dashboard');
  return profile;
}

export async function apiOlympiad(): Promise<Profile> {
  const profile = await apiUser();
  if (!(await hasOlympiadAccess(profile))) throw new ApiError(403, 'Олимпиада бөліміне рұқсат жоқ');
  return profile;
}

export interface OlympTopic {
  id: string; slug: string; domain: string; title: string; summary: string; theory: string;
  grades: number[]; sort_order: number; status: string;
}

export async function loadTopics(db: SupabaseClient, includeDrafts: boolean): Promise<OlympTopic[]> {
  let q = db.from('olympiad_topics').select('id, slug, domain, title, summary, theory, grades, sort_order, status').order('sort_order');
  if (!includeDrafts) q = q.eq('status', 'published');
  const { data } = await q;
  return (data ?? []) as OlympTopic[];
}

export interface TopicStat { topic_id: string; attempted: number; correct: number; correct_no_hint: number; hinted: number; last_at: string | null }
export interface TopicProgress {
  topic_id: string; attempted: number; correct: number; correctNoHint: number; hinted: number;
  mastery: number | null; preliminary: boolean; status: keyof typeof TOPIC_STATUS; lastAt: string | null;
  proofAvg: number | null; pendingProofs: number;
}

/**
 * Меңгеру (ТЗ §16): көмексіз жаттығу 40%, дәлелдеу 30%, қорытынды сынақ 20%, қайталау 10%.
 * Қазір дерегі бар компоненттер ғана қосылады (салмақтары қайта нормаланады) — нәтиже «алдын ала» белгіленеді.
 * Кемінде 5 бірінші әрекетсіз меңгеру есептелмейді.
 */
export async function studentProgress(studentId: string, topicIds: string[]): Promise<Map<string, TopicProgress>> {
  const admin = createAdminClient();
  const [{ data: stats }, { data: subs }, { data: prog }] = await Promise.all([
    admin.rpc('olympiad_topic_stats', { p_student: studentId }),
    admin.from('olympiad_submissions').select('question_id, status, score, max_score').eq('student_id', studentId),
    admin.from('olympiad_progress').select('topic_id, theory_read_at').eq('student_id', studentId),
  ]);
  const byTopic = new Map<string, TopicStat>(((stats ?? []) as TopicStat[]).map((s) => [s.topic_id, s]));
  const read = new Set(((prog ?? []) as { topic_id: string; theory_read_at: string | null }[]).filter((p) => p.theory_read_at).map((p) => p.topic_id));
  const proofs = new Map<string, { sum: number; n: number; pending: number }>();
  const subRows = (subs ?? []) as { question_id: string; status: string; score: number | null; max_score: number }[];
  const qTopic = new Map<string, string>();
  if (subRows.length) {
    const { data: ops } = await admin.from('olympiad_problems').select('question_id, topic_id').in('question_id', [...new Set(subRows.map((r) => r.question_id))]);
    for (const o of (ops ?? []) as { question_id: string; topic_id: string }[]) qTopic.set(o.question_id, o.topic_id);
  }
  for (const s of subRows) {
    const t = qTopic.get(s.question_id);
    if (!t) continue;
    const p = proofs.get(t) ?? { sum: 0, n: 0, pending: 0 };
    if ((s.status === 'reviewed' || s.status === 'accepted') && s.score !== null) { p.sum += Number(s.score) / Number(s.max_score); p.n += 1; }
    if (s.status === 'submitted' || s.status === 'pending_review') p.pending += 1;
    proofs.set(t, p);
  }
  const out = new Map<string, TopicProgress>();
  for (const id of topicIds) {
    const s = byTopic.get(id);
    const pr = proofs.get(id);
    const attempted = s?.attempted ?? 0;
    const parts: [number, number][] = [];
    if (attempted >= 5) parts.push([0.4, (s!.correct_no_hint + 0.5 * (s!.correct - s!.correct_no_hint)) / attempted]);
    const proofAvg = pr && pr.n ? pr.sum / pr.n : null;
    if (proofAvg !== null) parts.push([0.3, proofAvg]);
    const w = parts.reduce((a, [k]) => a + k, 0);
    const mastery = w ? Math.round((parts.reduce((a, [k, v]) => a + k * v, 0) / w) * 100) : null;
    let status: TopicProgress['status'] = 'available';
    if (attempted > 0 || read.has(id)) status = 'in_progress';
    if (pr?.pending) status = 'in_review';
    if (mastery !== null && mastery >= 80) status = 'mastered';
    else if (mastery !== null && mastery < 40 && attempted >= 10) status = 'needs_review';
    out.set(id, {
      topic_id: id, attempted, correct: s?.correct ?? 0, correctNoHint: s?.correct_no_hint ?? 0, hinted: s?.hinted ?? 0,
      mastery, preliminary: mastery !== null && parts.length < 2, status, lastAt: s?.last_at ?? null, proofAvg, pendingProofs: pr?.pending ?? 0,
    });
  }
  return out;
}

export function masteryBand(m: number | null): string {
  if (m === null) return 'Дерек жеткіліксіз';
  if (m >= 80) return 'Меңгерілген';
  if (m >= 60) return 'Жақсы';
  if (m >= 40) return 'Қалыптасуда';
  return 'Бастапқы';
}

interface ProblemRow { question_id: string; topic_id: string; level: number; questions: QuestionRow }

/** Жаттығу (ТЗ §11): тақырыптық, аралас (әдіс көрсетілмейді), көмексіз, жеке есеп. */
export async function buildOlympPractice(profile: Profile, input: OlympPracticeInput) {
  const admin = createAdminClient();
  const topics = await loadTopics(admin, isStaff(profile));
  let topic: OlympTopic | undefined;
  let q = admin
    .from('olympiad_problems')
    .select('question_id, topic_id, level, questions!inner(id, unit_id, body_json, question_type, marks, difficulty, status, question_topics(topic_id))')
    .eq('kind', 'practice')
    .eq('questions.status', 'published');
  if (!isStaff(profile)) q = q.eq('verify_status', 'published');
  if (input.mode === 'single') {
    if (!input.question_id) throw new ApiError(400, 'Есеп көрсетілмеген');
    q = q.eq('question_id', input.question_id);
  } else if (input.mode === 'topic' || (input.mode === 'nohelp' && input.topic)) {
    topic = topics.find((t) => t.slug === input.topic);
    if (!topic) throw new ApiError(404, 'Тақырып табылмады');
    q = q.eq('topic_id', topic.id);
  } else {
    const allowed = topics.filter((t) => !input.domains?.length || input.domains.includes(t.domain as never)).map((t) => t.id);
    if (!allowed.length) throw new ApiError(409, 'Таңдалған бағыттарда тақырып жоқ');
    q = q.in('topic_id', allowed);
  }
  if (input.level) q = q.eq('level', input.level);
  const { data, error } = await q.limit(2000);
  if (error) throw error;
  const rows = (data ?? []) as unknown as ProblemRow[];
  if (!rows.length) throw new ApiError(409, 'Бұл таңдау бойынша жарияланған есеп әзірге жоқ');

  const seed = newSeed();
  const rng = createRng(seed);
  const pool = [...rows];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng.next() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const picked = pool.slice(0, input.mode === 'single' ? 1 : input.count);
  if (input.mode !== 'mixed') picked.sort((a, b) => a.level - b.level);
  const byId = new Map(picked.map((r) => [r.question_id, r.questions]));
  const drafts = await questionDrafts(admin, picked.map((r) => r.question_id), byId);
  const title = input.mode === 'single' ? 'жеке есеп'
    : input.mode === 'mixed' ? 'аралас жаттығу'
    : input.mode === 'nohelp' ? `көмексіз${topic ? ` · ${topic.title}` : ''}`
    : topic!.title;
  return persistSession(
    admin,
    {
      owner_id: profile.id,
      exam_type: 'OLYMP',
      // Көмексіз режим — кеңес пен шешім тек тапсырғаннан кейін (емтихан режимі)
      mode: input.mode === 'nohelp' ? 'exam' : 'practice',
      grade: Math.min(12, Math.max(8, profile.current_grade ?? 8)),
      parameters_json: { purpose: 'olympiad', olymp_mode: input.mode, topic: topic?.slug ?? null, level: input.level, title, count: picked.length },
      seed,
      time_limit_min: null,
    },
    drafts,
  );
}

/** Тақырыптың теориясы оқылды — прогреске белгі (бір рет). */
export async function markTheoryRead(studentId: string, topicId: string) {
  const admin = createAdminClient();
  await admin.from('olympiad_progress').upsert(
    { student_id: studentId, topic_id: topicId, theory_read_at: new Date().toISOString(), status: 'in_progress', updated_at: new Date().toISOString() },
    { onConflict: 'student_id,topic_id', ignoreDuplicates: true },
  );
}
