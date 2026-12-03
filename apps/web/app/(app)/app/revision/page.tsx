import type { DirectorEnrollmentRequest, DirectorMakeupRequest } from '@dah-pango/contracts';
import { redirect } from 'next/navigation';
import { PageShell } from '@/components/page-shell';
import { apiGet } from '@/lib/session';
import { ReviewBoard } from './review-board';

export default async function RequestReviewPage() {
  const [pending, reviewed, pendingMakeups, reviewedMakeups] = await Promise.all([
    apiGet<DirectorEnrollmentRequest[]>('/director/enrollment-requests?list=pending'),
    apiGet<DirectorEnrollmentRequest[]>('/director/enrollment-requests?list=reviewed'),
    apiGet<DirectorMakeupRequest[]>('/director/makeup-requests?list=pending'),
    apiGet<DirectorMakeupRequest[]>('/director/makeup-requests?list=reviewed'),
  ]);
  if (!pending || !reviewed || !pendingMakeups || !reviewedMakeups) redirect('/app');

  return (
    <PageShell title="Revisión" intro="Lo que los estudiantes pidieron este semestre: agregar o cambiar una clase, o reponer una falta.">
      <ReviewBoard pending={pending} reviewed={reviewed} pendingMakeups={pendingMakeups} reviewedMakeups={reviewedMakeups} />
    </PageShell>
  );
}
