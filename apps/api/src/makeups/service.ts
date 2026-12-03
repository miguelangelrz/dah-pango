import type {
  DirectorMakeupRequest,
  MakeupMovement,
  MakeupOption,
  MakeupSession,
  ProgramRef,
  ReviewList,
  StudentMakeupRequest,
  StudentSession,
} from '@dah-pango/contracts';
import type { Db } from '@dah-pango/db';
import { schema } from '@dah-pango/db';
import {
  addDays,
  bogotaDate,
  bogotaInstant,
  ledgerProgram,
  makeupApprovalProblem,
  makeupProgramIds,
  makeupRequestProblem,
  runningBalances,
  sessionsOverlap,
  type LedgerEntry,
  type RequestStatus,
} from '@dah-pango/domain';
import { and, asc, desc, eq, gt, inArray, isNull, lt, or } from 'drizzle-orm';
import { Problem } from '../admin/calendar';
import { balancesOf, loadSessions, rostersOf, type LoadedSession } from '../attendance/service';
import { currentTerm, enrolledProgramIds, programsById, studentSessions } from '../student/service';

// Makeup requests: a student picks an upcoming sesión of one of their programas (or a
// general clase) to attend as a reposición, and a director approves or denies it. Approved
// requests put the student on that sesión's list (see `rostersOf`); the credit is used when
// the teacher marks Reposición.

type RequestRow = typeof schema.makeupRequest.$inferSelect;

/** How far ahead a student can pick a sesión to attend as a reposición. */
export const MAKEUP_DAYS_AHEAD = 14;

const LIVE: RequestStatus[] = ['pending', 'approved'];

const STATUSES_OF: Record<ReviewList, RequestStatus[]> = {
  pending: ['pending'],
  reviewed: ['approved', 'denied'],
};

export function makeupSessionView(l: LoadedSession): MakeupSession {
  return {
    id: l.session.id,
    course: { id: l.course.id, title: l.course.title, style: l.course.style },
    program: l.program,
    startsAt: l.session.startsAt.toISOString(),
    endsAt: l.session.endsAt.toISOString(),
    status: l.session.status as MakeupSession['status'],
    modality: l.session.modality as MakeupSession['modality'],
    room: l.course.room,
    teacherName: l.teacher.fullName,
  };
}

export const timing = (l: LoadedSession) => ({
  startsAt: l.session.startsAt,
  endsAt: l.session.endsAt,
  status: l.session.status as 'scheduled' | 'cancelled' | 'rescheduled',
});

/** What a student's makeup request is checked against, for the semestre running today. */
export interface MakeupContext {
  studentId: string;
  termId: string;
  now: Date;
  /** Programas whose clases they can attend as a reposición. */
  programIds: Set<string>;
  /** The programa a reposición in a general clase uses; null when nobody can tell. */
  generalProgramId: string | null;
  /** Their own upcoming sesiones they still plan to go to, for overlaps. */
  own: StudentSession[];
  /** Sesiones they already have a pending or approved request for. */
  requested: Set<string>;
}

export async function makeupContext(db: Db, studentId: string, now: Date): Promise<MakeupContext | null> {
  const today = bogotaDate(now);
  const term = await currentTerm(db, today);
  if (!term) return null;
  const until = bogotaInstant(addDays(today, MAKEUP_DAYS_AHEAD + 1), '00:00');
  const [enrolled, balances, history, own, live] = await Promise.all([
    enrolledProgramIds(db, studentId, term.id, today),
    balancesOf(db, [studentId]).then((b) => b.get(studentId) ?? new Map<string, number>()),
    db.select().from(schema.makeupLedger).where(eq(schema.makeupLedger.personId, studentId)),
    studentSessions(db, studentId, now, until, now),
    db
      .select({ sessionId: schema.makeupRequest.sessionId })
      .from(schema.makeupRequest)
      .where(and(eq(schema.makeupRequest.studentId, studentId), inArray(schema.makeupRequest.status, LIVE))),
  ]);
  const entries: LedgerEntry[] = history.map((r) => ({
    programId: r.programId,
    delta: r.delta as 1 | -1,
    reason: r.reason as LedgerEntry['reason'],
    createdAt: r.createdAt,
  }));
  return {
    studentId,
    termId: term.id,
    now,
    programIds: new Set(makeupProgramIds(enrolled, balances)),
    generalProgramId: ledgerProgram(null, entries, enrolled),
    // A sesión they said they won't go to ("No voy") leaves that time free.
    own: own.filter((s) => s.status === 'scheduled' && s.state !== 'excused' && s.state !== 'absent'),
    requested: new Set(live.map((r) => r.sessionId)),
  };
}

