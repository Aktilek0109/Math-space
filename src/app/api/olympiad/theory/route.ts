import { z } from 'zod';
import { handler, json, parseBody } from '@/lib/api';
import { apiOlympiad, markTheoryRead } from '@/lib/olympiad';

const Body = z.object({ topic_id: z.string().uuid() }).strict();

/** Теория оқылды деп белгілеу (прогресс картасы үшін). */
export const POST = handler(async (req: Request) => {
  const profile = await apiOlympiad();
  const { topic_id } = await parseBody(req, Body);
  await markTheoryRead(profile.id, topic_id);
  return json({ ok: true });
});
