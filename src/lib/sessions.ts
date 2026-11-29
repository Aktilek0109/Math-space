import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from './supabase/admin';
import { createClient } from './supabase/server';
import { ApiError, audit } from './api';
import type { Profile } from './auth';
import { selectByQuotas, splitEvenly, type Candidate, type Quota, type Shortage } from './assemble';
import { createRng, deriveSeed, newSeed, generateFromTemplate, getTemplate } from './generator';
import type { AnswerKey, PublicBody, QuestionType, RubricLine } from './generator/types';
import { gradeResponse, type ResponseValue } from './grading';
import type { MeskMockInput, PracticeGenerateInput } from './validation';
import { buildHint, hintFactor, MAX_HINT_LEVEL } from './hints';
import { recordOutcomes, pickReviewQuestions } from './mistakes';

const GRACE_MS = 30_000; // желі кідірісіне шегініс

interface ItemDraft {
  question_id: string | null;
  template_id: string | null;
  template_seed: number | null;
  question_type: QuestionType;
  public_snapshot_json: PublicBody;
  max_marks: number;
  unit_id: string | null;
  topic_id: string | null;
  key: { answer: AnswerKey; solution: { text: string }; rubric: RubricLine[] };
}

export interface QuestionRow {
  id: string;
  unit_id: string | null;
  body_json: PublicBody;
  question_type: QuestionType;
  marks: number;
  difficulty: number;
  question_topics: { topic_id: string }[];
}

