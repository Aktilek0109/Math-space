'use client';

import { useState } from 'react';
import { apiFetch, failureText } from '@/lib/client-api';
import { ErrorBox } from '@/components/ErrorBox';

const DOMAINS: [string, string][] = [['number_theory', 'Сандар теориясы'], ['algebra', 'Алгебра'], ['geometry', 'Геометрия'], ['combinatorics', 'Комбинаторика']];
const LEVELS: [number, string][] = [[0, 'Аралас'], [1, '1 · Beginner'], [2, '2 · Explorer'], [3, '3 · Challenger'], [4, '4 · Expert'], [5, '5 · Master']];

export function MixedForm() {
  const [domains, setDomains] = useState<string[]>([]);
  const [level, setLevel] = useState(0);
  const [count, setCount] = useState(8);
  const [help, setHelp] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string[] | null>(null);
  async function start() {
    setBusy(true); setError(null);
    const res = await apiFetch<{ redirect: string }>('/api/olympiad/practice', { method: 'POST', json: { mode: help ? 'mixed' : 'nohelp', domains, level, count } });
    if (!res.ok) { setError(failureText(res.failure)); setBusy(false); return; }
    window.location.assign(res.data.redirect);
  }
  return (
    <section className="card space-y-3">
      <fieldset>
        <legend className="label">Бағыттар (ешқайсысы таңдалмаса — барлығы)</legend>
        <div className="flex flex-wrap gap-2">
          {DOMAINS.map(([v, l]) => (
            <label key={v} className="chip cursor-pointer">
              <input type="checkbox" className="mr-1" checked={domains.includes(v)} onChange={() => setDomains((d) => (d.includes(v) ? d.filter((x) => x !== v) : [...d, v]))} />{l}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="ol-level">Деңгей</label>
          <select id="ol-level" className="input" value={level} onChange={(e) => setLevel(Number(e.target.value))}>{LEVELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
        <div>
          <label className="label" htmlFor="ol-count">Есеп саны</label>
          <input id="ol-count" type="number" min={1} max={20} className="input" value={count} onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!help} onChange={(e) => setHelp(!e.target.checked)} /> Көмексіз режим</label>
      <ErrorBox lines={error} />
      <button className="btn btn-primary" onClick={start} disabled={busy}>{busy ? 'Дайындалуда…' : 'Аралас жаттығуды бастау'}</button>
    </section>
  );
}
