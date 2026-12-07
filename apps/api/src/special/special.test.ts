import type {
  AttendanceSessionDetail,
  DirectorSpecialClass,
  DirectorSpecialClassDetail,
  Me,
  SpecialClassInput,
  StudentClassDays,
  StudentSpecialClass,
} from '@dah-pango/contracts';
import { schema } from '@dah-pango/db';
import { createTestDb } from '@dah-pango/db/testing';
import { addDays, bogotaDate, bogotaInstant, isoWeekday } from '@dah-pango/domain';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';

type TestDb = Awaited<ReturnType<typeof createTestDb>>['db'];

// Today at noon in Bogotá. Sofía takes Funcional (At My House) in 3 days, 18:00–19:00.
const TODAY = bogotaDate(new Date());
const IN_3_DAYS = addDays(TODAY, 3);
const NOW = bogotaInstant(TODAY, '12:00');

let db: TestDb;
let app: ReturnType<typeof buildApp>;
let now: Date;
let houseProgram: string;
type Member = { cookie: string; me: Me };
let student: Member;
let director: Member;
let teacher: Member;

function cookieOf(res: { cookies: { name: string; value: string }[] }) {
  const c = res.cookies.find((c) => c.name === 'dp_session');
  return c ? `dp_session=${c.value}` : '';
}

