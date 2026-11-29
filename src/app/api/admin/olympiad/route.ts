import { apiUser, audit, handler, json, parseBody, ApiError } from '@/lib/api';
import { createAdminClient } from '@/lib/supabase/admin';
import { olympAdminSchema } from '@/lib/validation';

/** Олимпиада бөлімі: рұқсат беру/тоқтату және топтар (тек әкімші, ТЗ §3). */
export const POST = handler(async (req: Request) => {
  const profile = await apiUser(['admin']);
  const input = await parseBody(req, olympAdminSchema);
  const admin = createAdminClient();
  const now = new Date().toISOString();
  switch (input.action) {
    case 'grant': {
      const { data: studs } = await admin.from('profiles').select('id').in('id', input.student_ids).eq('role', 'student');
      const ids = (studs ?? []).map((s) => s.id as string);
      if (!ids.length) throw new ApiError(400, 'Оқушы табылмады');
      const { error } = await admin.from('olympiad_access').upsert(
        ids.map((id) => ({ student_id: id, is_active: true, granted_by: profile.id, granted_at: now, revoked_at: null, updated_at: now })),
        { onConflict: 'student_id' },
      );
      if (error) throw error;
      await audit(profile.id, 'olympiad.grant', 'profile', undefined, { count: ids.length });
      return json({ ok: true, count: ids.length });
    }
    case 'revoke': {
      // Нәтижелер сақталады — тек рұқсат жабылады
      const { error } = await admin.from('olympiad_access').update({ is_active: false, revoked_at: now, updated_at: now }).in('student_id', input.student_ids);
      if (error) throw error;
      await audit(profile.id, 'olympiad.revoke', 'profile', undefined, { count: input.student_ids.length });
      return json({ ok: true });
    }
    case 'create_group': {
      const { data, error } = await admin.from('olympiad_groups').insert({ name: input.name, teacher_id: input.teacher_id ?? null, created_by: profile.id }).select('id').single();
      if (error) throw error;
      return json({ ok: true, id: data.id }, 201);
    }
    case 'update_group': {
      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.teacher_id !== undefined) patch.teacher_id = input.teacher_id;
      const { error } = await admin.from('olympiad_groups').update(patch).eq('id', input.group_id);
      if (error) throw error;
      return json({ ok: true });
    }
    case 'delete_group': {
      const { error } = await admin.from('olympiad_groups').delete().eq('id', input.group_id);
      if (error) throw error;
      return json({ ok: true });
    }
    case 'add_members': {
      const { error } = await admin.from('olympiad_group_members').upsert(
        input.student_ids.map((sid) => ({ group_id: input.group_id, student_id: sid })),
        { onConflict: 'group_id,student_id', ignoreDuplicates: true },
      );
      if (error) throw error;
      return json({ ok: true });
    }
    case 'remove_member': {
      const { error } = await admin.from('olympiad_group_members').delete().eq('group_id', input.group_id).eq('student_id', input.student_id);
      if (error) throw error;
      return json({ ok: true });
    }
  }
});