/** The programa a reposición in this sesión uses, or null when the student can't take it. */
function programFor(ctx: MakeupContext, l: LoadedSession): string | null {
  if (l.course.kind !== 'weekly' || l.session.termId !== ctx.termId) return null;
  if (l.course.programId === null) return ctx.generalProgramId;
  return ctx.programIds.has(l.course.programId) ? l.course.programId : null;
}

/** Titles of the student's own sesiones that this one overlaps. */
function clashTitles(ctx: MakeupContext, l: LoadedSession): string[] {
  const window = { startsAt: l.session.startsAt, endsAt: l.session.endsAt };
  return ctx.own
    .filter((s) => s.id !== l.session.id)
    .filter((s) => sessionsOverlap(window, { startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) }))
    .map((s) => s.course.title);
}

/**
 * Upcoming sesiones (the next two weeks) the student could ask to attend as a reposición:
 * clases of their programas and general clases, minus the ones they are already on.
 */
export async function makeupOptions(db: Db, ctx: MakeupContext): Promise<MakeupOption[]> {
  const until = bogotaInstant(addDays(bogotaDate(ctx.now), MAKEUP_DAYS_AHEAD + 1), '00:00');
  const programIds = [...ctx.programIds];
  const loaded = await loadSessions(
    db,
    and(
      gt(schema.session.startsAt, ctx.now),
      lt(schema.session.startsAt, until),
      eq(schema.session.status, 'scheduled'),
      eq(schema.course.kind, 'weekly'),
      or(
        programIds.length ? inArray(schema.course.programId, programIds) : undefined,
        ctx.generalProgramId ? isNull(schema.course.programId) : undefined,
      ),
    ),
  );
  if (loaded.length === 0) return [];
  const rosters = await rostersOf(db, loaded.map((l) => l.session));
  return loaded
    .filter((l) => programFor(ctx, l) !== null)
    .filter((l) => !rosters.get(l.session.id)?.some((r) => r.personId === ctx.studentId) || ctx.requested.has(l.session.id))
    .map((l) => ({ ...makeupSessionView(l), clashesWith: clashTitles(ctx, l), requested: ctx.requested.has(l.session.id) }));
}

/** Checks a new request for a sesión and returns the programa it uses, or throws a Problem. */
export async function checkMakeupRequest(db: Db, ctx: MakeupContext, l: LoadedSession): Promise<string> {
  const programId = programFor(ctx, l);
  if (!programId) {
    throw new Problem(409, 'Solo puedes reponer en clases de tus programas o en clases generales');
  }
  const roster = (await rostersOf(db, [l.session])).get(l.session.id) ?? [];
  const problem = makeupRequestProblem(
    timing(l),
    {
      listed: roster.some((r) => r.personId === ctx.studentId),
      requested: ctx.requested.has(l.session.id),
      clashesWith: clashTitles(ctx, l),
    },
    ctx.now,
  );
  if (problem) throw new Problem(409, problem);
  return programId;
}

/** Makeup requests with their sesiones, people and programas, in the order given. */
async function withDetails(db: Db, rows: RequestRow[]) {
  if (rows.length === 0) return { sessionOf: new Map<string, LoadedSession>(), personOf: new Map(), programs: new Map<string, ProgramRef>() };
  const personIds = [...new Set(rows.flatMap((r) => [r.studentId, r.reviewedBy]).filter((id): id is string => id !== null))];
  const [sessions, people, programs] = await Promise.all([
    loadSessions(db, inArray(schema.session.id, [...new Set(rows.map((r) => r.sessionId))])),
    db.select().from(schema.person).where(inArray(schema.person.id, personIds)),
    programsById(db),
  ]);
  return {
    sessionOf: new Map(sessions.map((l) => [l.session.id, l])),
    personOf: new Map(people.map((p) => [p.id, p])),
    programs,
  };
}

/** Makeup requests for sesiones of a semestre, with the given statuses. */
async function requestsInTerm(db: Db, termId: string, statuses: RequestStatus[], studentId?: string) {
  const rows = await db
    .select({ request: schema.makeupRequest })
    .from(schema.makeupRequest)
    .innerJoin(schema.session, eq(schema.session.id, schema.makeupRequest.sessionId))
    .where(
      and(
        eq(schema.session.termId, termId),
        inArray(schema.makeupRequest.status, statuses),
        studentId ? eq(schema.makeupRequest.studentId, studentId) : undefined,
      ),
    )
    .orderBy(desc(schema.makeupRequest.createdAt));
  return rows.map((r) => r.request);
}

