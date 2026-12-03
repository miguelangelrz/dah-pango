import type { DirectorEnrollmentRequest, ReviewList } from '@dah-pango/contracts';
import type { Db } from '@dah-pango/db';
import { schema } from '@dah-pango/db';
import {
  ENROLLMENT_ACTION_LABELS,
  approvedStartProblem,
  bogotaInstant,
  earliestApprovedStart,
  parseIsoDate,
  planLeave,
  type EnrollmentAction,
  type IsoDate,
  type RequestStatus,
} from '@dah-pango/domain';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { Problem } from '../admin/calendar';
import {
  clashTitles,
  enrolledCourses,
  requestProgramId,
  startedToday,
  studentCourseView,
  type EnrolledCourse,
  type LoadedCourses,
} from '../student/programs';
import { programsById } from '../student/service';

// Director review of students' requests to add or change a clase: the list with what each
// request would mean today, and applying an approved one to the student's inscripciones.

type TermRow = typeof schema.term.$inferSelect;
type RequestRow = typeof schema.enrollmentRequest.$inferSelect;
type CourseRow = typeof schema.course.$inferSelect;

const STATUSES_OF: Record<ReviewList, RequestStatus[]> = {
  pending: ['pending'],
  reviewed: ['approved', 'denied'],
};

/** The last day a clase can start: the end of the semestre, or the clase's own end. */
function latestStart(term: TermRow, course: CourseRow): IsoDate {
  return course.endsOn && course.endsOn < term.endsOn ? course.endsOn : term.endsOn;
}

/** The clases a request adds or replaces. */
function involvedCourseIds(r: RequestRow): string[] {
  return [r.courseId, r.replacesCourseId].filter((id): id is string => id !== null);
}

/**
 * This semestre's requests in one list: pending ones (oldest first) with the start days a
 * director can pick and what the new clase would overlap, or reviewed ones (newest first).
 */
export async function reviewList(
  db: Db,
  loaded: LoadedCourses,
  term: TermRow,
  list: ReviewList,
  today: IsoDate,
  now: Date,
): Promise<DirectorEnrollmentRequest[]> {
  const rows = await db
    .select()
    .from(schema.enrollmentRequest)
    .where(
      and(eq(schema.enrollmentRequest.termId, term.id), inArray(schema.enrollmentRequest.status, STATUSES_OF[list])),
    )
    .orderBy(
      list === 'pending' ? asc(schema.enrollmentRequest.createdAt) : desc(schema.enrollmentRequest.reviewedAt),
    );
  if (rows.length === 0) return [];

  const personIds = [
    ...new Set(rows.flatMap((r) => [r.studentId, r.reviewedBy]).filter((id): id is string => id !== null)),
  ];
  const [people, programs] = await Promise.all([
    db.select().from(schema.person).where(inArray(schema.person.id, personIds)),
    programsById(db),
  ]);
  const personOf = new Map(people.map((p) => [p.id, p]));

  // What each pending request is checked against: the student's clases from today on and
  // the clases whose sesión already started today.
  const mineOf = new Map<string, EnrolledCourse[]>();
  let started = new Set<string>();
  if (list === 'pending') {
    for (const studentId of new Set(rows.map((r) => r.studentId))) {
      mineOf.set(studentId, await enrolledCourses(db, loaded, studentId, term.id, today));
    }
    started = await startedToday(db, [...new Set(rows.flatMap(involvedCourseIds))], bogotaInstant(today, '00:00'), now);
  }

  const courseView = (id: string | null) => {
    const c = id ? loaded.courses.get(id) : undefined;
    return c ? studentCourseView(loaded, c) : null;
  };

  return rows.map((r) => {
    const student = personOf.get(r.studentId)!;
    const mine = mineOf.get(r.studentId) ?? [];
    const programId = requestProgramId(loaded, mine, r);
    const course = r.courseId ? loaded.courses.get(r.courseId) : undefined;
    let review: DirectorEnrollmentRequest['review'] = null;
    if (r.status === 'pending' && course) {
      const earliestStart = earliestApprovedStart({
        today,
        startedToday: involvedCourseIds(r).some((id) => started.has(id)),
        termStartsOn: term.startsOn,
        termEndsOn: term.endsOn,
      });
      review = {
        earliestStart,
        latestStart: latestStart(term, course),
        clashesWith: clashTitles(loaded, mine, course, { today: earliestStart, endsOn: term.endsOn }, r.replacesCourseId ?? undefined),
      };
    }
    return {
      id: r.id,
      action: r.action as EnrollmentAction,
      status: r.status as RequestStatus,
      student: {
        id: student.id,
        fullName: student.fullName,
        documentType: student.documentType,
        documentNumber: student.documentNumber,
        phone: student.phone,
      },
      program: programId ? (programs.get(programId) ?? null) : null,
      course: courseView(r.courseId),
      replacesCourse: courseView(r.replacesCourseId),
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      review,
      approvedStart: r.approvedStart,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      reviewedByName: r.reviewedBy ? (personOf.get(r.reviewedBy)?.fullName ?? null) : null,
      reply: r.reply,
    };
  });
}