// ---------------------------------------------------------------------------
// Банктен үміткерлерді жүктеу (кілтсіз)
// ---------------------------------------------------------------------------
async function loadCandidates(
  admin: SupabaseClient,
  f: { grade: number; examType: 'BZhB' | 'TZhB' | 'MESK' | 'OLYMP'; unitIds: string[]; topicIds?: string[]; component?: string },
) {
  // PostgREST бір сұраныста ең көбі 1000 жол береді — банк үлкен, сондықтан бетпе-бет жүктейміз,
  // ал тақырып сүзгісін базаның өзінде қолданамыз (әйтпесе тақырыптың есептері алғашқы 1000-ға кірмей қалады).
  const topicSel = f.topicIds?.length ? 'question_topics!inner(topic_id)' : 'question_topics(topic_id)';
  let rows: QuestionRow[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    let q = admin
      .from('questions')
      .select(`id, unit_id, body_json, question_type, marks, difficulty, ${topicSel}`)
      .eq('status', 'published')
      .eq('grade', f.grade)
      .contains('exam_types', [f.examType])
      .order('id')
      .range(from, from + 999);
    if (f.unitIds.length) q = q.in('unit_id', f.unitIds);
    if (f.component) q = q.eq('component', f.component);
    if (f.topicIds?.length) q = q.in('question_topics.topic_id', f.topicIds);
    const { data, error } = await q;
    if (error) throw error;
    const page = (data ?? []) as unknown as QuestionRow[];
    rows = rows.concat(page);
    if (page.length < 1000) break;
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const candidates: Candidate[] = rows.map((r) => ({
    id: r.id,
    unitId: r.unit_id,
    topicIds: r.question_topics.map((t) => t.topic_id),
    marks: Number(r.marks),
    difficulty: r.difficulty,
  }));
  return { candidates, byId };
}

export async function questionDrafts(admin: SupabaseClient, ids: string[], byId: Map<string, QuestionRow>): Promise<ItemDraft[]> {
  if (ids.length === 0) return [];
  const { data: keys, error } = await admin
    .from('question_keys')
    .select('question_id, answer_json, solution_json, rubric_json')
    .in('question_id', ids);
  if (error) throw error;
  const keyMap = new Map<string, any>((keys ?? []).map((k: any) => [k.question_id as string, k]));
  return ids.map((id) => {
    const q = byId.get(id)!;
    const k = keyMap.get(id);
    return {
      question_id: id,
      template_id: null,
      template_seed: null,
      question_type: q.question_type,
      public_snapshot_json: q.body_json,
      max_marks: Number(q.marks),
      unit_id: q.unit_id,
      topic_id: q.question_topics[0]?.topic_id ?? null,
      key: {
        answer: (k?.answer_json ?? {}) as AnswerKey,
        solution: (k?.solution_json ?? { text: '' }) as { text: string },
        rubric: (k?.rubric_json ?? []) as RubricLine[],
      },
    };
  });
}

export async function persistSession(
  admin: SupabaseClient,
  meta: {
    owner_id: string;
    exam_type: 'BZhB' | 'TZhB' | 'MESK' | 'OLYMP';
    mode: 'practice' | 'exam';
    grade: number;
    blueprint_id?: string | null;
    parameters_json: object;
    seed: number;
    time_limit_min?: number | null;
  },
  drafts: ItemDraft[],
) {
  const now = new Date();
  const deadline = meta.time_limit_min ? new Date(now.getTime() + meta.time_limit_min * 60_000) : null;
  const total = drafts.reduce((s, d) => s + d.max_marks, 0);

  const { data: session, error } = await admin
    .from('practice_sessions')
    .insert({
      ...meta,
      started_at: now.toISOString(),
      deadline_at: deadline?.toISOString() ?? null,
      total_marks: total,
    })
    .select('id')
    .single();
  if (error) throw error;

  try {
    const { data: items, error: itemsErr } = await admin
      .from('practice_items')
      .insert(
        drafts.map((d, i) => ({
          session_id: session.id,
          question_id: d.question_id,
          template_id: d.template_id,
          template_seed: d.template_seed,
          sequence_no: i + 1,
          question_type: d.question_type,
          public_snapshot_json: d.public_snapshot_json,
          max_marks: d.max_marks,
          unit_id: d.unit_id,
          topic_id: d.topic_id,
        })),
      )
      .select('id, sequence_no');
    if (itemsErr) throw itemsErr;

    const idBySeq = new Map(items!.map((it) => [it.sequence_no as number, it.id as string]));
    const { error: keysErr } = await admin.from('practice_item_keys').insert(
      drafts.map((d, i) => ({
        practice_item_id: idBySeq.get(i + 1),
        private_answer_json: d.key.answer,
        private_solution_json: d.key.solution,
        private_rubric_json: d.key.rubric,
      })),
    );
    if (keysErr) throw keysErr;
  } catch (e) {
    await admin.from('practice_sessions').delete().eq('id', session.id);
    throw e;
  }

  const templateIds = [...new Set(drafts.map((d) => d.template_id).filter(Boolean))] as string[];
  if (templateIds.length) await admin.rpc('increment_template_usage', { p_ids: templateIds });
  return session.id as string;
}

async function unitTitles(admin: SupabaseClient, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const { data } = await admin.from('units').select('id, title').in('id', ids);
  return new Map((data ?? []).map((u) => [u.id as string, u.title as string]));
}

async function describeShortages(admin: SupabaseClient, shortages: Shortage[]) {
  const titles = await unitTitles(admin, shortages.map((s) => s.label));
  return shortages.map((s) => ({
    ...s,
    label: titles.get(s.label) ?? s.label,
    message:
      s.unit === 'count'
        ? `«${titles.get(s.label) ?? s.label}»: ${s.needed} есеп керек, қолжетімдісі ${s.available}`
        : `«${titles.get(s.label) ?? s.label}»: ${s.needed} ұпай керек, жинауға болатыны ${s.available}`,
  }));
}

// ---------------------------------------------------------------------------
// БЖБ/ТЖБ (GEN-01..04)
// ---------------------------------------------------------------------------
export async function buildPracticeSession(profile: Profile, input: PracticeGenerateInput) {
  // ТЖБ — тек спецификация бойынша (35 балл): басқа параметрлер еленбейді
  if (input.exam_type === 'TZhB') return buildTzhbSession(profile, input);
  const admin = createAdminClient();
  const seed = newSeed();
  const rng = createRng(seed);

  const { candidates, byId } = await loadCandidates(admin, {
    grade: input.grade,
    examType: input.exam_type,
    unitIds: input.unit_ids,
    topicIds: input.topic_ids,
  });
  const quotas = splitEvenly(input.unit_ids, input.count, 'count', input.difficulty);
  // Күрделілік — қалау: таңдалған деңгейде жетпесе, ең жақын деңгейден толықтырылады
  const selection = selectByQuotas(candidates, quotas, rng, { difficultyFallback: true });
  const drafts = await questionDrafts(admin, selection.picked.map((p) => p.candidate.id), byId);

  // Жетіспегенін тексерілген үлгілерден толтыру
  let remaining: Shortage[] = [];
  if (selection.shortages.length && input.use_templates) {
    let tq = admin
      .from('generator_templates')
      .select('id, template_key, unit_id, topic_id, generation_code_version')
      .eq('status', 'published')
      .eq('grade', input.grade)
      .contains('exam_types', [input.exam_type]);
    if (input.unit_ids.length) tq = tq.in('unit_id', input.unit_ids);
    const { data: templates } = await tq;
    const usable = (templates ?? []).filter((t) => {
      const code = getTemplate(t.template_key as string);
      return code && code.version === t.generation_code_version;
    });

    for (const s of selection.shortages) {
      const forQuota = usable.filter((t) => quotas.find((q) => q.label === s.label)?.unitIds.length === 0 || t.unit_id === s.label);
      let missing = s.needed - s.available;
      for (let i = 0; missing > 0 && forQuota.length > 0; i++, missing--) {
        const t = forQuota[i % forQuota.length];
        const itemSeed = deriveSeed(seed, t.template_key as string, drafts.length);
        const g = generateFromTemplate(t.template_key as string, itemSeed);
        drafts.push({
          question_id: null,
          template_id: t.id as string,
          template_seed: itemSeed,
          question_type: g.questionType,
          public_snapshot_json: g.body,
          max_marks: g.marks,
          unit_id: (t.unit_id as string) ?? null,
          topic_id: (t.topic_id as string) ?? null,
          key: { answer: g.answer, solution: g.solution, rubric: g.rubric },
        });
      }
      if (missing > 0) remaining.push({ ...s, available: s.needed - missing });
    }
  } else {
    remaining = selection.shortages;
  }

  if (remaining.length) {
    throw new ApiError(409, 'Таңдалған шарттарға есеп жеткіліксіз', { shortages: await describeShortages(admin, remaining) });
  }

  const sessionId = await persistSession(
    admin,
    {
      owner_id: profile.id,
      exam_type: input.exam_type,
      mode: input.mode,
      grade: input.grade,
      parameters_json: { ...input, substituted: selection.substituted },
      seed,
      time_limit_min: input.time_limit_min ?? null,
    },
    drafts,
  );
  return { sessionId, substituted: selection.substituted };
}

// ---------------------------------------------------------------------------
// ТЖБ: спецификациядағы әр тапсырмаға (слотқа) банктен кездейсоқ бір нұсқа
// ---------------------------------------------------------------------------
export interface TzhbSlot { no: string; slot: string; marks: number; objective?: string; title?: string }

export async function loadTzhbBlueprint(admin: SupabaseClient, grade: number, term?: number) {
  let q = admin
    .from('exam_blueprints')
    .select('id, title, component, duration_min, total_marks, distribution_json')
    .eq('exam_type', 'TZhB')
    .eq('grade', grade)
    .eq('is_active', true)
    .order('component', { ascending: false })
    .limit(1);
  if (term) q = q.eq('component', `Q${term}`);
  const { data, error } = await q;
  if (error) throw error;
  return data?.[0] ?? null;
}

async function buildTzhbSession(profile: Profile, input: PracticeGenerateInput) {
  const admin = createAdminClient();
  const bp = await loadTzhbBlueprint(admin, input.grade, input.term);
  if (!bp) throw new ApiError(404, `${input.grade}-сыныпқа${input.term ? ` ${input.term}-тоқсан` : ''} ТЖБ спецификациясы әлі енгізілмеген`);
  const slots = (bp.distribution_json ?? []) as TzhbSlot[];
  const seed = newSeed();
  const rng = createRng(seed);

  const { data, error } = await admin
    .from('questions')
    .select('id, unit_id, body_json, question_type, marks, difficulty, component, question_topics(topic_id)')
    .eq('status', 'published')
    .eq('grade', input.grade)
    .contains('exam_types', ['TZhB'])
    .in('component', slots.map((s) => s.slot));
  if (error) throw error;
  const rows = (data ?? []) as unknown as (QuestionRow & { component: string })[];
  const byId = new Map<string, QuestionRow>(rows.map((r) => [r.id, r]));

  const picked: string[] = [];
  const missing: string[] = [];
  for (const s of slots) {
    const pool = rows.filter((r) => r.component === s.slot && Number(r.marks) === Number(s.marks));
    if (!pool.length) { missing.push(`${s.no}-тапсырма (${s.marks} балл)`); continue; }
    picked.push(rng.pick(pool).id);
  }
  if (missing.length) throw new ApiError(409, 'ТЖБ нұсқасын құрастыру мүмкін емес: банкте есеп жоқ', { shortages: missing.map((m) => ({ message: m })) });

  const drafts = await questionDrafts(admin, picked, byId);
  const total = drafts.reduce((a, d) => a + d.max_marks, 0);
  if (bp.total_marks && Math.abs(total - Number(bp.total_marks)) > 1e-9) throw new ApiError(500, `ТЖБ нұсқасының балы ${total}, спецификацияда ${bp.total_marks}`);

  const sessionId = await persistSession(
    admin,
    {
      owner_id: profile.id,
      exam_type: 'TZhB',
      mode: input.mode,
      grade: input.grade,
      blueprint_id: bp.id as string,
      parameters_json: { exam_type: 'TZhB', grade: input.grade, term: input.term ?? null, blueprint: bp.title, total_marks: total },
      seed,
      time_limit_min: (bp.duration_min as number) ?? 80,
    },
    drafts,
  );
  return { sessionId, substituted: 0 };
}

// ---------------------------------------------------------------------------
// МЭСК пробный (MESK-03..05)
// ---------------------------------------------------------------------------
export async function buildMeskMock(profile: Profile, input: MeskMockInput) {
  const admin = createAdminClient();
  let quotas: Quota[];
  let timeLimit = input.time_limit_min ?? null;
  let component = input.component;
  let unitIds = input.unit_ids;

  if (input.blueprint_id) {
    const { data: bp, error } = await admin
      .from('exam_blueprints')
      .select('*')
      .eq('id', input.blueprint_id)
      .eq('is_active', true)
      .single();
    if (error || !bp) throw new ApiError(404, 'Формат (blueprint) табылмады');
    // Мұғалімнің дайын нұсқасы: әр орын (slot) — questions.component, ретімен
    if (((bp.distribution_json ?? []) as { slot?: string }[]).some((d) => d.slot)) {
      return buildMeskSlotMock(admin, profile, input, bp);
    }
    const dist = (bp.distribution_json ?? []) as { unit_ids?: string[]; count?: number; marks?: number; difficulty?: number }[];
    quotas = dist.map((d, i) => ({
      label: d.unit_ids?.length === 1 ? d.unit_ids[0] : `Бөлік ${i + 1}`,
      unitIds: d.unit_ids ?? [],
      count: d.count,
      marks: d.marks,
      difficulty: d.difficulty,
    }));
    timeLimit = input.time_limit_min ?? bp.duration_min ?? null;
    component = bp.component ?? component;
    unitIds = (bp.allowed_unit_ids as string[]) ?? [];
  } else if (input.total_marks) {
    quotas = splitEvenly(unitIds, input.total_marks, 'marks', input.difficulty);
  } else {
    quotas = splitEvenly(unitIds, input.count!, 'count', input.difficulty);
  }

  const { candidates, byId } = await loadCandidates(admin, { grade: input.grade, examType: 'MESK', unitIds, component });

  let exclude = new Set<string>();
  if (input.no_repeat) {
    const { data: seen } = await admin
      .from('practice_items')
      .select('question_id, practice_sessions!inner(owner_id)')
      .eq('practice_sessions.owner_id', profile.id)
      .not('question_id', 'is', null);
    exclude = new Set((seen ?? []).map((r) => r.question_id as string));
  }

  // Қолжетімділікті санау (MESK-04: мүмкін конфигурацияны ғана ұсыну)
  const pool = candidates.filter((c) => !input.no_repeat || !exclude.has(c.id));
  const titles = await unitTitles(admin, [...new Set(pool.map((c) => c.unitId).filter(Boolean))] as string[]);
  const availability = [...titles.entries()].map(([id, title]) => {
    const inUnit = pool.filter((c) => c.unitId === id && (!input.difficulty || c.difficulty === input.difficulty));
    return { unit_id: id, title, count: inUnit.length, marks: inUnit.reduce((s, c) => s + c.marks, 0) };
  });

  const seed = newSeed();
  const selection = selectByQuotas(candidates, quotas, createRng(seed), { excludeIds: exclude, strictExclude: input.no_repeat });

  if (input.preview) {
    return {
      preview: true as const,
      availability,
      total_available: pool.length,
      shortages: await describeShortages(admin, selection.shortages),
    };
  }
  if (selection.shortages.length) {
    throw new ApiError(409, 'Пробный толық құрастырылмады', {
      shortages: await describeShortages(admin, selection.shortages),
      availability,
    });
  }

  const drafts = await questionDrafts(admin, selection.picked.map((p) => p.candidate.id), byId);
  const sessionId = await persistSession(
    admin,
    {
      owner_id: profile.id,
      exam_type: 'MESK',
      mode: input.mode,
      grade: input.grade,
      blueprint_id: input.blueprint_id ?? null,
      parameters_json: { ...input, component },
      seed,
      time_limit_min: timeLimit,
    },
    drafts,
  );
  return { preview: false as const, sessionId };
}

/** МЭСК: орындары (slot) бекітілген нұсқа — мұғалімнің сынақ нұсқасы сол ретімен. */
async function buildMeskSlotMock(admin: SupabaseClient, profile: Profile, input: MeskMockInput, bp: any) {
  const slots = (bp.distribution_json ?? []) as TzhbSlot[];
  const { data, error } = await admin
    .from('questions')
    .select('id, unit_id, body_json, question_type, marks, difficulty, component, question_topics(topic_id)')
    .eq('status', 'published')
    .eq('grade', input.grade)
    .contains('exam_types', ['MESK'])
    .in('component', slots.map((s) => s.slot));
  if (error) throw error;
  const rows = (data ?? []) as unknown as (QuestionRow & { component: string })[];
  const byId = new Map<string, QuestionRow>(rows.map((r) => [r.id, r]));
  const seed = newSeed();
  const rng = createRng(seed);
  const picked: string[] = [];
  const missing: string[] = [];
  for (const s of slots) {
    const pool = rows.filter((r) => r.component === s.slot && Number(r.marks) === Number(s.marks));
    if (!pool.length) { missing.push(`${s.no}-есеп (${s.marks} балл)`); continue; }
    picked.push(rng.pick(pool).id);
  }
  const total = slots.reduce((a, s) => a + Number(s.marks), 0);
  if (input.preview) {
    return {
      preview: true as const,
      availability: [{ unit_id: bp.id as string, title: bp.title as string, count: slots.length - missing.length, marks: total }],
      total_available: slots.length - missing.length,
      shortages: missing.map((m) => ({ message: `Банкте жоқ: ${m}` })),
    };
  }
  if (missing.length) throw new ApiError(409, 'Нұсқаны құрастыру мүмкін емес: банкте есеп жоқ', { shortages: missing.map((m) => ({ message: m })) });
  const drafts = await questionDrafts(admin, picked, byId);
  const sessionId = await persistSession(
    admin,
    {
      owner_id: profile.id,
      exam_type: 'MESK',
      mode: input.mode,
      grade: input.grade,
      blueprint_id: bp.id as string,
      parameters_json: { ...input, component: bp.component, blueprint: bp.title, total_marks: total },
      seed,
      time_limit_min: (bp.duration_min as number) ?? input.time_limit_min ?? 90,
    },
    drafts,
  );
  return { preview: false as const, sessionId };
}

// ---------------------------------------------------------------------------
// Сессияны оқу (кілтсіз), жауап сақтау, ашу, тапсыру
// ---------------------------------------------------------------------------
export interface SessionRow {
  id: string;
  owner_id: string;
  exam_type: 'BZhB' | 'TZhB' | 'MESK' | 'OLYMP';
  mode: 'practice' | 'exam';
  grade: number;
  status: 'in_progress' | 'submitting' | 'submitted' | 'graded';
  started_at: string;
  deadline_at: string | null;
  submitted_at: string | null;
  total_marks: number;
  parameters_json?: Record<string, unknown> | null;
}

/** RLS арқылы қолжетімділікті тексеріп сессияны алу (иесі не рұқсаты бар мұғалім). */
export async function getVisibleSession(sessionId: string): Promise<SessionRow> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('practice_sessions')
    .select('id, owner_id, exam_type, mode, grade, status, started_at, deadline_at, submitted_at, total_marks, parameters_json')
    .eq('id', sessionId)
    .maybeSingle();
  if (!data) throw new ApiError(404, 'Сынақ табылмады');
  return data as SessionRow;
}

