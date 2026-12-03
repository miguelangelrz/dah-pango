'use client';

import type { DirectorEnrollmentRequest, DirectorMakeupRequest, MakeupSession, RequestStudent, StudentCourse } from '@dah-pango/contracts';
import { ENROLLMENT_ACTION_LABELS, MAKEUP_REQUEST_LABEL, REQUEST_STATUS_LABELS } from '@dah-pango/domain';
import { useEffect, useState } from 'react';
import { FormError } from '@/components/form';
import { ProgramStripe } from '@/components/page-shell';
import { postJson } from '@/lib/api';
import { formatDayLong, formatMoment, formatSlots, formatTime } from '@/lib/format';

type Tab = 'pending' | 'reviewed';
const GENERAL = 'general';

/** A request to add or change a clase, or to attend a sesión as a reposición. */
type Item = { kind: 'enrollment'; request: DirectorEnrollmentRequest } | { kind: 'makeup'; request: DirectorMakeupRequest };

const programKey = (i: Item) => i.request.program?.id ?? GENERAL;

const enrollmentItems = (list: DirectorEnrollmentRequest[]): Item[] => list.map((request) => ({ kind: 'enrollment', request }));
const makeupItems = (list: DirectorMakeupRequest[]): Item[] => list.map((request) => ({ kind: 'makeup', request }));

/** Pending: oldest first, so nobody waits too long. Reviewed: newest answer first. */
function sorted(items: Item[], tab: Tab): Item[] {
  return [...items].sort((a, b) =>
    tab === 'pending'
      ? a.request.createdAt.localeCompare(b.request.createdAt)
      : (b.request.reviewedAt ?? '').localeCompare(a.request.reviewedAt ?? ''),
  );
}

export function ReviewBoard({
  pending: initialPending,
  reviewed: initialReviewed,
  pendingMakeups,
  reviewedMakeups,
}: {
  pending: DirectorEnrollmentRequest[];
  reviewed: DirectorEnrollmentRequest[];
  pendingMakeups: DirectorMakeupRequest[];
  reviewedMakeups: DirectorMakeupRequest[];
}) {
  const [pending, setPending] = useState(() => [...enrollmentItems(initialPending), ...makeupItems(pendingMakeups)]);
  const [reviewed, setReviewed] = useState(() => [...enrollmentItems(initialReviewed), ...makeupItems(reviewedMakeups)]);
  const [tab, setTab] = useState<Tab>('pending');
  const [program, setProgram] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => setPending([...enrollmentItems(initialPending), ...makeupItems(pendingMakeups)]), [initialPending, pendingMakeups]);
  useEffect(() => setReviewed([...enrollmentItems(initialReviewed), ...makeupItems(reviewedMakeups)]), [initialReviewed, reviewedMakeups]);

  function answered(updated: Item) {
    setPending((list) => list.filter((i) => i.request.id !== updated.request.id));
    setReviewed((list) => [updated, ...list]);
    setDone(outcome(updated));
  }

  const shown = sorted(tab === 'pending' ? pending : reviewed, tab);
  // Programas among the requests, in the order they first appear, for the filter.
  const programs = [...new Map(shown.map((i) => [programKey(i), i.request.program?.name ?? 'Clases generales'])).entries()];
  const filtered = program ? shown.filter((i) => programKey(i) === program) : shown;

  return (
    <div className="space-y-5">
      <div role="tablist" className="tabs tabs-box bg-base-200">
        <TabButton active={tab === 'pending'} onClick={() => (setTab('pending'), setProgram(null))}>
          Pendientes
          {pending.length > 0 && <span className="badge badge-primary badge-sm ml-2">{pending.length}</span>}
        </TabButton>
        <TabButton active={tab === 'reviewed'} onClick={() => (setTab('reviewed'), setProgram(null))}>
          Respondidas
        </TabButton>
      </div>

      {done && (
        <div role="status" className="alert alert-success alert-soft text-sm">
          <span className="flex-1">{done}</span>
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setDone(null)} aria-label="Cerrar">
            ✕
          </button>
        </div>
      )}

      {programs.length > 1 && (
        <div className="flex flex-wrap gap-2" aria-label="Filtrar por programa">
          <Chip active={program === null} onClick={() => setProgram(null)}>
            Todos
          </Chip>
          {programs.map(([key, name]) => (
            <Chip key={key} active={program === key} onClick={() => setProgram(key)}>
              {name}
            </Chip>
          ))}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-box border border-dashed border-base-300 p-6 text-center text-mute">
          {tab === 'pending' ? 'No hay solicitudes esperando respuesta. ¡Al día!' : 'Todavía no has respondido solicitudes este semestre.'}
        </div>
      ) : (
        <ul className="space-y-3">
          {filtered.map((i) => {
            if (i.kind === 'makeup') {
              return tab === 'pending' ? (
                <MakeupPendingCard key={i.request.id} request={i.request} onAnswered={answered} />
              ) : (
                <MakeupReviewedCard key={i.request.id} request={i.request} />
              );
            }
            return tab === 'pending' ? (
              <PendingCard key={i.request.id} request={i.request} onAnswered={(request) => answered({ kind: 'enrollment', request })} />
            ) : (
              <ReviewedCard key={i.request.id} request={i.request} />
            );
          })}
        </ul>
      )}
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick} className={`tab flex-1 ${active ? 'tab-active' : ''}`}>
      {children}
    </button>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`btn btn-sm rounded-full ${active ? 'btn-primary' : 'btn-outline border-base-300 font-normal'}`}
    >
      {children}
    </button>
  );
}

