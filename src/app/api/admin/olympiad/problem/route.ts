import { z } from 'zod';
import { apiUser, audit, handler, json, parseBody } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';

const Body = z.object({ question_id: z.string().uuid(), action: z.enum(['check', 'uncheck', 'publish', 'hide']) }).strict();

/** Мұғалім олимпиада есебін тексерді деп белгілейді, жариялайды немесе жасырады. */
export const POST = handler(async (req: Request) => {
  const profile = await apiUser(['teacher', 'admin']);
  const { question_id, action } = await parseBody(req, Body);
  const admin = createAdminClient();
  const now = new Date().toISOString();
  const patch: Record<string, unknown> =
    action === 'check' ? { teacher_checked: true, checked_by: profile.id, checked_at: now }
    : action === 'uncheck' ? { teacher_checked: false, checked_by: null, checked_at: null }
    : action === 'publish' ? { verify_status: 'published', teacher_checked: true, checked_by: profile.id, checked_at: now }
    : { verify_status: 'hidden' };
  const { error } = await admin.from('olympiad_problems').update(patch).eq('question_id', question_id);
  if (error) throw error;
  await audit(profile.id, `olympiad.problem.${action}`, 'question', question_id);
  return json({ ok: true });
});
