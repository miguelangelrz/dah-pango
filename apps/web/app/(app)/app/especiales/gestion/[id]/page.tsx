import type { DirectorSpecialClassDetail, TeacherOption } from '@dah-pango/contracts';
import { notFound, redirect } from 'next/navigation';
import { PageShell } from '@/components/page-shell';
import { apiGet, apiGetPublic } from '@/lib/session';
import type { ProgramChoice } from '../special-class-form';
import { SpecialClassDetail } from './special-class-detail';

export default async function SpecialClassPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [detail, teachers, catalog] = await Promise.all([
    apiGet<DirectorSpecialClassDetail>(`/director/special-classes/${id}`),
    apiGet<TeacherOption[]>('/attendance/teachers'),
    apiGetPublic<{ programs: ProgramChoice[] }>('/catalog'),
  ]);
  if (!teachers) redirect('/app');
  if (!detail) notFound();

  return (
    <PageShell title="Clase especial" back="/app/especiales/gestion">
      <SpecialClassDetail initial={detail} teachers={teachers} programs={catalog.programs} />
    </PageShell>
  );
}
