import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/form';
import type { Guardian } from '@dah-pango/contracts';
import { apiGet, getMe } from '@/lib/session';
import { ConsentForm } from './consent-form';

export const metadata = { title: 'Términos · Dah Pango' };

export default async function TermsPage() {
  const me = await getMe();
  if (!me) redirect('/ingresar');
  if (me.pendingLegalDocuments.length === 0) redirect('/app');
  // A minor's guardian on file is offered again when a new version comes out.
  const guardian = me.needsGuardian ? await apiGet<Guardian>('/auth/guardian') : null;
  const isUpdate = me.pendingLegalDocuments.some((d) => d.acceptedVersion);
  return (
    <AuthShell title={isUpdate ? 'Actualizamos los documentos' : 'Antes de empezar'}>
      <ConsentForm me={me} guardian={guardian} />
    </AuthShell>
  );
}
