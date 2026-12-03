import type { CourseLeaveResult, CourseOption, Me, StudentEnrollmentRequest, StudentProgram } from '@dah-pango/contracts';
import { schema } from '@dah-pango/db';
import { createTestDb } from '@dah-pango/db/testing';
import { addDays, bogotaDate, bogotaInstant, isoWeekday } from '@dah-pango/domain';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';

type TestDb = Awaited<ReturnType<typeof createTestDb>>['db'];

// The API's clock is 18:30 Bogotá today, inside a semestre around today.
const TODAY = bogotaDate(new Date());
const NOW = bogotaInstant(TODAY, '18:30');
const WEEKDAY = isoWeekday(TODAY);

let db: TestDb;
let app: ReturnType<typeof buildApp>;
let termId: string;
let houseId: string; // At My House
let rougeId: string; // En Rouge
let trackId: string; // a línea of At My House with Funcional and House
let funcional: string; // today 18:00–19:00, in the línea
let house: string; // today 20:00–21:00, in the línea
let hiphop: string; // At My House, today 18:30–19:30: clashes with Funcional
let breaking: string; // At My House, the next day 18:00–19:00
let dancehall: string; // En Rouge, the next day 20:00–21:00
let student: { cookie: string; me: Me };

function cookieOf(res: { cookies: { name: string; value: string }[] }) {
  const c = res.cookies.find((c) => c.name === 'dp_session');
  return c ? `dp_session=${c.value}` : '';
}

async function member(documentNumber: string, fullName: string) {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/signup',
    payload: { fullName, documentType: 'CC', documentNumber, phone: '3001234567', password: 'clave-segura' },
  });
  const cookie = cookieOf(res);
  const me = res.json() as Me;
  await app.inject({
    method: 'POST',
    url: '/auth/consents',
    headers: { cookie },
    payload: { legalDocumentIds: me.pendingLegalDocuments.map((d) => d.id) },
  });
  return { cookie, me };
}

async function enroll(studentId: string, target: { trackId?: string; courseId?: string }, validFrom = addDays(TODAY, -30)) {
  const [change] = await db.insert(schema.enrollmentChange).values({ studentId, effectiveOn: validFrom, madeBy: studentId }).returning();
  const [row] = await db
    .insert(schema.enrollment)
    .values({
      studentId,
      termId,
      trackId: target.trackId ?? null,
      courseId: target.courseId ?? null,
      validFrom,
      validTo: addDays(TODAY, 60),
      openedByChange: change!.id,
    })
    .returning();
  return row!.id;
}

async function newCourse(title: string, program: string | null, weekday: number, startsAt: string, endsAt: string) {
  const [c] = await db.insert(schema.course).values({ programId: program, slug: title.toLowerCase(), title }).returning();
  await db.insert(schema.courseSlot).values({ courseId: c!.id, weekday, startsAt, endsAt });
  return c!.id;
}

const get = <T>(url: string) => app.inject({ method: 'GET', url, headers: { cookie: student.cookie } }).then((r) => r.json() as T);
const post = (url: string, payload: object = {}) =>
  app.inject({ method: 'POST', url, headers: { cookie: student.cookie }, payload });

beforeEach(async () => {
  ({ db } = await createTestDb());
  app = buildApp({ db, clock: () => NOW });
  await db.insert(schema.legalDocument).values([
    { kind: 'terms', version: '1', body: 't', publishedAt: new Date('2026-07-01') },
    { kind: 'data_policy', version: '1', body: 'd', publishedAt: new Date('2026-07-01') },
  ]);
  const [term] = await db
    .insert(schema.term)
    .values({ name: 'Semestre', startsOn: addDays(TODAY, -60), endsOn: addDays(TODAY, 60) })
    .returning();
  termId = term!.id;
  const programs = await db
    .insert(schema.program)
    .values([
      { slug: 'at-my-house', name: 'At My House' },
      { slug: 'en-rouge', name: 'En Rouge' },
    ])
    .returning();
  houseId = programs[0]!.id;
  rougeId = programs[1]!.id;
  const [track] = await db.insert(schema.track).values({ programId: houseId, slug: 'coreo', name: 'Coreografía' }).returning();
  trackId = track!.id;
  const next = (WEEKDAY % 7) + 1;
  funcional = await newCourse('Funcional', houseId, WEEKDAY, '18:00', '19:00');
  house = await newCourse('House', houseId, WEEKDAY, '20:00', '21:00');
  hiphop = await newCourse('Hip Hop', houseId, WEEKDAY, '18:30', '19:30');
  breaking = await newCourse('Breaking', houseId, next, '18:00', '19:00');
  dancehall = await newCourse('Dancehall', rougeId, next, '20:00', '21:00');
  await db.insert(schema.trackCourse).values([
    { trackId, courseId: funcional },
    { trackId, courseId: house },
  ]);
  student = await member('100', 'Sofía');
});