/** A pending request of the semestre, or a Problem saying why it can't be answered. */
export async function pendingRequest(db: Db, requestId: string): Promise<RequestRow> {
  const [row] = await db.select().from(schema.enrollmentRequest).where(eq(schema.enrollmentRequest.id, requestId));
  if (!row) throw new Problem(404, 'No encontramos esa solicitud');
  if (row.status === 'withdrawn') throw new Problem(409, 'El estudiante retiró esta solicitud');
  if (row.status !== 'pending') throw new Problem(409, 'Esta solicitud ya fue respondida');
  return row;
}

export interface Approval {
  request: RequestRow;
  term: TermRow;
  loaded: LoadedCourses;
  startsOn: IsoDate;
  today: IsoDate;
  now: Date;
  directorId: string;
}

/**
 * Applies an approved request from `startsOn`, recording one enrollment_change for it.
 * Adding opens a single-clase inscripción until the end of the semestre. Changing also
 * closes the old clase the day before (a línea keeps its other clases one by one, as when
 * the student cancels a clase).
 */
export async function applyApproval(db: Db, a: Approval): Promise<void> {
  const { request: r, term, loaded, startsOn } = a;
  const course = r.courseId ? loaded.courses.get(r.courseId) : undefined;
  if (!course || (course.endsOn && parseIsoDate(course.endsOn) < parseIsoDate(startsOn))) {
    throw new Problem(409, 'Esa clase ya no tiene sesiones desde esa fecha');
  }
  const started = await startedToday(db, involvedCourseIds(r), bogotaInstant(a.today, '00:00'), a.now);
  const problem = approvedStartProblem(startsOn, {
    today: a.today,
    startedToday: involvedCourseIds(r).some((id) => started.has(id)),
    termStartsOn: term.startsOn,
    termEndsOn: latestStart(term, course),
  });
  if (problem) throw new Problem(409, problem);

  // The student's clases still running on the start day.
  const mine = await enrolledCourses(db, loaded, r.studentId, term.id, startsOn);
  if (mine.some((m) => m.course.id === course.id)) throw new Problem(409, `Ya está inscrito en ${course.title}`);
  const current = r.replacesCourseId ? mine.find((m) => m.course.id === r.replacesCourseId) : undefined;
  if (r.action === 'swap') {
    const title = r.replacesCourseId ? (loaded.courses.get(r.replacesCourseId)?.title ?? 'la clase') : 'la clase';
    if (!current) throw new Problem(409, `Desde esa fecha ya no está en ${title}`);
    if (current.enrollment.closedByChange) throw new Problem(409, `${title} ya tiene otro cambio programado`);
  }
  const clashes = clashTitles(loaded, mine, course, { today: startsOn, endsOn: term.endsOn }, r.replacesCourseId ?? undefined);
  if (clashes.length > 0) throw new Problem(409, `Se cruza en horario con ${clashes.join(', ')}`);

  const [change] = await db
    .insert(schema.enrollmentChange)
    .values({
      studentId: r.studentId,
      requestId: r.id,
      effectiveOn: startsOn,
      reason: `${ENROLLMENT_ACTION_LABELS[r.action as EnrollmentAction]} (solicitud aprobada)`,
      madeBy: a.directorId,
      madeAt: a.now,
    })
    .returning();
  const opened = { studentId: r.studentId, termId: term.id, openedByChange: change!.id };

  if (current) {
    const { enrollment } = current;
    const elsewhere = new Set(mine.filter((m) => m.enrollment.id !== enrollment.id).map((m) => m.course.id));
    const others = enrollment.trackId
      ? loaded.coursesOfTrack(enrollment.trackId).filter((id) => id !== current.course.id && !elsewhere.has(id))
      : [];
    const plan = planLeave(enrollment, startsOn, others);
    if (plan.closeValidTo === null) throw new Problem(409, 'Esa inscripción ya termina antes de esa fecha');
    await db
      .update(schema.enrollment)
      .set({ validTo: plan.closeValidTo, closedByChange: change!.id })
      .where(eq(schema.enrollment.id, enrollment.id));
    if (plan.keep.length > 0) await db.insert(schema.enrollment).values(plan.keep.map((k) => ({ ...opened, ...k })));
  }
  await db
    .insert(schema.enrollment)
    .values({ ...opened, courseId: course.id, validFrom: startsOn, validTo: term.endsOn });
}
