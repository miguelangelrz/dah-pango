import {
  addDays,
  bogotaDate,
  findOverlaps,
  isLocked,
  parseIsoDate,
  sessionsOverlap,
  type IsoDate,
  type ScheduledCourse,
} from '@dah-pango/domain';
import type { Db } from './index';
import * as schema from './schema';

// Demo requests so Mis solicitudes and Revisión look like a running semestre: requests to add
// or change a clase and makeup requests, pending and answered (approved, denied, withdrawn).
// Approved makeups of past sesiones and approved mid-semestre joins are made with the history
// in seed-demo.ts, since they change who is on each list.

export interface DemoEnrollment {
  id: string;
  studentId: string;
  trackId: string | null;
  courseId: string | null;
  validFrom: IsoDate;
  validTo: IsoDate;
}

type SessionRow = typeof schema.session.$inferSelect;
type CourseRow = typeof schema.course.$inferSelect;
type Slot = { weekday: number; startsAt: string; endsAt: string };

interface Random {
  next: () => number;
  chance: (p: number) => boolean;
  pick: <T>(items: readonly T[]) => T;
  int: (min: number, max: number) => number;
}

export interface RequestSeedContext {
  rnd: Random;
  term: { id: string; startsOn: IsoDate; endsOn: IsoDate };
  directorId: string;
  now: Date;
  /** The first one is the demo student CC 1000000100. */
  students: { id: string; fullName: string }[];
  enrollments: DemoEnrollment[];
  courses: CourseRow[];
  slotsOf: (courseId: string) => Slot[];
  coursesOfTrack: (trackId: string) => string[];
  trackProgram: Map<string, string>;
  sessions: SessionRow[];
  ledger: { personId: string; programId: string; delta: number }[];
  /** The demo teacher: approved makeups prefer their sesiones, so their lists show them. */
  teacherId: string;
}

const HOUR = 3600_000;

const DENY_REPLIES = [
  'Ese horario está muy lleno este bloque. Probemos el próximo.',
  'Primero termina el bloque en tu clase actual y lo revisamos.',
  'Esa clase es de otro nivel. Hablemos en la academia.',
];
const MAKEUP_DENY_REPLIES = ['Ese día hay ensayo de coreografía, mejor otra fecha.', 'Ese grupo está completo, intenta otro día.'];
const REQUEST_NOTES = [
  'Me cambiaron el horario del trabajo',
  'Quiero entrenar más días',
  'Una amiga está en esa clase',
  'Me queda mejor ese horario por la universidad',
];
const MAKEUP_NOTES = ['Falté el lunes por trabajo', 'Estuve enferma la semana pasada', 'Tuve parcial el martes', 'Me tocó viajar'];

