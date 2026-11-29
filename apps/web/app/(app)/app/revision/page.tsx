import type { DirectorEnrollmentRequest } from '@dah-pango/contracts';
import { redirect } from 'next/navigation';
import { PageShell } from '@/components/page-shell';
import { apiGet } from '@/lib/session';
import { ReviewBoard } from './review-board';

export default async function RequestReviewPage() {
  const [pending, reviewed] = await Promise.all([
    apiGet<DirectorEnrollmentRequest[]>('/director/enrollment-requests?list=pending'),
    apiGet<DirectorEnrollmentRequest[]>('/director/enrollment-requests?list=reviewed'),
  ]);
  if (!pending || !reviewed) redirect('/app');

  return (
    <PageShell title="Revisión" intro="Lo que los estudiantes pidieron este semestre: agregar o cambiar una clase.">
      <ReviewBoard pending={pending} reviewed={reviewed} />
    </PageShell>
  );
}
