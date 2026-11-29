import { MathText } from './MathText';

type Block = { kind: 'h'; text: string } | { kind: 'ul'; items: string[] } | { kind: 'p'; text: string };

/**
 * Олимпиада теориясы, жол бойынша талданады:
 * «## » — тақырыпша, «- » — тізім элементі, бос жол — абзацты бөледі, $$…$$ — бөлек формула, **қалың**.
 */
function parse(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', text: para.join(' ') });
    if (list.length) blocks.push({ kind: 'ul', items: list });
    para = [];
    list = [];
  };
  const lines = text.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) { flush(); continue; }
    if (line.startsWith('## ')) { flush(); blocks.push({ kind: 'h', text: line.slice(3) }); continue; }
    if (line.startsWith('- ')) {
      if (para.length) { blocks.push({ kind: 'p', text: para.join(' ') }); para = []; }
      list.push(line.slice(2));
      continue;
    }
    // Тізім элементінің жалғасы (бос жолсыз келген жол)
    if (list.length && !line.startsWith('$$')) { list[list.length - 1] += ' ' + line; continue; }
    if (list.length) { blocks.push({ kind: 'ul', items: list }); list = []; }
    para.push(line);
  }
  flush();
  return blocks;
}

export function OlympText({ text }: { text: string }) {
  return (
    <div className="space-y-2 leading-relaxed">
      {parse(text).map((b, i) => {
        if (b.kind === 'h') return <h3 key={i} className="pt-2 font-semibold"><Rich text={b.text} /></h3>;
        if (b.kind === 'ul') return <ul key={i} className="list-disc space-y-1 pl-5">{b.items.map((t, j) => <li key={j}><Rich text={t} /></li>)}</ul>;
        return <p key={i}><Rich text={b.text} /></p>;
      })}
    </div>
  );
}

function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
  return <>{parts.map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <b key={i}><MathText text={p.slice(2, -2)} /></b> : <MathText key={i} text={p} />))}</>;
}
