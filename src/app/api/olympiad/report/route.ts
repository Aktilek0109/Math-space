import { z } from 'zod';
import { apiUser, handler, json, parseBody, ApiError } from '@/lib/api';
import { apiOlympiad } from '@/lib/olympiad';
import { createAdminClient } from '@/lib/supabase/admin';

const KINDS = ['answer', 'statement', 'solution', 'hint', 'unclear', 'other'] as const;
const Post = z.object({ item_id: z.string().uuid(), kind: z.enum(KINDS), comment: z.string().trim().max(1000).optional() }).strict();
const Patch = z.object({ id: z.string().uuid(), status: z.enum(['open', 'fixed', 'rejected']), teacher_note: z.string().trim().max(1000).optional() }).strict();

/** Оқушы олимпиада есебіндегі қатені белгілейді (сессиядағы тапсырма арқылы). */
export const POST = handler(async (req: Request) => {
  const profile = await apiOlympiad();
  const { item_id, kind, comment } = await parseBody(req, Post);
  const admin = createAdminClient();
  const { data: item } = await admin
    .from('practice_items').select('question_id, practice_sessions!inner(owner_id, exam_type)').eq('id', item_id).maybeSingle();
  const sess = (item as { practice_sessions?: { owner_id: string; exam_type: string } } | null)?.practice_sessions;
  if (!item || !sess || sess.owner_id !== profile.id) throw new ApiError(404, 'Тапсырма табылмады');
  if (sess.exam_type !== 'OLYMP') throw new ApiError(400, 'Тек олимпиада есептері');
  const qid = (item as { question_id: string }).question_id;
  const { data: prev } = await admin.from('olympiad_reports').select('id').eq('question_id', qid).eq('reporter_id', profile.id).eq('status', 'open').maybeSingle();
  if (prev) {
    const { error } = await admin.from('olympiad_reports').update({ kind, comment: comment || null }).eq('id', prev.id);
    if (error) throw error;
    return json({ ok: true, updated: true });
  }
  const { count } = await admin.from('olympiad_reports').select('id', { count: 'exact', head: true }).eq('reporter_id', profile.id).gte('created_at', new Date(Date.now() - 86400000).toISOString());
  if ((count ?? 0) >= 30) throw new ApiError(429, 'Бір күнде 30-дан көп хабарлама жіберуге болмайды');
  const { error } = await admin.from('olympiad_reports').insert({ question_id: qid, reporter_id: profile.id, kind, comment: comment || null });
  if (error) throw error;
  return json({ ok: true }, 201);
});

/** Мұғалім хабарламаның күйін өзгертеді. */
export const PATCH = handler(async (req: Request) => {
  const profile = await apiUser(['teacher', 'admin']);
  const { id, status, teacher_note } = await parseBody(req, Patch);
  const admin = createAdminClient();
  const { error } = await admin.from('olympiad_reports').update({
    status, teacher_note: teacher_note || null,
    resolved_at: status === 'open' ? null : new Date().toISOString(), resolved_by: status === 'open' ? null : profile.id,
  }).eq('id', id);
  if (error) throw error;
  return json({ ok: true });
});
