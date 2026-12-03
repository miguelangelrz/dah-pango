import type {
  AttendanceSessionDetail,
  DirectorMakeupRequest,
  MakeupMovement,
  Me,
  MakeupOption,
  StudentClassDays,
  StudentMakeupRequest,
} from '@dah-pango/contracts';
import { schema } from '@dah-pango/db';
import { createTestDb } from '@dah-pango/db/testing';
import { addDays, bogotaDate, bogotaInstant, isoWeekday } from '@dah-pango/domain';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';

type TestDb = Awaited<ReturnType<typeof createTestDb>>['db'];

// Today at noon in Bogotá. Sofía is in Funcional (At My House), tomorrow 18:00–19:00.
const TODAY = bogotaDate(new Date());
const TOMORROW = addDays(TODAY, 1);
const NOW = bogotaInstant(TODAY, '12:00');

let db: TestDb;
let app: ReturnType<typeof buildApp>;
let now: Date;
let termId: string;
let houseProgram: string;
type Member = { cookie: string; me: Me };
let student: Member;
let director: Member;
let teacher: Member;
/** Sesiones tomorrow, by clase title (All Styles is the day after). */
const sessions: Record<string, string> = {};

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

/** A weekly clase with one sesión on `date`. */
async function courseWithSession(title: string, programId: string | null, date: string, startsAt: string, endsAt: string) {
  const [c] = await db.insert(schema.course).values({ programId, slug: title.toLowerCase().replace(/ /g, '-'), title }).returning();
  await db.insert(schema.courseSlot).values({ courseId: c!.id, weekday: isoWeekday(date), startsAt, endsAt });
  const [s] = await db
    .insert(schema.session)
    .values({
      courseId: c!.id,
      termId,
      teacherId: teacher.me.id,
      startsAt: bogotaInstant(date, startsAt),
      endsAt: bogotaInstant(date, endsAt),
    })
    .returning();
  sessions[title] = s!.id;
  return c!.id;
}

const as = (who: Member) => ({
  get: <T>(url: string) => app.inject({ method: 'GET', url, headers: { cookie: who.cookie } }).then((r) => r.json() as T),
  post: (url: string, payload: object = {}) => app.inject({ method: 'POST', url, headers: { cookie: who.cookie }, payload }),
  put: (url: string, payload: object = {}) => app.inject({ method: 'PUT', url, headers: { cookie: who.cookie }, payload }),
});

async function ask(title: string, note?: string): Promise<StudentMakeupRequest> {
  const res = await as(student).post('/student/makeup-requests', { sessionId: sessions[title], note });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as StudentMakeupRequest;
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
  termId = term!.id;
  const programs = await db
    .insert(schema.program)
    .values([
      { slug: 'at-my-house', name: 'At My House' },
      { slug: 'en-rouge', name: 'En Rouge' },
    ])
    .returning();
  houseProgram = programs[0]!.id;
  student = await member('100', 'Sofía');
  director = await member('900', 'Jose Luis', ['director']);
  teacher = await member('500', 'Laura', ['teacher']);

  const funcional = await courseWithSession('Funcional', houseProgram, TOMORROW, '18:00', '19:00');
  await courseWithSession('Hip Hop', houseProgram, TOMORROW, '18:30', '19:30');
  await courseWithSession('House', houseProgram, TOMORROW, '20:00', '21:00');
  await courseWithSession('Dancehall', programs[1]!.id, TOMORROW, '20:00', '21:00');
  await courseWithSession('All Styles', null, addDays(TODAY, 2), '18:00', '19:00');

  const validFrom = addDays(TODAY, -30);
  const [change] = await db
    .insert(schema.enrollmentChange)
    .values({ studentId: student.me.id, effectiveOn: validFrom, madeBy: student.me.id })
    .returning();
  await db.insert(schema.enrollment).values({
    studentId: student.me.id,
    termId,
    courseId: funcional,
    validFrom,
    validTo: addDays(TODAY, 60),
    openedByChange: change!.id,
  });
});

describe('makeup options', () => {
  it('lists sesiones of the student’s programas and general clases, with clashes', async () => {
    const options = await as(student).get<MakeupOption[]>('/student/makeup-options');
    expect(options.map((o) => [o.course.title, o.clashesWith, o.requested])).toEqual([
      ['Hip Hop', ['Funcional'], false],
      ['House', [], false],
      ['All Styles', [], false],
    ]);
  });

  it('frees the time of a clase the student said they won’t go to', async () => {
    expect((await as(student).post(`/student/sessions/${sessions.Funcional}/notice`)).statusCode).toBe(200);
    const options = await as(student).get<MakeupOption[]>('/student/makeup-options');
    expect(options.find((o) => o.course.title === 'Hip Hop')?.clashesWith).toEqual([]);
  });
});