/** A student's makeup requests this semestre, newest first. */
export async function studentMakeupRequests(db: Db, studentId: string, termId: string): Promise<StudentMakeupRequest[]> {
  const rows = await requestsInTerm(db, termId, ['pending', 'approved', 'denied', 'withdrawn'], studentId);
  const { sessionOf, programs } = await withDetails(db, rows);
  return rows.map((r) => ({
    id: r.id,
    status: r.status as RequestStatus,
    program: programs.get(r.programId)!,
    session: makeupSessionView(sessionOf.get(r.sessionId)!),
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    reviewedAt: r.reviewedAt?.toISOString() ?? null,
    reply: r.reply,
  }));
}

/** This semestre's makeup requests for directors: pending oldest first, reviewed newest first. */
export async function directorMakeupRequests(
  db: Db,
  termId: string,
  list: ReviewList,
  now: Date,
): Promise<DirectorMakeupRequest[]> {
  const rows = await requestsInTerm(db, termId, STATUSES_OF[list]);
  if (list === 'pending') rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  else rows.sort((a, b) => (b.reviewedAt?.getTime() ?? 0) - (a.reviewedAt?.getTime() ?? 0));
  const { sessionOf, personOf, programs } = await withDetails(db, rows);
  const balances = await balancesOf(db, [...new Set(rows.map((r) => r.studentId))]);
  return rows.map((r) => {
    const student = personOf.get(r.studentId)!;
    const loaded = sessionOf.get(r.sessionId)!;
    return {
      id: r.id,
      status: r.status as RequestStatus,
      student: {
        id: student.id,
        fullName: student.fullName,
        documentType: student.documentType,
        documentNumber: student.documentNumber,
        phone: student.phone,
      },
      program: programs.get(r.programId)!,
      session: makeupSessionView(loaded),
      balance: balances.get(r.studentId)?.get(r.programId) ?? 0,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      approvalProblem: r.status === 'pending' ? makeupApprovalProblem(timing(loaded), now) : null,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      reviewedByName: r.reviewedBy ? (personOf.get(r.reviewedBy)?.fullName ?? null) : null,
      reply: r.reply,
    };
  });
}

/** A pending makeup request, or a Problem saying why it can't be answered. */
export async function pendingMakeupRequest(db: Db, requestId: string): Promise<RequestRow> {
  const [row] = await db.select().from(schema.makeupRequest).where(eq(schema.makeupRequest.id, requestId));
  if (!row) throw new Problem(404, 'No encontramos esa solicitud');
  if (row.status === 'withdrawn') throw new Problem(409, 'El estudiante retiró esta solicitud');
  if (row.status !== 'pending') throw new Problem(409, 'Esta solicitud ya fue respondida');
  return row;
}

/** The semestre a makeup request belongs to (its sesión's). */
export async function termOfSession(db: Db, sessionId: string): Promise<string> {
  const [row] = await db.select({ termId: schema.session.termId }).from(schema.session).where(eq(schema.session.id, sessionId));
  return row!.termId;
}

/** Every movement of a student's makeup balance, newest first, with the balance it left. */
export async function makeupMovements(db: Db, studentId: string): Promise<MakeupMovement[]> {
  const [rows, programs] = await Promise.all([
    db
      .select({
        entry: schema.makeupLedger,
        courseTitle: schema.course.title,
        startsAt: schema.session.startsAt,
      })
      .from(schema.makeupLedger)
      .innerJoin(schema.session, eq(schema.session.id, schema.makeupLedger.sessionId))
      .innerJoin(schema.course, eq(schema.course.id, schema.session.courseId))
      .where(eq(schema.makeupLedger.personId, studentId))
      .orderBy(asc(schema.makeupLedger.createdAt), asc(schema.session.startsAt)),
    programsById(db),
  ]);
  const after = runningBalances(rows.map((r) => ({ programId: r.entry.programId, delta: r.entry.delta as 1 | -1 })));
  return rows
    .map((r, i) => ({
      id: r.entry.id,
      program: programs.get(r.entry.programId)!,
      delta: r.entry.delta as 1 | -1,
      reason: r.entry.reason as MakeupMovement['reason'],
      balanceAfter: after[i]!,
      createdAt: r.entry.createdAt.toISOString(),
      session: { id: r.entry.sessionId, courseTitle: r.courseTitle, startsAt: r.startsAt.toISOString() },
    }))
    .reverse();
}