const isExpired = (s: Pick<SessionRow, 'deadline_at'>, graceMs = 0) =>
  !!s.deadline_at && Date.now() > new Date(s.deadline_at).getTime() + graceMs;

/** Оқушыға арналған көрініс: шарттар + өз жауаптары. Кілттер тек аяқталғаннан кейін. */
export async function loadSessionView(sessionId: string, profile: Profile) {
  let session = await getVisibleSession(sessionId);

  // Мерзімі өтсе — автоматты тапсыру (MESK-05, 6-бөлім 6-қадам)
  if (session.status === 'in_progress' && isExpired(session, GRACE_MS)) {
    await finalizeSession(session.id, null);
    session = await getVisibleSession(sessionId);
  }

  const supabase = await createClient();
  const { data: items } = await supabase
    .from('practice_items')
    .select('id, question_id, sequence_no, question_type, public_snapshot_json, max_marks, unit_id, topic_id')
    .eq('session_id', sessionId)
    .order('sequence_no');
  const qIds = [...new Set((items ?? []).map((i) => i.question_id as string | null).filter(Boolean))] as string[];
  const { data: qTools } = qIds.length ? await createAdminClient().from('questions').select('id, tool').in('id', qIds) : { data: [] };
  const toolOf = new Map(((qTools ?? []) as { id: string; tool: string | null }[]).map((q) => [q.id, q.tool]));
  const { data: responses } = await supabase
    .from('responses')
    .select('id, session_item_id, response_json, revealed, awarded_marks, marking_state')
    .in('session_item_id', (items ?? []).map((i) => i.id as string));

  const respByItem = new Map<string, any>((responses ?? []).map((r: any) => [r.session_item_id as string, r]));
  const finished = session.status === 'submitted' || session.status === 'graded';

  // Кілттер: тапсырылған сессияда барлығы; жаттығуда — тек ашылған тапсырмалар
  const revealIds = (items ?? [])
    .filter((it) => finished || respByItem.get(it.id as string)?.revealed)
    .map((it) => it.id as string);
  let keys = new Map<string, { answer: AnswerKey; solution: { text: string }; rubric: RubricLine[] }>();
  if (revealIds.length) {
    const { data: k } = await createAdminClient()
      .from('practice_item_keys')
      .select('practice_item_id, private_answer_json, private_solution_json, private_rubric_json')
      .in('practice_item_id', revealIds);
    keys = new Map(
      (k ?? []).map((row) => [
        row.practice_item_id as string,
        {
          answer: row.private_answer_json as AnswerKey,
          solution: row.private_solution_json as { text: string },
          rubric: row.private_rubric_json as RubricLine[],
        },
      ]),
    );
  }

  let result = null;
  if (finished) {
    const { data } = await supabase.from('results').select('*').eq('session_id', sessionId).maybeSingle();
    result = data;
  }

  return {
    session,
    isOwner: session.owner_id === profile.id,
    finished,
    result,
    items: (items ?? []).map((it) => {
      const r = respByItem.get(it.id as string);
      return {
        id: it.id as string,
        response_id: (r?.id as string | undefined) ?? null,
        sequence_no: it.sequence_no as number,
        question_type: it.question_type as QuestionType,
        body: it.public_snapshot_json as PublicBody,
        max_marks: Number(it.max_marks),
        response: (r?.response_json ?? null) as ResponseValue | null,
        revealed: !!r?.revealed,
        awarded_marks: r?.awarded_marks == null ? null : Number(r.awarded_marks),
        marking_state: (r?.marking_state as string | null) ?? null,
        key: keys.get(it.id as string) ?? null,
        tool: (toolOf.get(it.question_id as string) ?? null) as 'calc' | 'graph' | 'board' | null,
      };
    }),
  };
}

