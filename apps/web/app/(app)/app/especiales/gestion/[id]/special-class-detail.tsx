'use client';

import type { DirectorSpecialClassDetail, TeacherOption } from '@dah-pango/contracts';
import { ATTENDANCE_LABELS, bogotaDate } from '@dah-pango/domain';
import Link from 'next/link';
import { useState } from 'react';
import { formatDayLong, formatMoment, formatTime } from '@/lib/format';
import { DateTile, placeOf, signupLabel } from '../../date-tile';
import { SpecialClassForm, type ProgramChoice } from '../special-class-form';

/** A special clase for directors: what it is, who signed up, its list and the edit form. */
export function SpecialClassDetail({
  initial,
  teachers,
  programs,
}: {
  initial: DirectorSpecialClassDetail;
  teachers: TeacherOption[];
  programs: ProgramChoice[];
}) {
  const [c, setC] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const place = placeOf(c);
  const started = new Date(c.startsAt) <= new Date();

  return (
    <div className="space-y-6">
      <section className="rounded-box border border-base-300 bg-base-200 p-4">
        <div className="flex gap-4">
          <DateTile startsAt={c.startsAt} color={c.program?.accentColor} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold tracking-wide text-mute uppercase">
              {c.program?.name ?? 'Abierta a toda la academia'}
              {c.style ? ` · ${c.style}` : ''}
            </p>
            <h2 className="mt-0.5 font-display text-3xl leading-tight uppercase">{c.title}</h2>
            <p className="text-sm text-mute first-letter:uppercase">
              {formatDayLong(bogotaDate(new Date(c.startsAt)))} · {formatTime(c.startsAt)} – {formatTime(c.endsAt)}
            </p>
            <p className="text-sm text-mute">
              {c.teacher.fullName}
              {!c.teacher.hasAccount && ' (invitado: la asistencia la toma la dirección)'}
              {place ? ` · ${place}` : ''}
            </p>
          </div>
        </div>
        {c.description && <p className="mt-3 text-sm whitespace-pre-line">{c.description}</p>}
        {c.onlineUrl && (
          <p className="mt-2 text-sm break-all">
            Enlace:{' '}
            <a href={c.onlineUrl} target="_blank" rel="noreferrer" className="link link-primary">
              {c.onlineUrl}
            </a>
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href={`/app/asistencia/${c.sessionId}`} className="btn btn-primary rounded-full font-display text-lg tracking-wide uppercase">
            {started ? 'Tomar asistencia' : 'Ver lista'}
          </Link>
          {c.editProblem === null && !editing && (
            <button type="button" onClick={() => { setEditing(true); setSaved(false); }} className="btn btn-outline rounded-full">
              Editar
            </button>
          )}
        </div>
        {saved && (
          <p role="status" className="alert alert-success alert-soft mt-3 text-sm">
            Cambios guardados.
          </p>
        )}
      </section>

      {editing && (
        <section aria-label="Editar clase especial" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl uppercase">Editar</h2>
            <button type="button" onClick={() => setEditing(false)} className="btn btn-ghost btn-sm rounded-full">
              Cerrar
            </button>
          </div>
          <SpecialClassForm
            teachers={teachers}
            programs={programs}
            existing={c}
            onSaved={(updated) => {
              setC(updated);
              setEditing(false);
              setSaved(true);
            }}
          />
        </section>
      )}

      <section className="space-y-2">
        <h2 className="flex items-baseline justify-between border-b border-base-300 pb-1">
          <span className="font-display text-2xl uppercase">Inscritos</span>
          <span className="text-sm text-mute">
            {signupLabel(c.signupCount)}
            {c.walkInCount > 0 && ` · ${c.walkInCount} en la puerta`}
          </span>
        </h2>
        {c.signups.length === 0 ? (
          <p className="py-4 text-sm text-mute">
            Nadie se ha inscrito todavía. Los estudiantes lo hacen desde Clases especiales en la app; quien llegue sin
            inscribirse lo agrega el profe como visitante.
          </p>
        ) : (
          <ol className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-200">
            {c.signups.map((s, i) => (
              <li key={s.personId} className="flex items-center gap-3 px-4 py-3">
                <span className="w-6 shrink-0 text-right font-display text-lg text-mute">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{s.fullName}</p>
                  <p className="text-xs text-mute">
                    {s.document ? `${s.document} · ` : ''}
                    <a href={`tel:${s.phone}`} className="link">
                      {s.phone}
                    </a>
                    {' · '}se inscribió {formatMoment(s.signedUpAt)}
                  </p>
                </div>
                {s.state && (
                  <span className={`badge badge-soft shrink-0 ${s.state === 'present' ? 'badge-success' : 'badge-error'}`}>
                    {ATTENDANCE_LABELS[s.state]}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      {c.editProblem && <p className="text-xs text-mute">{c.editProblem}.</p>}
    </div>
  );
}
