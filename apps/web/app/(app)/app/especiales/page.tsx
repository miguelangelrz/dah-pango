import type { StudentSpecialClass } from '@dah-pango/contracts';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageShell } from '@/components/page-shell';
import { apiGet, getMe } from '@/lib/session';
import { SignupList } from './signup-list';

// Students: the upcoming special clases (workshops, guest teachers) and their sign-ups.
export default async function SpecialClassesPage() {
  const me = await getMe();
  if (!me) redirect('/ingresar');
  if (!me.permissions.includes('send_requests')) {
    redirect(me.permissions.includes('manage_classes') ? '/app/especiales/gestion' : '/app');
  }
  const classes = await apiGet<StudentSpecialClass[]>('/student/special-classes');
  if (!classes) redirect('/app');

  return (
    <PageShell
      title="Clases especiales"
      intro="Talleres y clases con invitados, en una sola fecha. Inscríbete para que te esperen; puedes cancelar hasta que empiece."
    >
      <SignupList initial={classes} />
      {me.permissions.includes('manage_classes') && (
        <Link href="/app/especiales/gestion" className="btn btn-ghost btn-sm mt-6 rounded-full">
          Gestionar clases especiales
        </Link>
      )}
    </PageShell>
  );
}
