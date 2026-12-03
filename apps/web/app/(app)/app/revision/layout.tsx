import { redirect } from 'next/navigation';
import { getMe } from '@/lib/session';

// Directors and super admins answer students' requests: add or change a clase, or a reposición.
export default async function RequestReviewLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) redirect('/ingresar');
  if (!me.permissions.includes('review_requests')) redirect('/app');
  return children;
}
