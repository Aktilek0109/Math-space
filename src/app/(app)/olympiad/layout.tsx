import Link from 'next/link';
import { requireOlympiad } from '@/lib/olympiad';

const SUBNAV = [
  { href: '/olympiad', label: 'Басты бет' },
  { href: '/olympiad/map', label: 'Оқу картасы' },
  { href: '/olympiad/bank', label: 'Есептер банкі' },
  { href: '/olympiad/practice', label: 'Жаттығу' },
  { href: '/olympiad/results', label: 'Менің нәтижелерім' },
];

/** ТЗ §3: бөлім тек рұқсаты барларға; тікелей URL арқылы да кіруге болмайды. */
export default async function OlympiadLayout({ children }: { children: React.ReactNode }) {
  await requireOlympiad();
  return (
    <div className="space-y-4">
      <nav aria-label="Олимпиада мәзірі" className="flex gap-1 overflow-x-auto border-b border-slate-200 pb-2 text-sm">
        {SUBNAV.map((l) => (
          <Link key={l.href} href={l.href} className="whitespace-nowrap rounded-md px-3 py-1.5 hover:bg-slate-100">{l.label}</Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