async function ownedOpenSession(sessionId: string, profile: Profile) {
  const session = await getVisibleSession(sessionId);
  if (session.owner_id !== profile.id) throw new ApiError(403, 'Бұл сынақ сіздікі емес');
  if (session.status !== 'in_progress') throw new ApiError(409, 'Сынақ аяқталған');
  if (isExpired(session, GRACE_MS)) {
    await finalizeSession(session.id, null);
    throw new ApiError(409, 'Уақыт бітті, сынақ автоматты тапсырылды');
  }
  return session;
}

export async function saveResponses(sessionId: string, profile: Profile, rows: { item_id: string; response: ResponseValue }[]) {
  await ownedOpenSession(sessionId, profile);
  const admin = createAdminClient();
  const ids = rows.map((r) => r.item_id);
  const [{ data: items }, { data: existing }] = await Promise.all([
    admin.from('practice_items').select('id').eq('session_id', sessionId).in('id', ids),
    admin.from('responses').select('session_item_id, revealed').in('session_item_id', ids),
  ]);
  const valid = new Set((items ?? []).map((i) => i.id as string));
  const locked = new Set<string>((existing ?? []).filter((r: any) => r.revealed).map((r: any) => r.session_item_id as string));
  const toSave = rows.filter((r) => valid.has(r.item_id) && !locked.has(r.item_id));
  if (toSave.length !== rows.length && toSave.length === 0) throw new ApiError(400, 'Тапсырмалар жарамсыз не құлыпталған');
  if (toSave.length) {
    const { error } = await admin.from('responses').upsert(
      toSave.map((r) => ({ session_item_id: r.item_id, user_id: profile.id, response_json: r.response })),
      { onConflict: 'session_item_id' },
    );
    if (error) throw error;
  }
  return { saved: toSave.length, skipped: rows.length - toSave.length };
}

