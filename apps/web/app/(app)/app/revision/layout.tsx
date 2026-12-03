import { redirect } from 'next/navigation';
import { getMe } from '@/lib/session';

// Directors and super admins answer students' requests to add or change a clase.
export default async function RequestReviewLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) redirect('/ingresar');
  if (!me.permissions.includes('review_requests')) redirect('/app');
  return children;
}