const firstName = (r: { student: RequestStudent }) => r.student.fullName.split(' ')[0];

/** The line shown after answering. */
function outcome(i: Item): string {
  const r = i.request;
  if (r.status === 'denied') return `Rechazada. ${firstName(r)} verá tu respuesta en Mis solicitudes.`;
  if (i.kind === 'makeup') {
    return `Aprobada. ${firstName(r)} ya está en la lista de ${i.request.session.course.title} (${formatMoment(i.request.session.startsAt)}).`;
  }
  const start = i.request.approvedStart ? ` el ${formatDayLong(i.request.approvedStart)}` : '';
  return `Aprobada. ${firstName(r)} empieza en ${i.request.course?.title ?? 'la clase'}${start}.`;
}

/** Who asked, with a way to reach them. */
function StudentLine({ student }: { student: RequestStudent }) {
  const phone = student.phone.replace(/\D/g, '');
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="font-display text-2xl leading-none tracking-wide uppercase">{student.fullName}</span>
      {student.documentNumber && (
        <span className="text-xs text-mute">
          {student.documentType} {student.documentNumber}
        </span>
      )}
      <a
        href={`https://wa.me/${phone.length === 10 ? `57${phone}` : phone}`}
        target="_blank"
        rel="noreferrer"
        className="link link-hover text-xs text-primary"
      >
        WhatsApp {student.phone}
      </a>
    </div>
  );
}

function CourseBox({ label, course, tone }: { label: string; course: StudentCourse; tone: 'out' | 'in' }) {
  const place = course.modality === 'online' ? 'En línea' : course.room;
  return (
    <div className={`rounded-field border px-3 py-2 ${tone === 'in' ? 'border-primary/60 bg-primary/5' : 'border-base-300'}`}>
      <span className={`text-xs font-semibold uppercase tracking-wider ${tone === 'in' ? 'text-primary' : 'text-mute'}`}>
        {label}
      </span>
      <p className={`font-semibold ${tone === 'out' ? 'text-mute line-through decoration-1' : ''}`}>{course.title}</p>
      {formatSlots(course.slots).map((line) => (
        <p key={line} className="text-sm">
          {line}
        </p>
      ))}
      {(course.teacherName || place) && (
        <p className="text-xs text-mute">{[course.teacherName, place].filter(Boolean).join(' · ')}</p>
      )}
    </div>
  );
}

/** The clase that leaves and the one that comes in. */
function Change({ request: r }: { request: DirectorEnrollmentRequest }) {
  return (
    <div className={`grid gap-2 ${r.replacesCourse ? 'sm:grid-cols-2' : ''}`}>
      {r.replacesCourse && <CourseBox label="Deja" course={r.replacesCourse} tone="out" />}
      {r.course && <CourseBox label={r.replacesCourse ? 'Entra a' : 'Quiere entrar a'} course={r.course} tone="in" />}
    </div>
  );
}

function CardFrame({
  request: r,
  label,
  badge,
  details,
  children,
}: {
  request: DirectorEnrollmentRequest | DirectorMakeupRequest;
  label: string;
  badge: React.ReactNode;
  details: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li className="rounded-box border border-base-300 bg-base-200">
      <div className="flex items-stretch gap-3 p-4">
        <ProgramStripe color={r.program?.accentColor} />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs text-mute">
              {label} · {r.program?.name ?? 'Clases generales'} · {formatMoment(r.createdAt)}
            </p>
            {badge}
          </div>
          <StudentLine student={r.student} />
          {details}
          {r.note && <p className="border-l-2 border-base-300 pl-3 text-sm text-mute italic">“{r.note}”</p>}
          {children}
        </div>
      </div>
    </li>
  );
}