describe('Mis programas', () => {
  it('lists only the programas the student has clases in, líneas flattened', async () => {
    await enroll(student.me.id, { trackId });
    const programs = await get<StudentProgram[]>('/student/programs');
    expect(programs.map((p) => p.program?.name ?? null)).toEqual(['At My House']);
    expect(programs[0]!.courses.map((c) => c.title)).toEqual(['Funcional', 'House']);
  });

  it('offers the clases not taken yet, marking the ones that clash', async () => {
    await enroll(student.me.id, { trackId });
    const options = await get<CourseOption[]>(`/student/course-options?programId=${houseId}`);
    // Sorted by weekday: on a Sunday, Breaking (the next day, Monday) comes first.
    const expected: [string, string[]][] = [
      ['Hip Hop', ['Funcional']],
      ['Breaking', []],
    ];
    if (WEEKDAY === 7) expected.reverse();
    expect(options.map((o) => [o.title, o.clashesWith])).toEqual(expected);
  });

  it('does not count the clase being changed as a clash', async () => {
    await enroll(student.me.id, { trackId });
    const options = await get<CourseOption[]>(`/student/course-options?programId=${houseId}&replacesCourseId=${funcional}`);
    expect(options.find((o) => o.id === hiphop)!.clashesWith).toEqual([]);
  });
});

describe('requests', () => {
  it('asks to add a clase, and marks it as requested', async () => {
    const res = await post('/student/enrollment-requests/join', { courseId: dancehall, note: 'Quiero probar' });
    expect(res.statusCode).toBe(201);
    const request = res.json() as StudentEnrollmentRequest;
    expect(request).toMatchObject({ action: 'join', status: 'pending', program: { id: rougeId, name: 'En Rouge' }, course: { title: 'Dancehall' } });

    const again = await post('/student/enrollment-requests/join', { courseId: dancehall });
    expect(again.statusCode).toBe(409);
    const options = await get<CourseOption[]>(`/student/course-options?programId=${rougeId}`);
    expect(options[0]!.requested).toBe(true);
  });

  it('refuses a clase that clashes, or one already taken', async () => {
    await enroll(student.me.id, { trackId });
    const clash = await post('/student/enrollment-requests/join', { courseId: hiphop });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error).toContain('Funcional');
    expect((await post('/student/enrollment-requests/join', { courseId: house })).statusCode).toBe(409);
  });

  it('changes a clase from a línea for another one in the same programa', async () => {
    const enrollmentId = await enroll(student.me.id, { trackId });
    const res = await post('/student/enrollment-requests/swap', { replacesCourseId: funcional, courseId: hiphop });
    expect(res.statusCode).toBe(201);
    const [row] = await db.select().from(schema.enrollmentRequest);
    expect(row).toMatchObject({ action: 'swap', courseId: hiphop, replacesCourseId: funcional, replacesEnrollmentId: enrollmentId });

    const otherProgram = await post('/student/enrollment-requests/swap', { replacesCourseId: house, courseId: dancehall });
    expect(otherProgram.statusCode).toBe(409);
  });

  it('lists the requests newest first, with the director\'s answer', async () => {
    const first = (await post('/student/enrollment-requests/join', { courseId: dancehall })).json() as StudentEnrollmentRequest;
    await db
      .update(schema.enrollmentRequest)
      .set({ status: 'denied', reply: 'Ese horario se llenó', reviewedAt: NOW, createdAt: new Date(NOW.getTime() - 86_400_000) })
      .where(eq(schema.enrollmentRequest.id, first.id));
    await post('/student/enrollment-requests/join', { courseId: breaking, note: 'Desde el lunes' });

    const requests = await get<StudentEnrollmentRequest[]>('/student/enrollment-requests');
    expect(requests.map((r) => [r.course?.title, r.status])).toEqual([
      ['Breaking', 'pending'],
      ['Dancehall', 'denied'],
    ]);
    expect(requests[0]).toMatchObject({ note: 'Desde el lunes', program: { name: 'At My House' }, reviewedAt: null });
    expect(requests[1]).toMatchObject({ reply: 'Ese horario se llenó', reviewedAt: NOW.toISOString() });
  });

  it('withdraws a pending request, but not one a director answered', async () => {
    const pending = (await post('/student/enrollment-requests/join', { courseId: dancehall })).json() as StudentEnrollmentRequest;
    const res = await post(`/student/enrollment-requests/${pending.id}/withdraw`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: pending.id, status: 'withdrawn' });
    // Withdrawn, the clase can be asked for again.
    expect((await post('/student/enrollment-requests/join', { courseId: dancehall })).statusCode).toBe(201);

    const answered = (await post('/student/enrollment-requests/join', { courseId: breaking })).json() as StudentEnrollmentRequest;
    await db.update(schema.enrollmentRequest).set({ status: 'approved' }).where(eq(schema.enrollmentRequest.id, answered.id));
    expect((await post(`/student/enrollment-requests/${answered.id}/withdraw`)).statusCode).toBe(409);
  });

  it('does not let a student withdraw someone else\'s request', async () => {
    const mine = (await post('/student/enrollment-requests/join', { courseId: dancehall })).json() as StudentEnrollmentRequest;
    const other = await member('200', 'Camilo');
    const res = await app.inject({
      method: 'POST',
      url: `/student/enrollment-requests/${mine.id}/withdraw`,
      headers: { cookie: other.cookie },
    });
    expect(res.statusCode).toBe(404);
  });

});

