import type { TeacherOption } from '@dah-pango/contracts';
import { redirect } from 'next/navigation';
import { PageShell } from '@/components/page-shell';
import { apiGet, apiGetPublic } from '@/lib/session';
import { SpecialClassForm, type ProgramChoice } from '../special-class-form';

export default async function NewSpecialClassPage() {
  const [teachers, catalog] = await Promise.all([
    apiGet<TeacherOption[]>('/attendance/teachers'),
    apiGetPublic<{ programs: ProgramChoice[] }>('/catalog'),
  ]);
  if (!teachers) redirect('/app');

  return (
    <PageShell title="Nueva clase especial" back="/app/especiales/gestion" intro="Una sola fecha, con su propia lista. Los estudiantes se inscriben desde la app y quien llegue sin inscribirse entra como visitante.">
      <SpecialClassForm teachers={teachers} programs={catalog.programs} />
    </PageShell>
  );
}
