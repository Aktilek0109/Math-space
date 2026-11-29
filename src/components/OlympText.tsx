import { MathText } from './MathText';

/** Олимпиада теориясы: бос жолмен бөлінген абзацтар, «## » тақырыпша, «- » тізім, **қалың**. */
export function OlympText({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="space-y-2">
      {blocks.map((b, i) => {
        if (b.startsWith('## ')) return <h3 key={i} className="pt-1 font-semibold">{b.slice(3)}</h3>;
        const lines = b.split('\n');
        if (lines.every((l) => l.startsWith('- '))) {
          return <ul key={i} className="list-disc space-y-1 pl-5">{lines.map((l, j) => <li key={j}><Rich text={l.slice(2)} /></li>)}</ul>;
        }
        return <p key={i}><Rich text={b} /></p>;
      })}
    </div>
  );
}

function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  return <>{parts.map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}><MathText text={p.slice(2, -2)} /></b> : <MathText key={i} text={p} />))}</>;
}
