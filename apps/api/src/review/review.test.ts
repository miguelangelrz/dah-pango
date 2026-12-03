import type { DirectorEnrollmentRequest, Me, StudentEnrollmentRequest, StudentProgram } from '@dah-pango/contracts';
import { schema } from '@dah-pango/db';
import { createTestDb } from '@dah-pango/db/testing';
import { addDays, bogotaDate, bogotaInstant, isoWeekday } from '@dah-pango/domain';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';

type TestDb = Awaited<ReturnType<typeof createTestDb>>['db'];

// The API's clock is 18:30 Bogotá today: Funcional (18:00) already started.
const TODAY = bogotaDate(new Date());
const TOMORROW = addDays(TODAY, 1);
const NOW = bogotaInstant(TODAY, '18:30');
const WEEKDAY = isoWeekday(TODAY);
const TERM_ENDS = addDays(TODAY, 60);

let db: TestDb;
let app: ReturnType<typeof buildApp>;
let termId: string;
let trackId: string; // At My House línea with Funcional and House
let funcional: string; // today 18:00–19:00
let house: string; // today 20:00–21:00
let hiphop: string; // today 18:30–19:30: clashes with Funcional
let dancehall: string; // En Rouge, the next day 20:00–21:00
type Member = { cookie: string; me: Me };
let student: Member;
let director: Member;

function cookieOf(res: { cookies: { name: string; value: string }[] }) {
  const c = res.cookies.find((c) => c.name === 'dp_session');
  return c ? `dp_session=${c.value}` : '';
}

async function member(documentNumber: string, fullName: string, roles: ('director' | 'admin')[] = []): Promise<Member> {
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
  for (const role of roles) await db.insert(schema.roleGrant).values({ personId: me.id, role });
  return { cookie, me };
}

async function enrollInTrack(studentId: string) {
  const validFrom = addDays(TODAY, -30);
  const [change] = await db.insert(schema.enrollmentChange).values({ studentId, effectiveOn: validFrom, madeBy: studentId }).returning();
  const [row] = await db
    .insert(schema.enrollment)
    .values({ studentId, termId, trackId, validFrom, validTo: TERM_ENDS, openedByChange: change!.id })
    .returning();
  return row!.id;
}

async function newCourse(title: string, program: string | null, weekday: number, startsAt: string, endsAt: string) {
  const [c] = await db.insert(schema.course).values({ programId: program, slug: title.toLowerCase(), title }).returning();
  await db.insert(schema.courseSlot).values({ courseId: c!.id, weekday, startsAt, endsAt });
  return c!.id;
}

/** A sesión of Funcional that started at 18:00 today. */
async function funcionalStartedToday() {
  await db.insert(schema.session).values({
    courseId: funcional,
    termId,
    teacherId: director.me.id,
    startsAt: bogotaInstant(TODAY, '18:00'),
    endsAt: bogotaInstant(TODAY, '19:00'),
  });
}

const as = (who: Member) => ({
  get: <T>(url: string) => app.inject({ method: 'GET', url, headers: { cookie: who.cookie } }).then((r) => r.json() as T),
  post: (url: string, payload: object = {}) => app.inject({ method: 'POST', url, headers: { cookie: who.cookie }, payload }),
});

async function studentRequest(action: 'join' | 'swap', payload: object): Promise<string> {
  const res = await as(student).post(`/student/enrollment-requests/${action}`, payload);
  expect(res.statusCode).toBe(201);
  return (res.json() as StudentEnrollmentRequest).id;
}

beforeEach(async () => {
  ({ db } = await createTestDb());
  app = buildApp({ db, clock: () => NOW });
  await db.insert(schema.legalDocument).values([
    { kind: 'terms', version: '1', body: 't', publishedAt: new Date('2026-07-01') },
    { kind: 'data_policy', version: '1', body: 'd', publishedAt: new Date('2026-07-01') },
  ]);
  const [term] = await db
    .insert(schema.term)
    .values({ name: 'Semestre', startsOn: addDays(TODAY, -60), endsOn: TERM_ENDS })
    .returning();
  termId = term!.id;
  const programs = await db
    .insert(schema.program)
    .values([
      { slug: 'at-my-house', name: 'At My House' },
      { slug: 'en-rouge', name: 'En Rouge' },
    ])
    .returning();
  const houseId = programs[0]!.id;
  const [track] = await db.insert(schema.track).values({ programId: houseId, slug: 'coreo', name: 'Coreografía' }).returning();
  trackId = track!.id;
  funcional = await newCourse('Funcional', houseId, WEEKDAY, '18:00', '19:00');
  house = await newCourse('House', houseId, WEEKDAY, '20:00', '21:00');
  hiphop = await newCourse('Hip Hop', houseId, WEEKDAY, '18:30', '19:30');
  dancehall = await newCourse('Dancehall', programs[1]!.id, (WEEKDAY % 7) + 1, '20:00', '21:00');
  await db.insert(schema.trackCourse).values([
    { trackId, courseId: funcional },
    { trackId, courseId: house },
  ]);
  student = await member('100', 'Sofía');
  director = await member('900', 'Jose Luis', ['director']);
});

