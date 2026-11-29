'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/client-api';

export function TheoryRead({ topicId, done }: { topicId: string; done: boolean }) {
  const [ok, setOk] = useState(done);
  if (ok) return <span className="text-sm text-emerald-700">✓ Теория оқылды</span>;
  return (
    <button type="button" className="btn btn-secondary" onClick={async () => { const r = await apiFetch('/api/olympiad/theory', { method: 'POST', json: { topic_id: topicId } }); if (r.ok) setOk(true); }}>
      Теорияны оқып шықтым
    </button>
  );
}
