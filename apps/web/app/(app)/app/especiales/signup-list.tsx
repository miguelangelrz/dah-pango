'use client';

import type { StudentSpecialClass } from '@dah-pango/contracts';
import { useState } from 'react';
import { FormError } from '@/components/form';
import { postJson } from '@/lib/api';
import { formatDayLong, formatTime } from '@/lib/format';
import { bogotaDate } from '@dah-pango/domain';
import { DateTile, placeOf, signupLabel } from './date-tile';

/** Upcoming special clases as flyers, each with its sign-up button. */
export function SignupList({ initial }: { initial: StudentSpecialClass[] }) {
  const [classes, setClasses] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  async function send(id: string, action: 'signup' | 'cancel-signup') {
    setBusy(id);
    setError(null);
    try {
      const updated = await postJson<StudentSpecialClass>(`/student/special-classes/${id}/${action}`);
      setClasses((list) => list.map((c) => (c.id === id ? updated : c)));
      setConfirming(null);
    } catch (err) {
      setError({ id, message: (err as Error).message });
    }
    setBusy(null);
  }

  if (classes.length === 0) {
    return (
      <p className="rounded-box border border-dashed border-base-300 p-6 text-center text-mute">
        No hay clases especiales programadas por ahora. Cuando la academia publique una, la ves aquí.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {classes.map((c) => {
        const place = placeOf(c);
        return (
          <li
            key={c.id}
            className={`rounded-box border bg-base-200 p-4 ${c.signedUp ? 'border-primary' : 'border-base-300'}`}
          >
            <div className="flex gap-4">
              <DateTile startsAt={c.startsAt} color={c.program?.accentColor} />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold tracking-wide text-mute uppercase">
                  {c.program?.name ?? 'Abierta a toda la academia'}
                  {c.style ? ` · ${c.style}` : ''}
                </p>
                <h2 className="mt-0.5 font-display text-2xl leading-tight uppercase">{c.title}</h2>
                <p className="text-sm text-mute">
                  <span className="sr-only">{formatDayLong(bogotaDate(new Date(c.startsAt)))}, </span>
                  {formatTime(c.startsAt)} – {formatTime(c.endsAt)} · {c.teacherName}
                  {place ? ` · ${place}` : ''}
                </p>
              </div>
            </div>
            {c.description && <p className="mt-3 text-sm whitespace-pre-line">{c.description}</p>}
            {c.signedUp && c.onlineUrl && (
              <p className="mt-2 text-sm">
                Enlace:{' '}
                <a href={c.onlineUrl} target="_blank" rel="noreferrer" className="link link-primary break-all">
                  {c.onlineUrl}
                </a>
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-base-300 pt-3">
              <span className="text-xs text-mute">{signupLabel(c.signupCount)}</span>
              {c.signedUp ? (
                confirming === c.id ? (
                  <span className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy === c.id}
                      onClick={() => send(c.id, 'cancel-signup')}
                      className="btn btn-error btn-sm rounded-full"
                    >
                      {busy === c.id ? <span className="loading loading-spinner loading-xs" aria-label="Un momento" /> : 'Sí, ya no voy'}
                    </button>
                    <button type="button" onClick={() => setConfirming(null)} className="btn btn-ghost btn-sm rounded-full">
                      No
                    </button>
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <span className="badge badge-primary">Inscrito</span>
                    {c.cancelProblem === null && (
                      <button type="button" onClick={() => setConfirming(c.id)} className="btn btn-ghost btn-sm rounded-full">
                        Cancelar
                      </button>
                    )}
                  </span>
                )
              ) : c.signupProblem ? (
                <span className="text-xs font-semibold text-warning">{c.signupProblem}</span>
              ) : (
                <button
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => send(c.id, 'signup')}
                  className="btn btn-primary btn-sm rounded-full px-5 font-display text-base tracking-wide uppercase"
                >
                  {busy === c.id ? <span className="loading loading-spinner loading-xs" aria-label="Un momento" /> : 'Me inscribo'}
                </button>
              )}
            </div>
            {error?.id === c.id && (
              <div className="mt-2">
                <FormError message={error.message} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
