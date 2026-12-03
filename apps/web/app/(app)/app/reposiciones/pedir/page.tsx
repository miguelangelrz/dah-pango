import type { MakeupBalance, MakeupOption } from '@dah-pango/contracts';
import { bogotaDate } from '@dah-pango/domain';
import { redirect } from 'next/navigation';
import { PageShell } from '@/components/page-shell';
import { apiGet } from '@/lib/session';
import { MakeupPicker } from './makeup-picker';

export default async function AskMakeupPage() {
  const [options, balances] = await Promise.all([
    apiGet<MakeupOption[]>('/student/makeup-options'),
    apiGet<MakeupBalance[]>('/student/makeup-balances'),
  ]);
  if (!options || !balances) redirect('/app');

  return (
    <PageShell
      title="Pedir reposición"
      back="/app/reposiciones"
      intro="Elige una clase de las próximas dos semanas. El director la revisa y, si la aprueba, apareces en la lista."
    >
      <MakeupPicker options={options} balances={balances} today={bogotaDate(new Date())} />
    </PageShell>
  );
}