/** Жаттығу режимі: жауап берілгеннен кейін бір тапсырманың кілтін ашу (MESK-05). */
export async function revealItem(sessionId: string, itemId: string, profile: Profile) {
  const session = await ownedOpenSession(sessionId, profile);
  if (session.mode !== 'practice') throw new ApiError(403, 'Емтихан режимінде жауап тапсырғаннан кейін ашылады');
  const admin = createAdminClient();
  const [{ data: item }, { data: resp }, { data: key }] = await Promise.all([
    admin.from('practice_items').select('id, question_id, question_type, max_marks').eq('id', itemId).eq('session_id', sessionId).single(),
    admin.from('responses').select('id, response_json, revealed, hints_used').eq('session_item_id', itemId).maybeSingle(),
    admin.from('practice_item_keys').select('*').eq('practice_item_id', itemId).single(),
  ]);
  if (!item || !key) throw new ApiError(404, 'Тапсырма табылмады');
  if (!resp) throw new ApiError(400, 'Алдымен жауабыңызды сақтаңыз');

  const answer = key.private_answer_json as AnswerKey;
  const g = gradeResponse(item.question_type as QuestionType, answer, resp.response_json as ResponseValue, Number(item.max_marks));
  const hints = Number(resp.hints_used ?? 0);
  const awarded = g.awarded === null ? null : Math.round(g.awarded * hintFactor(hints) * 100) / 100;
  await admin
    .from('responses')
    .update({ revealed: true, awarded_marks: awarded, marking_state: g.state === 'pending' ? 'self' : g.state })
    .eq('id', resp.id);
  if (!resp.revealed && (session.parameters_json as Record<string, unknown> | null)?.purpose !== 'review') {
    try {
      await recordOutcomes(admin, session.owner_id, session.parameters_json ?? null, [
        { question_id: item.question_id as string | null, awarded, max: Number(item.max_marks), hints, steps: (resp.response_json as ResponseValue)?.steps },
      ]);
    } catch { /* қателер журналы негізгі әрекетке кедергі болмауы керек */ }
  }

  return {
    correct: g.correct,
    awarded,
    hints_used: hints,
    answer,
    solution: key.private_solution_json,
    rubric: key.private_rubric_json,
  };
}