describe('cancelling a clase', () => {
  it('drops a single clase from the chosen date, with no approval', async () => {
    const enrollmentId = await enroll(student.me.id, { courseId: dancehall });
    const leaveOn = addDays(TODAY, 7);
    const res = await post(`/student/courses/${dancehall}/leave`, { leaveOn });
    expect(res.json()).toEqual({ courseId: dancehall, leaveOn, withdrawnRequests: 0 } satisfies CourseLeaveResult);
    const [row] = await db.select().from(schema.enrollment).where(eq(schema.enrollment.id, enrollmentId));
    expect(row!.validTo).toBe(addDays(TODAY, 6));
    const [change] = await db.select().from(schema.enrollmentChange).where(eq(schema.enrollmentChange.id, row!.closedByChange!));
    expect(change).toMatchObject({ effectiveOn: leaveOn, reason: 'Cancelación de clase', requestId: null });
  });

  it('keeps the other clases of a línea one by one, and withdraws a pending change', async () => {
    const enrollmentId = await enroll(student.me.id, { trackId });
    await post('/student/enrollment-requests/swap', { replacesCourseId: house, courseId: breaking });
    const res = await post(`/student/courses/${house}/leave`, { leaveOn: addDays(TODAY, 1) });
    expect((res.json() as CourseLeaveResult).withdrawnRequests).toBe(1);

    const rows = await db.select().from(schema.enrollment);
    expect(rows.find((e) => e.id === enrollmentId)!.validTo).toBe(TODAY);
    const kept = rows.filter((e) => e.id !== enrollmentId);
    expect(kept.map((e) => [e.courseId, e.validFrom, e.validTo])).toEqual([[funcional, addDays(TODAY, 1), addDays(TODAY, 60)]]);
    // Today the student still has both clases; from tomorrow, only Funcional.
    const programs = await get<StudentProgram[]>('/student/programs');
    expect(programs[0]!.courses.map((c) => c.title)).toEqual(['Funcional', 'House']);
  });

  it('refuses dates before today, and today once the clase started', async () => {
    await enroll(student.me.id, { trackId });
    const yesterday = await post(`/student/courses/${house}/leave`, { leaveOn: addDays(TODAY, -1) });
    expect(yesterday.statusCode).toBe(409);
    await db.insert(schema.session).values({
      courseId: funcional,
      termId,
      startsAt: bogotaInstant(TODAY, '18:00'),
      endsAt: bogotaInstant(TODAY, '19:00'),
      teacherId: student.me.id,
    });
    const programs = await get<StudentProgram[]>('/student/programs');
    expect(programs[0]!.courses.map((c) => [c.title, c.leaveFrom])).toEqual([
      ['Funcional', addDays(TODAY, 1)],
      ['House', TODAY],
    ]);
    const today = await post(`/student/courses/${funcional}/leave`, { leaveOn: TODAY });
    expect(today.json().error).toContain('mañana');
    expect((await post(`/student/courses/${dancehall}/leave`, { leaveOn: TODAY })).statusCode).toBe(404);
  });
});