export async function seedRequests(tx: Db, ctx: RequestSeedContext) {
  const { rnd, term, directorId, now } = ctx;
  const today = bogotaDate(now);
  const courseOf = new Map(ctx.courses.map((c) => [c.id, c]));
  const withSlots = ctx.courses.filter((c) => c.kind === 'weekly' && ctx.slotsOf(c.id).length > 0);

  /** The clases a student is in from today on, with the inscripción and programa of each. */
  function current(studentId: string) {
    const out: { courseId: string; enrollmentId: string; programId: string | null }[] = [];
    for (const e of ctx.enrollments) {
      if (e.studentId !== studentId || parseIsoDate(e.validTo) < parseIsoDate(today)) continue;
      const ids = e.trackId ? ctx.coursesOfTrack(e.trackId) : [e.courseId!];
      for (const courseId of ids) {
        if (out.some((x) => x.courseId === courseId)) continue;
        const programId = e.trackId ? (ctx.trackProgram.get(e.trackId) ?? null) : (courseOf.get(courseId)?.programId ?? null);
        out.push({ courseId, enrollmentId: e.id, programId });
      }
    }
    return out;
  }

  const scheduled = (courseId: string): ScheduledCourse => ({
    courseId,
    slots: ctx.slotsOf(courseId),
    validFrom: today,
    validTo: term.endsOn,
  });
  const fits = (mine: string[], candidate: string) =>
    findOverlaps([...mine.map(scheduled), scheduled(candidate)]).length === 0;

  // Requests to add or change a clase: pending, denied and withdrawn ones. The demo student
  // (the first one) gets a pending change and a denied one.
  const plan: ('pending' | 'denied' | 'withdrawn')[] = [
    'pending', 'denied',
    'pending', 'pending', 'denied', 'pending', 'withdrawn', 'pending', 'denied', 'pending', 'pending', 'withdrawn', 'pending', 'denied',
  ];
  const enrollmentRequests: (typeof schema.enrollmentRequest.$inferInsert)[] = [];
  const asked = new Set<string>(); // studentId:courseId with a pending request
  let who = 0;
  for (const [n, status] of plan.entries()) {
    const student = n < 2 ? ctx.students[0]! : ctx.students[(who = (who + rnd.int(1, 3)) % ctx.students.length)]!;
    const mine = current(student.id);
    if (mine.length === 0) continue;
    const mineIds = mine.map((m) => m.courseId);
    const free = (c: CourseRow) => !mineIds.includes(c.id) && !(status === 'pending' && asked.has(`${student.id}:${c.id}`));

    let row: Partial<typeof schema.enrollmentRequest.$inferInsert> | null = null;
    if (n === 0 || rnd.chance(0.5)) {
      // Change one of their clases for another of the same programa.
      const replaced = rnd.pick(mine);
      if (status === 'pending' && asked.has(`${student.id}:replaces:${replaced.courseId}`)) continue;
      const others = mineIds.filter((id) => id !== replaced.courseId);
      const options = withSlots.filter((c) => c.programId === replaced.programId && free(c) && fits(others, c.id));
      if (options.length > 0) {
        const course = rnd.pick(options);
        row = { action: 'swap', courseId: course.id, replacesEnrollmentId: replaced.enrollmentId, replacesCourseId: replaced.courseId };
        if (status === 'pending') asked.add(`${student.id}:replaces:${replaced.courseId}`);
      }
    }
    if (!row) {
      const options = withSlots.filter((c) => free(c) && fits(mineIds, c.id));
      if (options.length === 0) continue;
      row = { action: 'join', courseId: rnd.pick(options).id };
    }
    if (status === 'pending') asked.add(`${student.id}:${row.courseId}`);

    const createdAt =
      status === 'pending' ? new Date(now.getTime() - rnd.int(2, 96) * HOUR) : new Date(now.getTime() - rnd.int(5, 20) * 24 * HOUR);
    enrollmentRequests.push({
      studentId: student.id,
      termId: term.id,
      action: row.action!,
      courseId: row.courseId ?? null,
      replacesEnrollmentId: row.replacesEnrollmentId ?? null,
      replacesCourseId: row.replacesCourseId ?? null,
      note: rnd.chance(0.6) ? rnd.pick(REQUEST_NOTES) : null,
      status,
      createdAt,
      ...(status === 'denied'
        ? { reviewedBy: directorId, reviewedAt: new Date(createdAt.getTime() + rnd.int(4, 30) * HOUR), reply: rnd.pick(DENY_REPLIES) }
        : {}),
    });
  }
  if (enrollmentRequests.length > 0) await tx.insert(schema.enrollmentRequest).values(enrollmentRequests);

  // Makeup requests for the coming two weeks: pending, approved (the student is on the list),
  // denied and withdrawn. The demo student gets a pending one and an approved one.
  const balance = (personId: string, programId: string) =>
    ctx.ledger.filter((l) => l.personId === personId && l.programId === programId).reduce((sum, l) => sum + l.delta, 0);
  const until = new Date(now.getTime() + 14 * 24 * HOUR);
  const upcoming = ctx.sessions
    .filter((s) => s.status === 'scheduled' && s.startsAt > now && s.startsAt < until)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const live = new Set<string>(); // studentId:sessionId

  function makeupTarget(studentId: string, preferTeacher: boolean): SessionRow | null {
    const mine = current(studentId);
    const programs = new Set(mine.map((m) => m.programId).filter((p): p is string => p !== null));
    for (const l of ctx.ledger) if (l.personId === studentId && balance(studentId, l.programId) > 0) programs.add(l.programId);
    const own = upcoming.filter((s) => mine.some((m) => m.courseId === s.courseId));
    const options = upcoming.filter((s) => {
      const programId = courseOf.get(s.courseId)?.programId;
      return (
        programId &&
        programs.has(programId) &&
        !mine.some((m) => m.courseId === s.courseId) &&
        !live.has(`${studentId}:${s.id}`) &&
        !own.some((o) => sessionsOverlap(o, s))
      );
    });
    const preferred = preferTeacher ? options.filter((s) => s.teacherId === ctx.teacherId) : [];
    return preferred.length > 0 ? rnd.pick(preferred) : options.length > 0 ? rnd.pick(options) : null;
  }

  const makeupPlan: ('pending' | 'approved' | 'denied' | 'withdrawn')[] = [
    'pending', 'approved',
    'pending', 'approved', 'pending', 'approved', 'denied', 'pending', 'approved', 'pending', 'withdrawn', 'pending', 'denied', 'pending',
  ];
  const makeupRequests: (typeof schema.makeupRequest.$inferInsert)[] = [];
  who = 0;
  for (const [n, status] of makeupPlan.entries()) {
    const student = n < 2 ? ctx.students[0]! : ctx.students[(who = (who + rnd.int(1, 4)) % ctx.students.length)]!;
    const session = makeupTarget(student.id, status === 'approved');
    if (!session) continue;
    if (status === 'pending' || status === 'approved') live.add(`${student.id}:${session.id}`);
    // Never in the future, and before the sesión starts.
    const latest = Math.min(now.getTime(), session.startsAt.getTime()) - HOUR;
    const createdAt = new Date(latest - rnd.int(2, 48) * HOUR);
    const answered = status === 'approved' || status === 'denied';
    makeupRequests.push({
      studentId: student.id,
      sessionId: session.id,
      programId: courseOf.get(session.courseId)!.programId!,
      note: rnd.chance(0.6) ? rnd.pick(MAKEUP_NOTES) : null,
      status,
      createdAt,
      ...(answered
        ? {
            reviewedBy: directorId,
            reviewedAt: new Date(Math.min(latest, createdAt.getTime() + rnd.int(1, 20) * HOUR)),
            reply: status === 'denied' ? rnd.pick(MAKEUP_DENY_REPLIES) : rnd.chance(0.5) ? 'Listo, te esperamos.' : null,
          }
        : {}),
    });
  }

  // A couple of denied makeups in sesiones that already passed.
  const past = ctx.sessions.filter((s) => isLocked(s.endsAt, now) && s.startsAt > new Date(`${addDays(today, -30)}T05:00:00Z`));
  for (let i = 0; i < 2 && past.length > 0; i++) {
    const s = rnd.pick(past);
    const programId = courseOf.get(s.courseId)?.programId;
    const student = rnd.pick(ctx.students);
    if (!programId || current(student.id).some((m) => m.courseId === s.courseId)) continue;
    const createdAt = new Date(s.startsAt.getTime() - rnd.int(30, 72) * HOUR);
    makeupRequests.push({
      studentId: student.id,
      sessionId: s.id,
      programId,
      status: 'denied',
      createdAt,
      reviewedBy: directorId,
      reviewedAt: new Date(createdAt.getTime() + rnd.int(2, 20) * HOUR),
      reply: rnd.pick(MAKEUP_DENY_REPLIES),
    });
  }
  if (makeupRequests.length > 0) await tx.insert(schema.makeupRequest).values(makeupRequests);

  return { enrollmentRequests: enrollmentRequests.length, makeupRequests: makeupRequests.length };
}
