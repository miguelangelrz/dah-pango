'use client';

import type { StudentEnrollmentRequest, StudentMakeupRequest } from '@dah-pango/contracts';
import {
  ENROLLMENT_ACTION_LABELS,
  MAKEUP_REQUEST_LABEL,
  REQUEST_STATUS_LABELS,
  type RequestStatus,
} from '@dah-pango/domain';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FormError } from '@/components/form';
import { ProgramStripe } from '@/components/page-shell';
import { postJson } from '@/lib/api';
import { formatDayLong, formatMoment } from '@/lib/format';

const BADGE: Record<RequestStatus, string> = {
  pending: 'badge-warning badge-soft',
  approved: 'badge-success badge-soft',
  denied: 'badge-error badge-soft',
  withdrawn: 'badge-outline border-base-300 text-mute',
};

/** A request to add or change a clase, or to attend a sesión as a reposición. */
type Item = { kind: 'enrollment'; request: StudentEnrollmentRequest } | { kind: 'makeup'; request: StudentMakeupRequest };

const newestFirst = (a: Item, b: Item) => b.request.createdAt.localeCompare(a.request.createdAt);

export function RequestList({
  requests: initialRequests,
  makeups: initialMakeups,
}: {
  requests: StudentEnrollmentRequest[];
  makeups: StudentMakeupRequest[];
}) {
  const [requests, setRequests] = useState(initialRequests);
  const [makeups, setMakeups] = useState(initialMakeups);
  useEffect(() => setRequests(initialRequests), [initialRequests]);
  useEffect(() => setMakeups(initialMakeups), [initialMakeups]);

  function replace(updated: Item) {
    if (updated.kind === 'enrollment') {
      setRequests((list) => list.map((r) => (r.id === updated.request.id ? updated.request : r)));
    } else {
      setMakeups((list) => list.map((r) => (r.id === updated.request.id ? updated.request : r)));
    }
  }

  const items: Item[] = [
    ...requests.map((request) => ({ kind: 'enrollment' as const, request })),
    ...makeups.map((request) => ({ kind: 'makeup' as const, request })),
  ].sort(newestFirst);
  const pending = items.filter((i) => i.request.status === 'pending');
  const answered = items.filter((i) => i.request.status !== 'pending');

  if (items.length === 0) {
    return (
      <div className="rounded-box border border-dashed border-base-300 p-6 text-center">
        <p className="text-mute">Todavía no has enviado solicitudes este semestre.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Link href="/app/programas" className="btn btn-outline btn-sm rounded-full">
            Ir a Mis programas
          </Link>
          <Link href="/app/reposiciones/pedir" className="btn btn-outline btn-sm rounded-full">
            Pedir reposición
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <Section
        title="Pendientes"
        count={pending.length}
        intro="Mientras el director las revisa, sigues en tus clases como están."
        empty="No tienes solicitudes esperando respuesta."
      >
        {pending.map((i) => (
          <RequestCard key={i.request.id} item={i} onWithdrawn={replace} />
        ))}
      </Section>
      {answered.length > 0 && (
        <Section title="Cerradas" count={answered.length}>
          {answered.map((i) => (
            <RequestCard key={i.request.id} item={i} />
          ))}
        </Section>
      )}
      <p className="text-center text-sm text-mute">
        ¿Quieres agregar o cambiar una clase?{' '}
        <Link href="/app/programas" className="link link-primary">
          Ve a Mis programas
        </Link>
        . ¿Reponer una falta?{' '}
        <Link href="/app/reposiciones/pedir" className="link link-primary">
          Pide una reposición
        </Link>
        .
      </p>
    </div>
  );
}

function Section({
  title,
  count,
  intro,
  empty,
  children,
}: {
  title: string;
  count: number;
  intro?: string;
  empty?: string;
  children: React.ReactNode;
}) {
  const id = `requests-${title.toLowerCase()}`;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="flex items-baseline gap-2 border-b border-base-300 pb-1">
        <span className="font-display text-3xl uppercase">{title}</span>
        <span className="ml-auto text-sm text-mute">{count}</span>
      </h2>
      {intro && count > 0 && <p className="text-sm text-mute">{intro}</p>}
      {count === 0 && empty ? <p className="text-sm text-mute">{empty}</p> : <ul className="space-y-2">{children}</ul>}
    </section>
  );
}