describe('asking for a makeup', () => {
  it('saves a pending request for the programa of the clase', async () => {
    const saved = await ask('House', 'Falté el lunes');
    expect(saved).toMatchObject({ status: 'pending', note: 'Falté el lunes', program: { name: 'At My House' } });
    expect(saved.session.course.title).toBe('House');

    const options = await as(student).get<MakeupOption[]>('/student/makeup-options');
    expect(options.find((o) => o.course.title === 'House')?.requested).toBe(true);
    expect((await as(student).post('/student/makeup-requests', { sessionId: sessions.House })).json()).toEqual({
      error: 'Ya pediste esta sesión',
    });
  });

  it('charges a general clase to the student’s programa', async () => {
    expect((await ask('All Styles')).program.name).toBe('At My House');
  });

  it('rejects clashes, other programas and the student’s own clase', async () => {
    const tryAsk = (title: string) =>
      as(student).post('/student/makeup-requests', { sessionId: sessions[title] }).then((r) => [r.statusCode, r.json().error]);
    expect(await tryAsk('Hip Hop')).toEqual([409, 'Se cruza en horario con Funcional']);
    expect(await tryAsk('Dancehall')).toEqual([409, 'Solo puedes reponer en clases de tus programas o en clases generales']);
    expect(await tryAsk('Funcional')).toEqual([409, 'Ya estás en la lista de esta sesión']);
  });

  it('can be withdrawn while pending', async () => {
    const { id } = await ask('House');
    const res = await as(student).post(`/student/makeup-requests/${id}/withdraw`);
    expect((res.json() as StudentMakeupRequest).status).toBe('withdrawn');
    // A withdrawn request frees the sesión to ask again.
    await ask('House');
    expect(await as(director).get<DirectorMakeupRequest[]>('/director/makeup-requests')).toHaveLength(1);
  });
});

describe('reviewing makeup requests', () => {
  it('is only for directors', async () => {
    const res = await app.inject({ method: 'GET', url: '/director/makeup-requests', headers: { cookie: student.cookie } });
    expect(res.statusCode).toBe(403);
  });

  it('approving puts the student on the list; the credit is used when the teacher marks it', async () => {
    const { id } = await ask('House');
    const [pending] = await as(director).get<DirectorMakeupRequest[]>('/director/makeup-requests');
    expect(pending).toMatchObject({ id, balance: 0, approvalProblem: null, student: { fullName: 'Sofía' } });

    const res = await as(director).post(`/director/makeup-requests/${id}/approve`, { reply: 'Dale' });
    expect(res.json()).toMatchObject({ status: 'approved', reply: 'Dale', reviewedByName: 'Jose Luis' });
    expect((await as(student).post(`/student/makeup-requests/${id}/withdraw`)).statusCode).toBe(409);

    // Mis clases shows it as a reposición.
    const days = await as(student).get<StudentClassDays>('/student/sessions');
    const tomorrow = days.days.find((d) => d.date === TOMORROW)!;
    expect(tomorrow.sessions.map((s) => [s.course.title, s.origin])).toEqual([
      ['Funcional', 'enrolled'],
      ['House', 'makeup'],
    ]);

    // The teacher sees her unmarked and marks Reposición once the clase starts.
    now = bogotaInstant(TOMORROW, '20:05');
    const url = `/attendance/sessions/${sessions.House}`;
    const detail = await as(teacher).get<AttendanceSessionDetail>(url);
    expect(detail.roster.map((r) => [r.fullName, r.origin, r.state])).toEqual([['Sofía', 'makeup', null]]);
    expect((await app.inject({ method: 'DELETE', url: `${url}/people/${student.me.id}`, headers: { cookie: teacher.cookie } })).statusCode).toBe(409);
    const marked = await as(teacher).put(`${url}/marks`, { marks: [{ personId: student.me.id, state: 'makeup' }] });
    expect(marked.statusCode).toBe(200);

    const ledger = await db.select().from(schema.makeupLedger).where(eq(schema.makeupLedger.personId, student.me.id));
    expect(ledger.map((l) => [l.programId, l.delta, l.reason])).toEqual([[houseProgram, -1, 'makeup']]);
    const [row] = await db.select().from(schema.attendance).where(eq(schema.attendance.sessionId, sessions.House!));
    expect(row?.makeupRequestId).toBe(id);
  });

  it('denying keeps the student off the list and shows the reply', async () => {
    const { id } = await ask('House');
    await as(director).post(`/director/makeup-requests/${id}/deny`, { reply: 'Ese grupo está lleno' });
    const [mine] = await as(student).get<StudentMakeupRequest[]>('/student/makeup-requests');
    expect(mine).toMatchObject({ status: 'denied', reply: 'Ese grupo está lleno' });
    expect(await as(director).get<DirectorMakeupRequest[]>('/director/makeup-requests?list=reviewed')).toHaveLength(1);
    now = bogotaInstant(TOMORROW, '20:05');
    const detail = await as(teacher).get<AttendanceSessionDetail>(`/attendance/sessions/${sessions.House}`);
    expect(detail.roster).toEqual([]);
  });

  it('can’t approve once the sesión ended', async () => {
    const { id } = await ask('House');
    now = bogotaInstant(TOMORROW, '21:00');
    const [pending] = await as(director).get<DirectorMakeupRequest[]>('/director/makeup-requests');
    expect(pending?.approvalProblem).toBe('Esta sesión ya terminó');
    expect((await as(director).post(`/director/makeup-requests/${id}/approve`)).statusCode).toBe(409);
    expect((await as(director).post(`/director/makeup-requests/${id}/deny`)).statusCode).toBe(200);
  });
});

describe('makeup movements', () => {
  it('lists credits earned and used, newest first, with the balance after each', async () => {
    // "No voy" for Funcional earns a credit; then a reposición in House uses it.
    await as(student).post(`/student/sessions/${sessions.Funcional}/notice`);
    const { id } = await ask('House');
    await as(director).post(`/director/makeup-requests/${id}/approve`);
    now = bogotaInstant(TOMORROW, '20:05');
    await as(teacher).put(`/attendance/sessions/${sessions.House}/marks`, { marks: [{ personId: student.me.id, state: 'makeup' }] });

    const movements = await as(student).get<MakeupMovement[]>('/student/makeup-movements');
    expect(movements.map((m) => [m.reason, m.delta, m.balanceAfter, m.session.courseTitle, m.program.name])).toEqual([
      ['makeup', -1, 0, 'House', 'At My House'],
      ['notice', 1, 1, 'Funcional', 'At My House'],
    ]);
  });
});
