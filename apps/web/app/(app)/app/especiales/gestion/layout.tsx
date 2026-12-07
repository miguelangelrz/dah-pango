import { redirect } from 'next/navigation';
import { getMe } from '@/lib/session';

// Directors and super admins create and edit special clases here.
export default async function SpecialClassManagementLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) redirect('/ingresar');
  if (!me.permissions.includes('manage_classes')) redirect('/app');
  return children;
}
