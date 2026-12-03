import { redirect } from 'next/navigation';
import { getMe } from '@/lib/session';

// A student's reposiciones: asking to attend another sesión as a makeup.
export default async function MakeupsLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) redirect('/ingresar');
  if (!me.permissions.includes('send_requests')) redirect('/app');
  return children;
}
