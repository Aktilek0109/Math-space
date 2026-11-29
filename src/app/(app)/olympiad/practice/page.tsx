import type { Metadata } from 'next';
import { requireOlympiad } from '@/lib/olympiad';
import { MixedForm } from './MixedForm';

export const metadata: Metadata = { title: 'Олимпиада — жаттығу' };

export default async function OlympPracticePage() {
  await requireOlympiad();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Жаттығу</h1>
      <div className="card space-y-2 text-sm text-slate-700">
        <p><b>Аралас жаттығу</b> — әртүрлі тақырыптың есептері араласып келеді, шешу әдісі алдын ала айтылмайды. Олимпиадада ең маңызды қабілет — қай әдісті қолдану керегін өзің анықтау.</p>
        <p><b>Көмексіз режим</b> — кеңес жоқ, шешімдер барлық есепті тапсырғаннан кейін ғана ашылады.</p>
        <p>Бір тақырыпты жаттығу үшін <a href="/olympiad/map" className="underline">оқу картасынан</a> тақырыпты таңда.</p>
      </div>
      <MixedForm />
    </div>
  );
}
