import { handler, json, parseBody } from '@/lib/api';
import { apiOlympiad, buildOlympPractice } from '@/lib/olympiad';
import { olympPracticeSchema } from '@/lib/validation';

export const POST = handler(async (req: Request) => {
  const profile = await apiOlympiad();
  const input = await parseBody(req, olympPracticeSchema);
  const id = await buildOlympPractice(profile, input);
  return json({ session_id: id, redirect: `/practice/${id}` }, 201);
});