/** What the request asks for, in one line: 'Cambiar Funcional por Hip Hop'. */
function describe(item: Item): React.ReactNode {
  if (item.kind === 'makeup') {
    const { session } = item.request;
    return (
      <>
        Reponer en <span className="font-semibold">{session.course.title}</span>
        <span className="block text-sm text-mute first-letter:uppercase">{formatMoment(session.startsAt)}</span>
      </>
    );
  }
  const r = item.request;
  const course = <span className="font-semibold">{r.course?.title ?? 'una clase'}</span>;
  if (r.action === 'swap') {
    return (
      <>
        Cambiar <span className="font-semibold">{r.replacesCourse?.title ?? 'una clase'}</span> por {course}
      </>
    );
  }
  if (r.action === 'leave') return <>Cancelar <span className="font-semibold">{r.replacesCourse?.title ?? 'una clase'}</span></>;
  return <>Agregar {course}</>;
}

function RequestCard({ item, onWithdrawn }: { item: Item; onWithdrawn?: (updated: Item) => void }) {
  const r = item.request;
  const label = item.kind === 'makeup' ? MAKEUP_REQUEST_LABEL : ENROLLMENT_ACTION_LABELS[item.request.action];
  return (
    <li className="rounded-box border border-base-300 bg-base-200">
      <div className="flex items-stretch gap-3 p-4">
        <ProgramStripe color={r.program?.accentColor} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0">
              <span className="sr-only">{label}: </span>
              {describe(item)}
            </p>
            <span className={`badge shrink-0 ${BADGE[r.status]}`}>{REQUEST_STATUS_LABELS[r.status]}</span>
          </div>
          <p className="text-xs text-mute">
            {item.kind === 'makeup' && <span className="font-semibold text-info">Reposición · </span>}
            {r.program?.name ?? 'Clases generales'} · Enviada el {formatMoment(r.createdAt)}
          </p>
          {r.note && <p className="text-sm text-mute italic">“{r.note}”</p>}
          <Answer item={item} />
        </div>
      </div>
      {r.status === 'pending' && onWithdrawn && <Withdraw item={item} onWithdrawn={onWithdrawn} />}
    </li>
  );
}

/** The director's answer, once there is one. */
function Answer({ item }: { item: Item }) {
  const r = item.request;
  if (r.status === 'pending' || r.status === 'withdrawn') return null;
  const approved = r.status === 'approved';
  return (
    <div className={`mt-2 space-y-1 rounded-field px-3 py-2 text-sm ${approved ? 'bg-success/10' : 'bg-error/10'}`}>
      {approved && item.kind === 'enrollment' && item.request.approvedStart && (
        <p className="font-semibold">Empieza el {formatDayLong(item.request.approvedStart)}</p>
      )}
      {approved && item.kind === 'makeup' && (
        <p className="font-semibold">
          {new Date(item.request.session.endsAt) > new Date()
            ? `Ya estás en la lista. Te esperamos el ${formatMoment(item.request.session.startsAt)}`
            : 'Estuviste en la lista de esa clase.'}
        </p>
      )}
      {r.reply && <p>Director: “{r.reply}”</p>}
      {r.reviewedAt && (
        <p className="text-xs text-mute">
          {REQUEST_STATUS_LABELS[r.status]} el {formatMoment(r.reviewedAt)}
        </p>
      )}
    </div>
  );
}

function Withdraw({ item, onWithdrawn }: { item: Item; onWithdrawn: (updated: Item) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function withdraw() {
    setBusy(true);
    setError(null);
    try {
      if (item.kind === 'makeup') {
        const request = await postJson<StudentMakeupRequest>(`/student/makeup-requests/${item.request.id}/withdraw`);
        onWithdrawn({ kind: 'makeup', request });
      } else {
        const request = await postJson<StudentEnrollmentRequest>(`/student/enrollment-requests/${item.request.id}/withdraw`);
        onWithdrawn({ kind: 'enrollment', request });
      }
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (!asking) {
    return (
      <div className="border-t border-base-300 p-3">
        <button type="button" onClick={() => setAsking(true)} className="btn btn-ghost btn-sm w-full rounded-full text-mute">
          Retirar solicitud
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-2 border-t border-base-300 p-3">
      <p className="text-sm">¿Retirar esta solicitud? El director ya no la verá.</p>
      <FormError message={error} />
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={withdraw} className="btn btn-error btn-sm flex-1 rounded-full">
          {busy ? <span className="loading loading-spinner loading-sm" aria-label="Un momento" /> : 'Sí, retirar'}
        </button>
        <button type="button" disabled={busy} onClick={() => setAsking(false)} className="btn btn-ghost btn-sm rounded-full">
          No
        </button>
      </div>
    </div>
  );
}