const pendingBadge = <span className="badge badge-warning badge-soft shrink-0">{REQUEST_STATUS_LABELS.pending}</span>;

function AnsweredBadge({ status }: { status: 'approved' | 'denied' | string }) {
  return (
    <span className={`badge shrink-0 ${status === 'approved' ? 'badge-success badge-soft' : 'badge-error badge-soft'}`}>
      {REQUEST_STATUS_LABELS[status as 'approved' | 'denied']}
    </span>
  );
}

function PendingCard({
  request: r,
  onAnswered,
}: {
  request: DirectorEnrollmentRequest;
  onAnswered: (updated: DirectorEnrollmentRequest) => void;
}) {
  const review = r.review;
  const [startsOn, setStartsOn] = useState(review?.earliestStart ?? '');
  const [reply, setReply] = useState('');
  const [confirmDeny, setConfirmDeny] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clashes = review?.clashesWith ?? [];

  async function send(action: 'approve' | 'deny') {
    setBusy(action);
    setError(null);
    try {
      const body = action === 'approve' ? { startsOn, reply: reply || undefined } : { reply: reply || undefined };
      onAnswered(await postJson<DirectorEnrollmentRequest>(`/director/enrollment-requests/${r.id}/${action}`, body));
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }

  return (
    <CardFrame request={r} label={ENROLLMENT_ACTION_LABELS[r.action]} badge={pendingBadge} details={<Change request={r} />}>
      {clashes.length > 0 && (
        <p role="alert" className="alert alert-warning alert-soft text-sm">
          Se cruza en horario con {clashes.join(', ')}. Así no se puede aprobar.
        </p>
      )}
      <div className="space-y-3 rounded-field bg-base-100 p-3">
        {review && (
          <label className="block">
            <span className="text-sm font-medium">Empieza el</span>
            <input
              type="date"
              className="input mt-1 w-full bg-base-200"
              value={startsOn}
              min={review.earliestStart}
              max={review.latestStart}
              onChange={(e) => setStartsOn(e.target.value)}
              disabled={busy !== null || clashes.length > 0}
            />
            {startsOn && (
              <span className="mt-1 block text-xs text-mute">
                Desde el {formatDayLong(startsOn)} aparece en la lista de {r.course?.title}
                {r.replacesCourse ? ` y sale de la de ${r.replacesCourse.title}` : ''}.
              </span>
            )}
          </label>
        )}
        <label className="block">
          <span className="text-sm font-medium">Respuesta para {firstName(r)}</span>
          <textarea
            className="textarea mt-1 w-full bg-base-200"
            rows={2}
            maxLength={500}
            placeholder="Opcional. La verá en Mis solicitudes."
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            disabled={busy !== null}
          />
        </label>
        <FormError message={error} />
        {confirmDeny ? (
          <div className="space-y-2">
            <p className="text-sm">¿Rechazar esta solicitud? {firstName(r)} sigue en sus clases como están.</p>
            <div className="flex gap-2">
              <button type="button" disabled={busy !== null} onClick={() => send('deny')} className="btn btn-error btn-sm flex-1 rounded-full">
                {busy === 'deny' ? <span className="loading loading-spinner loading-sm" aria-label="Un momento" /> : 'Sí, rechazar'}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => setConfirmDeny(false)} className="btn btn-ghost btn-sm rounded-full">
                No
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy !== null || !review || !startsOn || clashes.length > 0}
              onClick={() => send('approve')}
              className="btn btn-primary flex-1 rounded-full font-display text-lg tracking-wide uppercase"
            >
              {busy === 'approve' ? <span className="loading loading-spinner loading-sm" aria-label="Un momento" /> : 'Aprobar'}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setConfirmDeny(true)}
              className="btn btn-outline btn-error rounded-full"
            >
              Rechazar
            </button>
          </div>
        )}
      </div>
    </CardFrame>
  );
}

function ReviewedCard({ request: r }: { request: DirectorEnrollmentRequest }) {
  return (
    <CardFrame request={r} label={ENROLLMENT_ACTION_LABELS[r.action]} badge={<AnsweredBadge status={r.status} />} details={<Change request={r} />}>
      <ReviewNote request={r}>
        {r.status === 'approved' && r.approvedStart && <p className="font-semibold">Empieza el {formatDayLong(r.approvedStart)}</p>}
      </ReviewNote>
    </CardFrame>
  );
}