/**
 * Тапсыру — idempotent (AC-09): status in_progress → submitting атомарлы түрде
 * «ұсталады»; results.session_id UNIQUE қос бағалауға жол бермейді.
 */
export async function finalizeSession(sessionId: string, actorId: string | null) {
  const admin = createAdminClient();
  const { data: claimed } = await admin
    .from('practice_sessions')
    .update({ status: 'submitting' })
    .eq('id', sessionId)
    .eq('status', 'in_progress')
    .select('id, owner_id, deadline_at, parameters_json')
    .maybeSingle();

  if (!claimed) {
    const { data: existing } = await admin.from('results').select('*').eq('session_id', sessionId).maybeSingle();
    if (existing) return { result: existing, alreadySubmitted: true };
    throw new ApiError(409, 'Сынақ тапсырылып жатыр, бір сәттен кейін жаңартыңыз');
  }

  try {
    const [{ data: items }, { data: keys }, { data: responses }] = await Promise.all([
      admin.from('practice_items').select('id, question_id, question_type, max_marks, unit_id, topic_id').eq('session_id', sessionId),
      admin
        .from('practice_item_keys')
        .select('practice_item_id, private_answer_json, practice_items!inner(session_id)')
        .eq('practice_items.session_id', sessionId),
      admin
        .from('responses')
        .select('id, session_item_id, response_json, revealed, hints_used, awarded_marks, marking_state, practice_items!inner(session_id)')
        .eq('practice_items.session_id', sessionId),
    ]);
    const keyMap = new Map<string, AnswerKey>((keys ?? []).map((k: any) => [k.practice_item_id as string, k.private_answer_json as AnswerKey]));
    const respMap = new Map<string, any>((responses ?? []).map((r: any) => [r.session_item_id as string, r]));

    let earned = 0;
    let possible = 0;
    let pending = false;
    const byUnit = new Map<string, { earned: number; possible: number }>();
    const wrongTopics = new Set<string>();
    const itemFeedback: { item_id: string; correct: boolean | null; awarded: number | null; max: number }[] = [];
    const now = new Date().toISOString();
    const upserts: object[] = [];
    const outcomes: { question_id: string | null; awarded: number | null; max: number; hints: number; steps?: string[] }[] = [];

    for (const it of items ?? []) {
      const max = Number(it.max_marks);
      const r = respMap.get(it.id as string);
      const g = gradeResponse(it.question_type as QuestionType, keyMap.get(it.id as string) ?? {}, r?.response_json as ResponseValue, max);
      // Бос ашық жауап → 0, тексеруді күтпейді
      const emptyOpen = g.state === 'pending' && !(r?.response_json as ResponseValue | undefined)?.text && !(r?.response_json as ResponseValue | undefined)?.parts;
      const awarded = emptyOpen ? 0 : g.awarded === null ? null : Math.round(g.awarded * hintFactor(r?.hints_used) * 100) / 100;
      const state = emptyOpen ? 'auto' : g.state;
      if (state === 'pending') pending = true;

      possible += max;
      earned += awarded ?? 0;
      const u = byUnit.get((it.unit_id as string) ?? '—') ?? { earned: 0, possible: 0 };
      u.earned += awarded ?? 0;
      u.possible += max;
      byUnit.set((it.unit_id as string) ?? '—', u);
      if (g.correct === false && it.topic_id) wrongTopics.add(it.topic_id as string);
      itemFeedback.push({ item_id: it.id as string, correct: emptyOpen ? false : g.correct, awarded, max });
      if (!r?.revealed || (claimed.parameters_json as Record<string, unknown> | null)?.purpose === 'review') {
        outcomes.push({ question_id: (it.question_id as string) ?? null, awarded, max, hints: Number(r?.hints_used ?? 0), steps: (r?.response_json as ResponseValue | undefined)?.steps });
      }

      upserts.push({
        session_item_id: it.id,
        user_id: claimed.owner_id,
        response_json: r?.response_json ?? {},
        revealed: r?.revealed ?? false,
        awarded_marks: awarded,
        marking_state: state,
        submitted_at: now,
      });
    }

    if (upserts.length) {
      const { error } = await admin.from('responses').upsert(upserts, { onConflict: 'session_item_id' });
      if (error) throw error;
    }

    const titles = await unitTitles(admin, [...byUnit.keys()].filter((k) => k !== '—'));
    const percent = possible > 0 ? Math.round((earned / possible) * 10000) / 100 : 0;
    const { data: result, error: resErr } = await admin
      .from('results')
      .upsert(
        {
          session_id: sessionId,
          user_id: claimed.owner_id,
          marks_earned: earned,
          marks_possible: possible,
          percent,
          pending_manual: pending,
          feedback_json: {
            by_unit: [...byUnit.entries()].map(([id, v]) => ({ unit_id: id, title: titles.get(id) ?? 'Бөлімсіз', ...v })),
            wrong_topic_ids: [...wrongTopics],
            items: itemFeedback,
          },
        },
        { onConflict: 'session_id', ignoreDuplicates: true },
      )
      .select('*')
      .maybeSingle();
    if (resErr) throw resErr;

    await admin
      .from('practice_sessions')
      .update({ status: pending ? 'submitted' : 'graded', submitted_at: now })
      .eq('id', sessionId);
    await audit(actorId, actorId ? 'session.submit' : 'session.auto_submit', 'practice_session', sessionId, { earned, possible });
    try { await recordOutcomes(admin, claimed.owner_id as string, (claimed.parameters_json as Record<string, unknown>) ?? null, outcomes); } catch { /* */ }

    return { result, alreadySubmitted: false };
  } catch (e) {
    // Қате болса, қайта тапсыруға мүмкіндік беру
    await admin.from('practice_sessions').update({ status: 'in_progress' }).eq('id', sessionId).eq('status', 'submitting');
    throw e;
  }
}

