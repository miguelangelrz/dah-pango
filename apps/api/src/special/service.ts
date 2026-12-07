import type {
  DirectorSpecialClass,
  DirectorSpecialClassDetail,
  SpecialClass,
  SpecialSignupRow,
  StudentSpecialClass,
} from '@dah-pango/contracts';
import { specialClassInput } from '@dah-pango/contracts';
import type { Db } from '@dah-pango/db';
import { schema } from '@dah-pango/db';
import {
  blockForDate,
  bogotaInstant,
  cancelSignupProblem,
  sessionsOverlap,
  signupProblem,
  specialEditProblem,
  specialSlug,
  specialTimingProblem,
  termForDate,
  type AttendanceState,
} from '@dah-pango/domain';
import { and, asc, eq, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { Problem } from '../admin/calendar';
import { documentOf, loadSessions, rostersOf, type LoadedSession } from '../attendance/service';
import { studentSessions } from '../student/service';

// Special clases: a clase of kind `special` with one dated sesión. Directors create and
// edit them; students sign up ahead (`special_signup`), which puts them on the sesión's
// list with origin `signup` (see `rostersOf`); anyone else joins at the door as a walk-in.

type ParsedInput = z.output<typeof specialClassInput>;

export const timing = (l: LoadedSession) => ({
  startsAt: l.session.startsAt,
  endsAt: l.session.endsAt,
  status: l.session.status as 'scheduled' | 'cancelled' | 'rescheduled',
});

/** Special clases with their sesión, in start order. */
export function loadSpecialClasses(db: Db, where?: SQL): Promise<LoadedSession[]> {
  return loadSessions(db, and(eq(schema.course.kind, 'special'), where));
}

export async function loadSpecialClass(db: Db, courseId: string): Promise<LoadedSession | null> {
  const [row] = await loadSpecialClasses(db, eq(schema.course.id, courseId));
  return row ?? null;
}

interface ListCounts {
  signups: number;
  walkIns: number;
}

/** How many signed up ahead and how many came to the door, per sesión. */
async function countsOf(db: Db, sessionIds: string[]): Promise<Map<string, ListCounts>> {
  const out = new Map<string, ListCounts>(sessionIds.map((id) => [id, { signups: 0, walkIns: 0 }]));
  if (sessionIds.length === 0) return out;
  const [signups, walkIns] = await Promise.all([
    db
      .select({ sessionId: schema.specialSignup.sessionId, total: sql<number>`count(*)::int` })
      .from(schema.specialSignup)
      .where(and(inArray(schema.specialSignup.sessionId, sessionIds), isNull(schema.specialSignup.cancelledAt)))
      .groupBy(schema.specialSignup.sessionId),
    db
      .select({ sessionId: schema.attendance.sessionId, total: sql<number>`count(*)::int` })
      .from(schema.attendance)
      .where(and(inArray(schema.attendance.sessionId, sessionIds), eq(schema.attendance.origin, 'walk_in')))
      .groupBy(schema.attendance.sessionId),
  ]);
  for (const r of signups) out.get(r.sessionId)!.signups = Number(r.total);
  for (const r of walkIns) out.get(r.sessionId)!.walkIns = Number(r.total);
  return out;
}

function specialClassView(l: LoadedSession, signupCount: number): SpecialClass {
  return {
    id: l.course.id,
    sessionId: l.session.id,
    title: l.course.title,
    style: l.course.style,
    description: l.course.description,
    program: l.program,
    startsAt: l.session.startsAt.toISOString(),
    endsAt: l.session.endsAt.toISOString(),
    status: l.session.status as SpecialClass['status'],
    modality: l.session.modality as SpecialClass['modality'],
    room: l.course.room,
    teacherName: l.teacher.fullName,
    signupCount,
  };
}

export async function directorSpecialClasses(db: Db, loaded: LoadedSession[], now: Date): Promise<DirectorSpecialClass[]> {
  const counts = await countsOf(db, loaded.map((l) => l.session.id));
  return loaded.map((l) => {
    const c = counts.get(l.session.id)!;
    return {
      ...specialClassView(l, c.signups),
      teacher: l.teacher,
      onlineUrl: l.course.onlineUrl,
      editProblem: specialEditProblem(timing(l), now),
      walkInCount: c.walkIns,
    };
  });
}

/** One special clase with everyone signed up ahead, in sign-up order. */
export async function directorSpecialClassDetail(db: Db, l: LoadedSession, now: Date): Promise<DirectorSpecialClassDetail> {
  const [view] = await directorSpecialClasses(db, [l], now);
  const [rows, marks] = await Promise.all([
    db
      .select({ signup: schema.specialSignup, person: schema.person })
      .from(schema.specialSignup)
      .innerJoin(schema.person, eq(schema.person.id, schema.specialSignup.personId))
      .where(and(eq(schema.specialSignup.sessionId, l.session.id), isNull(schema.specialSignup.cancelledAt)))
      .orderBy(asc(schema.specialSignup.signedUpAt)),
    db.select().from(schema.attendance).where(eq(schema.attendance.sessionId, l.session.id)),
  ]);
  const signups: SpecialSignupRow[] = rows.map(({ signup, person }) => ({
    personId: person.id,
    fullName: person.fullName,
    document: documentOf(person),
    phone: person.phone,
    signedUpAt: signup.signedUpAt.toISOString(),
    state: (marks.find((m) => m.personId === person.id)?.state as AttendanceState | undefined) ?? null,
  }));
  return { ...view!, signups };
}

/** The teacher of the clase: one of the academy's, or a new guest known by name. */
async function teacherFor(tx: Db, teacher: ParsedInput['teacher']): Promise<string> {
  if ('teacherId' in teacher) {
    const [grant] = await tx
      .select()
      .from(schema.roleGrant)
      .where(and(eq(schema.roleGrant.personId, teacher.teacherId), eq(schema.roleGrant.role, 'teacher')));
    if (!grant) throw new Problem(404, 'Esa persona no es profe de la academia');
    return teacher.teacherId;
  }
  // Guests may come with only a name; the phone is a placeholder until someone adds it.
  const [guest] = await tx
    .insert(schema.person)
    .values({ fullName: teacher.guest.fullName, phone: teacher.guest.phone ?? '0000000' })
    .returning({ id: schema.person.id });
  await tx.insert(schema.roleGrant).values({ personId: guest!.id, role: 'teacher' });
  return guest!.id;
}

/** Checks the date and time and returns where the sesión goes: its semestre, bloque and instants. */
async function placeInCalendar(tx: Db, input: ParsedInput, now: Date) {
  const terms = await tx.select().from(schema.term);
  const problem = specialTimingProblem(input, terms, now);
  if (problem) throw new Problem(400, problem);
  const term = termForDate(terms, input.date)!;
  const blocks = await tx.select().from(schema.block).where(eq(schema.block.termId, term.id));
  const block = blocks.length ? blockForDate(blocks, input.date) : undefined;
  return {
    termId: term.id,
    blockId: block ? (blocks.find((b) => b.number === block.number)?.id ?? null) : null,
    startsAt: bogotaInstant(input.date, input.startsAt),
    endsAt: bogotaInstant(input.date, input.endsAt),
  };
}

async function checkProgram(tx: Db, programId: string | null) {
  if (!programId) return;
  const [found] = await tx.select({ id: schema.program.id }).from(schema.program).where(eq(schema.program.id, programId));
  if (!found) throw new Problem(404, 'No encontramos ese programa');
}

const courseFields = (input: ParsedInput) => ({
  title: input.title,
  style: input.style ?? null,
  description: input.description ?? null,
  programId: input.programId,
  modality: input.modality,
  room: input.modality === 'on_site' ? (input.room ?? null) : null,
  onlineUrl: input.modality === 'online' ? (input.onlineUrl ?? null) : null,
  startsOn: input.date,
  endsOn: input.date,
});

/** A new special clase and its sesión. Returns the clase id. */
export async function createSpecialClass(tx: Db, input: ParsedInput, now: Date): Promise<string> {
  await checkProgram(tx, input.programId);
  const place = await placeInCalendar(tx, input, now);
  const teacherId = await teacherFor(tx, input.teacher);
  const [course] = await tx
    .insert(schema.course)
    .values({
      ...courseFields(input),
      kind: 'special',
      slug: specialSlug(input.title, input.date, randomBytes(3).toString('hex')),
      defaultTeacherId: teacherId,
    })
    .returning({ id: schema.course.id });
  await tx.insert(schema.session).values({
    courseId: course!.id,
    ...place,
    teacherId,
    modality: input.modality,
  });
  return course!.id;
}

/**
 * Saves a director's changes before the clase starts. A new teacher is logged as a
 * handoff, as when a sesión changes hands on the attendance screen.
 */
export async function updateSpecialClass(tx: Db, l: LoadedSession, input: ParsedInput, madeBy: string, now: Date) {
  const problem = specialEditProblem(timing(l), now);
  if (problem) throw new Problem(409, problem);
  await checkProgram(tx, input.programId);
  const place = await placeInCalendar(tx, input, now);
  const sameTeacher = 'teacherId' in input.teacher && input.teacher.teacherId === l.session.teacherId;
  const teacherId = sameTeacher ? l.session.teacherId : await teacherFor(tx, input.teacher);
  await tx
    .update(schema.course)
    .set({ ...courseFields(input), defaultTeacherId: teacherId })
    .where(eq(schema.course.id, l.course.id));
  await tx
    .update(schema.session)
    .set({ ...place, teacherId, modality: input.modality })
    .where(eq(schema.session.id, l.session.id));
  if (teacherId !== l.session.teacherId) {
    await tx.insert(schema.sessionHandoff).values({
      sessionId: l.session.id,
      fromTeacherId: l.session.teacherId,
      toTeacherId: teacherId,
      madeBy,
      madeAt: now,
    });
  }
}

/**
 * Upcoming special clases for a student (until they end), with whether they signed up and
 * which of their own sesiones each one overlaps. Sesiones they said they won't go to
 * ("No voy") leave that time free, as for reposiciones.
 */
export async function studentSpecialClasses(db: Db, studentId: string, now: Date, courseId?: string): Promise<StudentSpecialClass[]> {
  const loaded = await loadSpecialClasses(
    db,
    and(
      gt(schema.session.endsAt, now),
      eq(schema.session.status, 'scheduled'),
      courseId ? eq(schema.course.id, courseId) : undefined,
    ),
  );
  if (loaded.length === 0) return [];
  const last = loaded.reduce((max, l) => (l.session.endsAt > max ? l.session.endsAt : max), now);
  const [rosters, counts, own] = await Promise.all([
    rostersOf(db, loaded.map((l) => l.session)),
    countsOf(db, loaded.map((l) => l.session.id)),
    studentSessions(db, studentId, new Date(now.getTime() - 24 * 60 * 60 * 1000), last, now),
  ]);
  const busy = own.filter((s) => s.status === 'scheduled' && s.state !== 'excused' && s.state !== 'absent');

  return loaded.map((l) => {
    const row = rosters.get(l.session.id)?.find((r) => r.personId === studentId);
    const signedUp = row?.origin === 'signup';
    const clashesWith = busy
      .filter((s) => s.id !== l.session.id)
      .filter((s) => sessionsOverlap(l.session, { startsAt: new Date(s.startsAt), endsAt: new Date(s.endsAt) }))
      .map((s) => s.course.title);
    return {
      ...specialClassView(l, counts.get(l.session.id)!.signups),
      signedUp,
      onlineUrl: signedUp ? l.course.onlineUrl : null,
      clashesWith,
      signupProblem: signupProblem(timing(l), { listed: Boolean(row), clashesWith }, now),
      cancelProblem: signedUp ? cancelSignupProblem(timing(l), true, now) : null,
    };
  });
}

/** The live sign-up of a person for a sesión, if any. */
export async function liveSignup(db: Db, sessionId: string, personId: string) {
  const [row] = await db
    .select()
    .from(schema.specialSignup)
    .where(
      and(
        eq(schema.specialSignup.sessionId, sessionId),
        eq(schema.specialSignup.personId, personId),
        isNull(schema.specialSignup.cancelledAt),
      ),
    );
  return row ?? null;
}
