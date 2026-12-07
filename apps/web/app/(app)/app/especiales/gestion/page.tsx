import type { DirectorSpecialClass, SpecialClassList } from '@dah-pango/contracts';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageShell } from '@/components/page-shell';
import { formatTime } from '@/lib/format';
import { apiGet } from '@/lib/session';
import { DateTile, placeOf, signupLabel } from '../date-tile';

export default async function SpecialClassManagementPage({ searchParams }: { searchParams: Promise<{ list?: string }> }) {
  const list: SpecialClassList = (await searchParams).list === 'past' ? 'past' : 'upcoming';
  const classes = await apiGet<DirectorSpecialClass[]>(`/director/special-classes?list=${list}`);
  if (!classes) redirect('/app');

  return (
    <PageShell title="Clases especiales" intro="Talleres y clases de una sola fecha, con su propia lista. Pueden ser de un programa o abiertas a toda la academia.">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav role="tablist" className="tabs tabs-box bg-base-200">
          <Link href="/app/especiales/gestion" role="tab" className={`tab ${list === 'upcoming' ? 'tab-active' : ''}`}>
            Próximas
          </Link>
          <Link href="/app/especiales/gestion?list=past" role="tab" className={`tab ${list === 'past' ? 'tab-active' : ''}`}>
            Pasadas
          </Link>
        </nav>
        <Link href="/app/especiales/gestion/nueva" className="btn btn-primary rounded-full font-display text-lg tracking-wide uppercase">
          + Nueva
        </Link>
      </div>

      {classes.length === 0 ? (
        <p className="mt-6 rounded-box border border-dashed border-base-300 p-6 text-center text-mute">
          {list === 'upcoming' ? 'No hay clases especiales programadas. Crea la primera con «Nueva».' : 'Todavía no hay clases especiales pasadas.'}
        </p>
      ) : (
        <ul className="mt-6 space-y-3">
          {classes.map((c) => {
            const place = placeOf(c);
            return (
              <li key={c.id}>
                <Link
                  href={`/app/especiales/gestion/${c.id}`}
                  className="flex gap-4 rounded-box border border-base-300 bg-base-200 p-4 transition hover:border-primary"
                >
                  <DateTile startsAt={c.startsAt} color={c.program?.accentColor} />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold tracking-wide text-mute uppercase">{c.program?.name ?? 'Abierta a toda la academia'}</p>
                    <p className="mt-0.5 truncate font-display text-2xl leading-tight uppercase">{c.title}</p>
                    <p className="text-sm text-mute">
                      {formatTime(c.startsAt)} – {formatTime(c.endsAt)} · {c.teacher.fullName}
                      {!c.teacher.hasAccount && ' (invitado)'}
                      {place ? ` · ${place}` : ''}
                    </p>
                    <p className="mt-1 flex flex-wrap gap-1">
                      <span className="badge badge-soft badge-primary badge-sm">{signupLabel(c.signupCount)}</span>
                      {c.walkInCount > 0 && <span className="badge badge-soft badge-sm">{c.walkInCount} en la puerta</span>}
                      {c.status === 'cancelled' && <span className="badge badge-ghost badge-sm">Cancelada</span>}
                    </p>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </PageShell>
  );
}