describe('the review list', () => {
  it('is only for directors and super admins', async () => {
    const res = await app.inject({ method: 'GET', url: '/director/enrollment-requests', headers: { cookie: student.cookie } });
    expect(res.statusCode).toBe(403);
    const admin = await member('901', 'Miguel', ['admin']);
    expect(await as(admin).get('/director/enrollment-requests')).toEqual([]);
  });

  it('shows pending requests with the student and the days they can start', async () => {
    await enrollInTrack(student.me.id);
    await funcionalStartedToday();
    await studentRequest('join', { courseId: dancehall, note: 'Quiero probar' });
    await studentRequest('swap', { replacesCourseId: funcional, courseId: hiphop });

    const list = await as(director).get<DirectorEnrollmentRequest[]>('/director/enrollment-requests');
    expect(list.map((r) => [r.action, r.course?.title, r.program?.name, r.review])).toEqual([
      ['join', 'Dancehall', 'En Rouge', { earliestStart: TODAY, latestStart: TERM_ENDS, clashesWith: [] }],
      // Today's Funcional already started, so the change can start tomorrow at the earliest.
      ['swap', 'Hip Hop', 'At My House', { earliestStart: TOMORROW, latestStart: TERM_ENDS, clashesWith: [] }],
    ]);
    expect(list[0]!.student).toMatchObject({ fullName: 'Sofía', documentNumber: '100', phone: '3001234567' });
    expect(list[1]!.replacesCourse?.title).toBe('Funcional');
  });
});

describe('approving', () => {
  it('adds the clase from the start day, records the change and answers the student', async () => {
    const requestId = await studentRequest('join', { courseId: dancehall });
    const res = await as(director).post(`/director/enrollment-requests/${requestId}/approve`, {
      startsOn: TOMORROW,
      reply: 'Te esperamos',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'approved', approvedStart: TOMORROW, reviewedByName: 'Jose Luis' });

    const enrollments = await db.select().from(schema.enrollment).where(eq(schema.enrollment.studentId, student.me.id));
    expect(enrollments).toMatchObject([{ courseId: dancehall, validFrom: TOMORROW, validTo: TERM_ENDS }]);
    const [change] = await db.select().from(schema.enrollmentChange).where(eq(schema.enrollmentChange.requestId, requestId));
    expect(change).toMatchObject({ studentId: student.me.id, effectiveOn: TOMORROW, madeBy: director.me.id });

    const mine = await as(student).get<StudentEnrollmentRequest[]>('/student/enrollment-requests');
    expect(mine[0]).toMatchObject({ status: 'approved', approvedStart: TOMORROW, reply: 'Te esperamos' });
    const programs = await as(student).get<StudentProgram[]>('/student/programs');
    expect(programs.flatMap((p) => p.courses.map((c) => c.title))).toEqual(['Dancehall']);
    expect(await as(director).get('/director/enrollment-requests')).toEqual([]);
  });

  it('changes a clase of a línea, keeping its other clases', async () => {
    const trackEnrollment = await enrollInTrack(student.me.id);
    await funcionalStartedToday();
    const requestId = await studentRequest('swap', { replacesCourseId: funcional, courseId: hiphop });

    const today = await as(director).post(`/director/enrollment-requests/${requestId}/approve`, { startsOn: TODAY });
    expect(today.statusCode).toBe(409);
    expect(today.json().error).toMatch(/ya empezó/);

    const res = await as(director).post(`/director/enrollment-requests/${requestId}/approve`, { startsOn: TOMORROW });
    expect(res.statusCode).toBe(200);
    const rows = await db.select().from(schema.enrollment).where(eq(schema.enrollment.studentId, student.me.id));
    const closed = rows.find((e) => e.id === trackEnrollment)!;
    expect(closed).toMatchObject({ validTo: TODAY });
    const opened = rows.filter((e) => e.id !== trackEnrollment);
    expect(opened.map((e) => [e.courseId, e.validFrom, e.openedByChange])).toEqual([
      [house, TOMORROW, closed.closedByChange],
      [hiphop, TOMORROW, closed.closedByChange],
    ]);
  });

  it('refuses a clase that overlaps the student’s clases', async () => {
    await enrollInTrack(student.me.id);
    const [row] = await db
      .insert(schema.enrollmentRequest)
      .values({ studentId: student.me.id, termId, action: 'join', courseId: hiphop })
      .returning();
    const list = await as(director).get<DirectorEnrollmentRequest[]>('/director/enrollment-requests');
    expect(list[0]!.review?.clashesWith).toEqual(['Funcional']);
    const res = await as(director).post(`/director/enrollment-requests/${row!.id}/approve`, { startsOn: TOMORROW });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('Se cruza en horario con Funcional');
  });

  it('refuses days outside the semestre and requests the student withdrew', async () => {
    const requestId = await studentRequest('join', { courseId: dancehall });
    const late = await as(director).post(`/director/enrollment-requests/${requestId}/approve`, { startsOn: addDays(TERM_ENDS, 1) });
    expect(late.statusCode).toBe(409);
    await as(student).post(`/student/enrollment-requests/${requestId}/withdraw`);
    const res = await as(director).post(`/director/enrollment-requests/${requestId}/approve`, { startsOn: TOMORROW });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('El estudiante retiró esta solicitud');
  });
});

describe('denying', () => {
  it('leaves the student’s clases alone and answers once', async () => {
    const requestId = await studentRequest('join', { courseId: dancehall });
    const res = await as(director).post(`/director/enrollment-requests/${requestId}/deny`, { reply: 'Ese grupo es avanzado' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'denied', reply: 'Ese grupo es avanzado', review: null });
    expect(await db.select().from(schema.enrollment).where(eq(schema.enrollment.studentId, student.me.id))).toEqual([]);

    const again = await as(director).post(`/director/enrollment-requests/${requestId}/approve`, { startsOn: TOMORROW });
    expect(again.statusCode).toBe(409);
    const reviewed = await as(director).get<DirectorEnrollmentRequest[]>('/director/enrollment-requests?list=reviewed');
    expect(reviewed.map((r) => r.status)).toEqual(['denied']);
  });
});