async function member(documentNumber: string, fullName: string, roles: ('director' | 'teacher')[] = []): Promise<Member> {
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

const as = (who: Member) => ({
  get: <T>(url: string) => app.inject({ method: 'GET', url, headers: { cookie: who.cookie } }).then((r) => r.json() as T),
  post: (url: string, payload: object = {}) => app.inject({ method: 'POST', url, headers: { cookie: who.cookie }, payload }),
  put: (url: string, payload: object = {}) => app.inject({ method: 'PUT', url, headers: { cookie: who.cookie }, payload }),
});

const workshop = (overrides: Partial<SpecialClassInput> = {}): SpecialClassInput => ({
  title: 'Taller de Waacking',
  style: 'Waacking',
  description: 'Una tarde con una invitada de Medellín.',
  programId: null,
  date: IN_3_DAYS,
  startsAt: '15:00',
  endsAt: '17:00',
  teacher: { guest: { fullName: 'Valentina Ríos' } },
  modality: 'on_site',
  room: 'Salón 1',
  ...overrides,
});

async function create(input: SpecialClassInput = workshop()): Promise<DirectorSpecialClassDetail> {
  const res = await as(director).post('/director/special-classes', input);
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as DirectorSpecialClassDetail;
}

beforeEach(async () => {
  ({ db } = await createTestDb());
  now = NOW;
  app = buildApp({ db, clock: () => now });
  await db.insert(schema.legalDocument).values([
    { kind: 'terms', version: '1', body: 't', publishedAt: new Date('2026-07-01') },
    { kind: 'data_policy', version: '1', body: 'd', publishedAt: new Date('2026-07-01') },
  ]);
  const [term] = await db
    .insert(schema.term)
    .values({ name: 'Semestre', startsOn: addDays(TODAY, -60), endsOn: addDays(TODAY, 60) })
    .returning();
  const [program] = await db.insert(schema.program).values({ slug: 'at-my-house', name: 'At My House' }).returning();
  houseProgram = program!.id;
  student = await member('100', 'Sofía');
  director = await member('900', 'Jose Luis', ['director', 'teacher']);
  teacher = await member('500', 'Laura', ['teacher']);

  // Sofía's weekly clase, Funcional, with one sesión in 3 days.
  const [funcional] = await db
    .insert(schema.course)
    .values({ programId: houseProgram, slug: 'funcional', title: 'Funcional' })
    .returning();
  await db.insert(schema.courseSlot).values({ courseId: funcional!.id, weekday: isoWeekday(IN_3_DAYS), startsAt: '18:00', endsAt: '19:00' });
  await db.insert(schema.session).values({
    courseId: funcional!.id,
    termId: term!.id,
    teacherId: teacher.me.id,
    startsAt: bogotaInstant(IN_3_DAYS, '18:00'),
    endsAt: bogotaInstant(IN_3_DAYS, '19:00'),
  });
  const [change] = await db
    .insert(schema.enrollmentChange)
    .values({ studentId: student.me.id, effectiveOn: addDays(TODAY, -30), madeBy: student.me.id })
    .returning();
  await db.insert(schema.enrollment).values({
    studentId: student.me.id,
    termId: term!.id,
    courseId: funcional!.id,
    validFrom: addDays(TODAY, -30),
    validTo: addDays(TODAY, 60),
    openedByChange: change!.id,
  });
});

describe('directors create special clases', () => {
  it('creates the clase and its sesión, with a guest teacher known by name', async () => {
    const created = await create();
    expect(created).toMatchObject({
      title: 'Taller de Waacking',
      program: null,
      startsAt: bogotaInstant(IN_3_DAYS, '15:00').toISOString(),
      endsAt: bogotaInstant(IN_3_DAYS, '17:00').toISOString(),
      teacher: { fullName: 'Valentina Ríos', hasAccount: false },
      signupCount: 0,
      editProblem: null,
      signups: [],
    });
    const [course] = await db.select().from(schema.course).where(eq(schema.course.id, created.id));
    expect(course).toMatchObject({ kind: 'special', startsOn: IN_3_DAYS, endsOn: IN_3_DAYS });
    const list = await as(director).get<DirectorSpecialClass[]>('/director/special-classes');
    expect(list.map((c) => c.title)).toEqual(['Taller de Waacking']);
  });

  it('keeps special clases out of the weekly schedules list', async () => {
    await create();
    const courses = await as(director).get<{ title: string }[]>('/admin/courses');
    expect(courses.map((c) => c.title)).toEqual(['Funcional']);
  });

  it('refuses dates outside a semestre, in the past, or an online clase without a link', async () => {
    const outside = await as(director).post('/director/special-classes', workshop({ date: addDays(TODAY, 90) }));
    expect(outside.statusCode).toBe(400);
    expect(outside.json().error).toMatch(/semestre/);
    const past = await as(director).post('/director/special-classes', workshop({ date: TODAY, startsAt: '10:00' }));
    expect(past.json().error).toMatch(/futuro/);
    const online = await as(director).post('/director/special-classes', workshop({ modality: 'online' }));
    expect(online.json().error).toMatch(/enlace/);
  });

  it('only lets directors and super admins manage them', async () => {
    expect((await as(teacher).post('/director/special-classes', workshop())).statusCode).toBe(403);
    expect((await as(student).post('/director/special-classes', workshop())).statusCode).toBe(403);
  });

  it('edits until the clase starts and logs a new teacher as a handoff', async () => {
    const created = await create();
    const res = await as(director).put(
      `/director/special-classes/${created.id}`,
      workshop({ title: 'Waacking intensivo', programId: houseProgram, teacher: { teacherId: teacher.me.id } }),
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ title: 'Waacking intensivo', program: { name: 'At My House' }, teacher: { fullName: 'Laura' } });
    const handoffs = await db.select().from(schema.sessionHandoff).where(eq(schema.sessionHandoff.sessionId, created.sessionId));
    expect(handoffs).toHaveLength(1);

    now = bogotaInstant(IN_3_DAYS, '15:00');
    const late = await as(director).put(`/director/special-classes/${created.id}`, workshop());
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toMatch(/ya empezó/);
  });
});

