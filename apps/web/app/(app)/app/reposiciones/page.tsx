import type { MakeupBalance, MakeupMovement, StudentMakeupRequest } from '@dah-pango/contracts';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageShell, ProgramStripe } from '@/components/page-shell';
import { formatMoment, formatTime } from '@/lib/format';
import { apiGet } from '@/lib/session';
import { Balances } from './balances';
import { Movements } from './movements';

export default async function MakeupsPage() {
  const [balances, movements, requests] = await Promise.all([
    apiGet<MakeupBalance[]>('/student/makeup-balances'),
    apiGet<MakeupMovement[]>('/student/makeup-movements'),
    apiGet<StudentMakeupRequest[]>('/student/makeup-requests'),
  ]);
  if (!balances || !movements || !requests) redirect('/app');
  const now = new Date();
  const upcoming = requests
    .filter((r) => r.status === 'approved' && new Date(r.session.endsAt) > now)
    .sort((a, b) => a.session.startsAt.localeCompare(b.session.startsAt));
  const pending = requests.filter((r) => r.status === 'pending').length;

  return (
    <PageShell
      title="Reposiciones"
      intro="Ganas una con cada falta con aviso o clase cancelada, y la usas cuando repones en otra clase. No vencen."
    >
      <div className="space-y-10">
        <section aria-label="Saldo" className="space-y-4">
          {balances.length > 0 ? (
            <Balances balances={balances} />
          ) : (
            <p className="rounded-box border border-dashed border-base-300 p-6 text-center text-mute">
              Todavía no tienes reposiciones. Si no puedes ir a una clase, toca «No voy» en Mis clases y ganas una.
            </p>
          )}
          <Link href="/app/reposiciones/pedir" className="btn btn-primary btn-block rounded-full font-display text-lg tracking-wide uppercase">
            Pedir reposición
          </Link>
          {pending > 0 && (
            <p className="text-center text-sm text-mute">
              Tienes {pending === 1 ? 'una solicitud esperando' : `${pending} solicitudes esperando`} al director.{' '}
              <Link href="/app/solicitudes" className="link link-primary">
                Ver
              </Link>
            </p>
          )}
        </section>

        {upcoming.length > 0 && (
          <section aria-labelledby="upcoming" className="space-y-3">
            <h2 id="upcoming" className="border-b border-base-300 pb-1 font-display text-3xl uppercase">
              Próximas
            </h2>
            <ul className="space-y-2">
              {upcoming.map((r) => (
                <li key={r.id} className="flex items-stretch gap-3 rounded-box border border-base-300 bg-base-200 p-4">
                  <ProgramStripe color={r.program.accentColor} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-mute first-letter:uppercase">{formatMoment(r.session.startsAt)}</p>
                    <p className="truncate font-semibold">{r.session.course.title}</p>
                    <p className="text-sm text-mute">
                      hasta {formatTime(r.session.endsAt)} · {r.session.teacherName}
                    </p>
                  </div>
                  <span className="badge badge-info badge-soft shrink-0 self-center">Aprobada</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="movements" className="space-y-3">
          <h2 id="movements" className="border-b border-base-300 pb-1 font-display text-3xl uppercase">
            Movimientos
          </h2>
          <Movements movements={movements} />
        </section>
      </div>
    </PageShell>
  );
}