/** Мұғалім ашық жауапты бағалайды. */
export async function gradeManually(responseId: string, marks: number, grader: Profile) {
  const admin = createAdminClient();
  const { data: resp } = await admin
    .from('responses')
    .select('id, user_id, session_item_id, practice_items!inner(max_marks, session_id)')
    .eq('id', responseId)
    .single();
  if (!resp) throw new ApiError(404, 'Жауап табылмады');
  const item = resp.practice_items as unknown as { max_marks: number; session_id: string };
  if (marks < 0 || marks > Number(item.max_marks)) throw new ApiError(400, 'Ұпай шектен тыс');

  // Мұғалімнің осы оқушыны көру құқығын RLS арқылы тексеру
  const supabase = await createClient();
  const { data: visible } = await supabase.from('profiles').select('id').eq('id', resp.user_id).maybeSingle();
  if (!visible) throw new ApiError(403, 'Бұл оқушыға рұқсат жоқ');

  await admin.from('responses').update({ awarded_marks: marks, marking_state: 'manual' }).eq('id', responseId);

  // Нәтижені қайта есептеу
  const { data: all } = await admin
    .from('responses')
    .select('awarded_marks, marking_state, practice_items!inner(session_id)')
    .eq('practice_items.session_id', item.session_id);
  const earned = (all ?? []).reduce((s, r) => s + Number(r.awarded_marks ?? 0), 0);
  const pending = (all ?? []).some((r) => r.marking_state === 'pending');
  const { data: res } = await admin.from('results').select('marks_possible').eq('session_id', item.session_id).single();
  const possible = Number(res?.marks_possible ?? 0);
  await admin
    .from('results')
    .update({ marks_earned: earned, pending_manual: pending, percent: possible ? Math.round((earned / possible) * 10000) / 100 : 0 })
    .eq('session_id', item.session_id);
  if (!pending) await admin.from('practice_sessions').update({ status: 'graded' }).eq('id', item.session_id);
  await audit(grader.id, 'response.manual_grade', 'response', responseId, { marks });
}