describe('students sign up', () => {
  it('lists upcoming special clases and signs up, which puts them on the list and in Mis clases', async () => {
    const created = await create();
    const [option] = await as(student).get<StudentSpecialClass[]>('/student/special-classes');
    expect(option).toMatchObject({ title: 'Taller de Waacking', signedUp: false, signupProblem: null, clashesWith: [] });

    const res = await as(student).post(`/student/special-classes/${created.id}/signup`);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ signedUp: true, signupCount: 1, cancelProblem: null });

    const again = await as(student).post(`/student/special-classes/${created.id}/signup`);
    expect(again.statusCode).toBe(409);

    const detail = await as(director).get<DirectorSpecialClassDetail>(`/director/special-classes/${created.id}`);
    expect(detail.signups.map((s) => [s.fullName, s.phone, s.state])).toEqual([['Sofía', '3001234567', null]]);

    const days = await as(student).get<StudentClassDays>('/student/sessions');
    expect(days.days[0]!.sessions.map((s) => [s.course.title, s.course.kind, s.origin])).toEqual([
      ['Taller de Waacking', 'special', 'signup'],
      ['Funcional', 'weekly', 'enrolled'],
    ]);
  });

  it('refuses a clash with their own clases, unless they said they won’t go', async () => {
    const created = await create(workshop({ startsAt: '18:30', endsAt: '20:00' }));
    const [option] = await as(student).get<StudentSpecialClass[]>('/student/special-classes');
    expect(option!.clashesWith).toEqual(['Funcional']);
    const res = await as(student).post(`/student/special-classes/${created.id}/signup`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('Se cruza en horario con Funcional');

    const days = await as(student).get<StudentClassDays>('/student/sessions');
    const funcional = days.days[0]!.sessions[0]!;
    expect((await as(student).post(`/student/sessions/${funcional.id}/notice`)).statusCode).toBe(200);
    expect((await as(student).post(`/student/special-classes/${created.id}/signup`)).statusCode).toBe(201);
  });

  it('takes the name off until the clase starts, keeping the sign-up in history', async () => {
    const created = await create();
    await as(student).post(`/student/special-classes/${created.id}/signup`);
    const res = await as(student).post(`/student/special-classes/${created.id}/cancel-signup`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ signedUp: false, signupCount: 0 });
    const rows = await db.select().from(schema.specialSignup);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.cancelledAt).not.toBeNull();

    // They can sign up again, and once it starts they can't take it back.
    await as(student).post(`/student/special-classes/${created.id}/signup`);
    now = bogotaInstant(IN_3_DAYS, '15:00');
    const late = await as(student).post(`/student/special-classes/${created.id}/cancel-signup`);
    expect(late.statusCode).toBe(409);
    expect(late.json().error).toMatch(/Falta/);
  });
});

describe('attendance of a special clase', () => {
  it('a director takes a guest’s attendance: sign-ups get Asistió or Falta, no reposiciones', async () => {
    const created = await create();
    await as(student).post(`/student/special-classes/${created.id}/signup`);
    now = bogotaInstant(IN_3_DAYS, '15:10');
    const url = `/attendance/sessions/${created.sessionId}`;

    const before = await as(director).get<AttendanceSessionDetail>(url);
    expect(before.course.kind).toBe('special');
    expect(before.roster.map((r) => [r.fullName, r.origin, r.balance])).toEqual([['Sofía', 'signup', null]]);

    const excused = await as(director).put(`${url}/marks`, { marks: [{ personId: student.me.id, state: 'excused' }] });
    expect(excused.statusCode).toBe(409);
    const present = await as(director).put(`${url}/marks`, { marks: [{ personId: student.me.id, state: 'present' }] });
    expect(present.statusCode, present.body).toBe(200);

    const makeup = await as(director).post(`${url}/makeups`, { personId: teacher.me.id });
    expect(makeup.statusCode).toBe(409);
    expect(makeup.json().error).toMatch(/visitante/);
    const walkIn = await as(director).post(`${url}/walk-ins`, { fullName: 'Andrea Gómez', phone: '3109876543' });
    expect(walkIn.statusCode, walkIn.body).toBe(201);

    const removeSignup = await app.inject({
      method: 'DELETE',
      url: `${url}/people/${student.me.id}`,
      headers: { cookie: director.cookie },
    });
    expect(removeSignup.statusCode).toBe(409);
    expect(await db.select().from(schema.makeupLedger)).toEqual([]);

    const [listed] = await as(director).get<DirectorSpecialClass[]>('/director/special-classes');
    expect(listed).toMatchObject({ signupCount: 1, walkInCount: 1, editProblem: expect.stringMatching(/ya empezó/) });
  });

  it('turns unmarked sign-ups into Falta at the lock', async () => {
    const created = await create();
    await as(student).post(`/student/special-classes/${created.id}/signup`);
    now = bogotaInstant(addDays(IN_3_DAYS, 1), '18:00');
    const detail = await as(director).get<AttendanceSessionDetail>(`/attendance/sessions/${created.sessionId}`);
    expect(detail.roster.map((r) => r.state)).toEqual(['absent']);
    const past = await as(director).get<DirectorSpecialClass[]>('/director/special-classes?list=past');
    expect(past.map((c) => c.title)).toEqual(['Taller de Waacking']);
  });
});