/** The answer on a reviewed request: who answered, when, and what they wrote. */
function ReviewNote({ request: r, children }: { request: DirectorEnrollmentRequest | DirectorMakeupRequest; children?: React.ReactNode }) {
  return (
    <div className={`space-y-1 rounded-field px-3 py-2 text-sm ${r.status === 'approved' ? 'bg-success/10' : 'bg-error/10'}`}>
      {children}
      {r.reply && <p>“{r.reply}”</p>}
      {r.reviewedAt && (
        <p className="text-xs text-mute">
          {REQUEST_STATUS_LABELS[r.status]}
          {r.reviewedByName ? ` por ${r.reviewedByName}` : ''} el {formatMoment(r.reviewedAt)}
        </p>
      )}
    </div>
  );
}

/** The sesión the student wants to attend, and their credits in its programa. */
function MakeupDetails({ request: r }: { request: DirectorMakeupRequest }) {
  const s: MakeupSession = r.session;
  const place = s.modality === 'online' ? 'En línea' : s.room;
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
      <div className="rounded-field border border-primary/60 bg-primary/5 px-3 py-2">
        <span className="text-xs font-semibold tracking-wider text-primary uppercase">Quiere reponer en</span>
        <p className="font-semibold">{s.course.title}</p>
        <p className="text-sm first-letter:uppercase">
          {formatMoment(s.startsAt)} – {formatTime(s.endsAt)}
        </p>
        <p className="text-xs text-mute">{[s.teacherName, place].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="flex items-center gap-3 rounded-field border border-base-300 px-3 py-2 sm:flex-col sm:items-end sm:justify-center sm:gap-0">
        <span className="text-xs text-mute">Saldo en {r.program.name}</span>
        <span className={`font-display text-3xl leading-none ${r.balance < 0 ? 'text-error' : r.balance > 0 ? 'text-success' : ''}`}>
          {r.balance}
        </span>
      </div>
    </div>
  );
}

function MakeupPendingCard({ request: r, onAnswered }: { request: DirectorMakeupRequest; onAnswered: (updated: Item) => void }) {
  const [reply, setReply] = useState('');
  const [confirmDeny, setConfirmDeny] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const blocked = r.approvalProblem !== null;

  async function send(action: 'approve' | 'deny') {
    setBusy(action);
    setError(null);
    try {
      const request = await postJson<DirectorMakeupRequest>(`/director/makeup-requests/${r.id}/${action}`, { reply: reply || undefined });
      onAnswered({ kind: 'makeup', request });
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }

  return (
    <CardFrame request={r} label={MAKEUP_REQUEST_LABEL} badge={pendingBadge} details={<MakeupDetails request={r} />}>
      {blocked && (
        <p role="alert" className="alert alert-warning alert-soft text-sm">
          {r.approvalProblem}. Ya no se puede aprobar.
        </p>
      )}
      {!blocked && r.balance <= 0 && (
        <p className="text-sm text-mute">
          No tiene reposiciones a favor en {r.program.name}. Si la apruebas y asiste, su saldo queda en {r.balance - 1}.
        </p>
      )}
      <div className="space-y-3 rounded-field bg-base-100 p-3">
        <label className="block">
          <span className="text-sm font-medium">Respuesta para {firstName(r)}</span>
          <textarea
            className="textarea mt-1 w-full bg-base-200"
            rows={2}
            maxLength={500}
            placeholder="Opcional. La verá en Mis solicitudes."
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            disabled={busy !== null}
          />
        </label>
        <FormError message={error} />
        {confirmDeny ? (
          <div className="space-y-2">
            <p className="text-sm">¿Rechazar esta reposición? {firstName(r)} no entra a la lista.</p>
            <div className="flex gap-2">
              <button type="button" disabled={busy !== null} onClick={() => send('deny')} className="btn btn-error btn-sm flex-1 rounded-full">
                {busy === 'deny' ? <span className="loading loading-spinner loading-sm" aria-label="Un momento" /> : 'Sí, rechazar'}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => setConfirmDeny(false)} className="btn btn-ghost btn-sm rounded-full">
                No
              </button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy !== null || blocked}
              onClick={() => send('approve')}
              className="btn btn-primary flex-1 rounded-full font-display text-lg tracking-wide uppercase"
            >
              {busy === 'approve' ? <span className="loading loading-spinner loading-sm" aria-label="Un momento" /> : 'Aprobar'}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => setConfirmDeny(true)} className="btn btn-outline btn-error rounded-full">
              Rechazar
            </button>
          </div>
        )}
      </div>
    </CardFrame>
  );
}

function MakeupReviewedCard({ request: r }: { request: DirectorMakeupRequest }) {
  return (
    <CardFrame request={r} label={MAKEUP_REQUEST_LABEL} badge={<AnsweredBadge status={r.status} />} details={<MakeupDetails request={r} />}>
      <ReviewNote request={r} />
    </CardFrame>
  );
}