/** Сатылы көмек: келесі сатыны ашу (тек жаттығу режимі). */
export async function hintItem(sessionId: string, itemId: string, profile: Profile, level: number) {
  const session = await ownedOpenSession(sessionId, profile);
  if (session.mode !== 'practice') throw new ApiError(403, 'Емтихан режимінде көмек жоқ');
  const admin = createAdminClient();
  const [{ data: item }, { data: resp }, { data: key }] = await Promise.all([
    admin.from('practice_items').select('id, question_id').eq('id', itemId).eq('session_id', sessionId).single(),
    admin.from('responses').select('id, hints_used, revealed').eq('session_item_id', itemId).maybeSingle(),
    admin.from('practice_item_keys').select('private_solution_json').eq('practice_item_id', itemId).single(),
  ]);
  if (!item || !key) throw new ApiError(404, 'Тапсырма табылмады');
  if (resp?.revealed) throw new ApiError(409, 'Шешімі ашылған');
  if (session.exam_type === 'OLYMP') return olympiadHint(admin, profile.id, itemId, item.question_id as string, level);
  const used = Number(resp?.hints_used ?? 0);
  const lvl = Math.max(1, Math.min(MAX_HINT_LEVEL, level));
  if (lvl > used + 1) throw new ApiError(400, 'Алдымен алдыңғы көмекті ашыңыз');
  let codes: string[] = [];
  if (item.question_id) {
    const { data: objs } = await admin.from('question_objectives').select('weight, learning_objectives(code)').eq('question_id', item.question_id);
    codes = ((objs ?? []) as unknown as { weight: number; learning_objectives: { code: string } | null }[])
      .sort((a, b) => Number(b.weight) - Number(a.weight)).map((o) => o.learning_objectives?.code).filter(Boolean) as string[];
  }
  const hints: { level: number; text: string }[] = [];
  const upto = Math.max(lvl, used);
  for (let k = 1; k <= upto; k++) hints.push({ level: k, text: buildHint(k, { objectiveCodes: codes, solutionText: (key.private_solution_json as { text?: string })?.text ?? '' }) });
  if (upto > used) {
    if (resp) await admin.from('responses').update({ hints_used: upto }).eq('id', resp.id);
    else await admin.from('responses').insert({ session_item_id: itemId, user_id: profile.id, response_json: {}, hints_used: upto });
  }
  return { hints_used: upto, hints };
}

/**
 * Олимпиада: үш сатылы кеңес (бағыт → негізгі идея → аралық қадам). Балл азаймайды —
 * әр ашылу olympiad_hint_reveals-ке жазылады, көмекпен/көмексіз есептер бөлек саналады.
 */
async function olympiadHint(admin: SupabaseClient, studentId: string, itemId: string, questionId: string, level: number) {
  const { data: rows } = await admin.from('olympiad_hints').select('idx, body').eq('question_id', questionId).order('idx');
  const all = (rows ?? []) as { idx: number; body: string }[];
  if (!all.length) throw new ApiError(404, 'Бұл есепке кеңес жоқ');
  const { data: seen } = await admin.from('olympiad_hint_reveals').select('idx').eq('practice_item_id', itemId).eq('student_id', studentId);
  const used = Math.max(0, ...((seen ?? []) as { idx: number }[]).map((r) => Number(r.idx)));
  const lvl = Math.max(1, Math.min(all.length, level));
  if (lvl > used + 1) throw new ApiError(400, 'Алдымен алдыңғы кеңесті ашыңыз');
  if (lvl > used) {
    await admin.from('olympiad_hint_reveals').upsert(
      { student_id: studentId, question_id: questionId, practice_item_id: itemId, idx: lvl },
      { onConflict: 'student_id,question_id,practice_item_id,idx', ignoreDuplicates: true },
    );
  }
  const upto = Math.max(lvl, used);
  return { hints_used: upto, max: all.length, hints: all.filter((h) => h.idx <= upto).map((h) => ({ level: h.idx, text: h.body })) };
}

/** Қателермен жұмыс: бүгінгі қайталау сессиясы. */
export async function buildReviewSession(profile: Profile) {
  const admin = createAdminClient();
  const { picks, grade } = await pickReviewQuestions(admin, profile.id);
  if (!picks.length) throw new ApiError(409, 'Бүгін қайталайтын есеп жоқ');
  const ids = picks.map((p) => p.question_id);
  const { data, error } = await admin.from('questions').select('id, unit_id, body_json, question_type, marks, difficulty, question_topics(topic_id)').in('id', ids);
  if (error) throw error;
  const byId = new Map(((data ?? []) as unknown as QuestionRow[]).map((r) => [r.id, r]));
  const drafts = await questionDrafts(admin, ids.filter((i) => byId.has(i)), byId);
  const sessionId = await persistSession(
    admin,
    { owner_id: profile.id, exam_type: 'BZhB', mode: 'practice', grade: grade ?? 9, parameters_json: { purpose: 'review', title: 'Қателермен жұмыс', review: picks }, seed: newSeed() },
    drafts,
  );
  return { sessionId };
}
