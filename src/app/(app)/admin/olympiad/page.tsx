import type { Metadata } from 'next';
import { requireRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { OlympiadAdminPanel } from './OlympiadAdminPanel';

export const metadata: Metadata = { title: 'Олимпиада — рұқсат және топтар' };

export default async function OlympiadAdminPage() {
  await requireRole(['admin']);
  const admin = createAdminClient();
  const [{ data: students }, { data: teachers }, { data: access }, { data: groups }, { data: members }] = await Promise.all([
    admin.from('profiles').select('id, full_name, username, current_grade, is_active').eq('role', 'student').order('current_grade').order('full_name').limit(2000),
    admin.from('profiles').select('id, full_name').in('role', ['teacher', 'admin']).eq('is_active', true).order('full_name'),
    admin.from('olympiad_access').select('student_id, is_active, granted_at, revoked_at'),
    admin.from('olympiad_groups').select('id, name, teacher_id').order('created_at'),
    admin.from('olympiad_group_members').select('group_id, student_id'),
  ]);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Олимпиада: рұқсат және топтар</h1>
        <p className="text-sm text-slate-600">Бөлім әдепкіде барлық оқушыға жабық. Рұқсат берілген оқушының мәзірінде «Олимпиада» пайда болады; рұқсат жабылса, нәтижелері сақталады.</p>
      </div>
      <OlympiadAdminPanel
        students={(students ?? []) as { id: string; full_name: string; username: string; current_grade: number | null; is_active: boolean }[]}
        teachers={(teachers ?? []) as { id: string; full_name: string }[]}
        access={(access ?? []) as { student_id: string; is_active: boolean; granted_at: string; revoked_at: string | null }[]}
        groups={(groups ?? []) as { id: string; name: string; teacher_id: string | null }[]}
        members={(members ?? []) as { group_id: string; student_id: string }[]}
      />
    </div>
  );
}
