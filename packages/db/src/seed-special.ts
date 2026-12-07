import {
  addDays,
  bogotaDate,
  bogotaInstant,
  isLocked,
  isoWeekday,
  parseIsoDate,
  sessionsOverlap,
  specialSlug,
  type IsoDate,
} from '@dah-pango/domain';
import { sql } from 'drizzle-orm';
import type { Db } from './index';
import * as schema from './schema';

// Demo special clases: a few coming up (on weekends, and one weekday evening that clashes
// with some students' clases), one online, two with guest teachers known only by name,
// and a past one with its list marked and people who came to the door.

interface Random {
  chance: (p: number) => boolean;
  pick: <T>(items: readonly T[]) => T;
  int: (min: number, max: number) => number;
}

type SessionRow = typeof schema.session.$inferSelect;

export interface SpecialSeedContext {
  rnd: Random;
  term: { id: string; startsOn: IsoDate; endsOn: IsoDate };
  now: Date;
  /** The first one is the demo student CC 1000000100, who is left free to sign up. */
  students: { id: string; fullName: string }[];
  programs: { id: string; slug: string }[];
  directorId: string;
  teacherId: string;
  /** Every student's sesiones, to keep sign-ups free of clashes. */
  sessionsOf: (studentId: string) => SessionRow[];
}

interface DemoSpecial {
  title: string;
  style: string;
  description: string;
  programSlug: string | null;
  /** Days from today (negative: in the past), moved to the given weekday. */
  daysAhead: number;
  weekday: number;
  startsAt: string;
  endsAt: string;
  teacher: { guest: string } | 'director' | 'teacher';
  modality: 'on_site' | 'online';
  room?: string;
  onlineUrl?: string;
  signups: number;
}

const SPECIALS: DemoSpecial[] = [
  {
    title: 'Dancehall Femme Workshop',
    style: 'Dancehall',
    description: 'Dos horas de pasos femeninos de dancehall y una coreo corta al final. Trae rodilleras.',
    programSlug: 'en-rouge',
    daysAhead: 2,
    weekday: 6,
    startsAt: '16:00',
    endsAt: '18:00',
    teacher: 'director',
    modality: 'on_site',
    room: 'Salón principal',
    signups: 7,
  },
  {
    title: 'Krump Session con Kaos',
    style: 'Krump',
    description: 'Andrés «Kaos» Pineda viene desde Medellín: fundamentos de krump, carácter y una ronda de sesión al final.',
    programSlug: null,
    daysAhead: 3,
    weekday: 7,
    startsAt: '10:00',
    endsAt: '13:00',
    teacher: { guest: 'Andrés «Kaos» Pineda' },
    modality: 'on_site',
    room: 'Salón principal',
    signups: 5,
  },
  {
    title: 'House Footwork con invitada',
    style: 'House',
    description: 'Mariana Ospina trabaja footwork y lofting. Es entre semana: si se te cruza con tu clase, no te deja inscribirte.',
    programSlug: 'at-my-house',
    daysAhead: 1,
    weekday: 3,
    startsAt: '18:30',
    endsAt: '20:00',
    teacher: { guest: 'Mariana Ospina' },
    modality: 'on_site',
    room: 'Salón 2',
    signups: 4,
  },
  {
    title: 'Historia del hip hop',
    style: 'Charla',
    description: 'Una charla en línea sobre los orígenes del hip hop y la cultura en Bogotá. El enlace aparece al inscribirte.',
    programSlug: null,
    daysAhead: 4,
    weekday: 4,
    startsAt: '21:00',
    endsAt: '22:00',
    teacher: 'teacher',
    modality: 'online',
    onlineUrl: 'https://meet.google.com/dah-pango-demo',
    signups: 3,
  },
  {
    title: 'Taller de Breaking',
    style: 'Breaking',
    description: 'Toprock, footwork y freezes básicos con un b-boy invitado.',
    programSlug: null,
    daysAhead: -16,
    weekday: 6,
    startsAt: '16:00',
    endsAt: '18:00',
    teacher: { guest: 'Julián «Flex» Herrera' },
    modality: 'on_site',
    room: 'Salón principal',
    signups: 9,
  },
];

/** The first date on `weekday` at least `daysAhead` days from today. */
function dateOn(today: IsoDate, daysAhead: number, weekday: number): IsoDate {
  const from = addDays(today, daysAhead);
  return addDays(from, (weekday - isoWeekday(from) + 7) % 7);
}

export async function seedSpecialClasses(tx: Db, ctx: SpecialSeedContext) {
  const { rnd, term, now } = ctx;
  const today = bogotaDate(now);
  const [blocks] = await Promise.all([tx.select().from(schema.block)]);
  let created = 0;
  let signupCount = 0;

  for (const demo of SPECIALS) {
    const date = dateOn(today, demo.daysAhead, demo.weekday);
    // Only inside the semestre, as every sesión.
    if (parseIsoDate(date) < parseIsoDate(term.startsOn) || parseIsoDate(date) > parseIsoDate(term.endsOn)) continue;
    const startsAt = bogotaInstant(date, demo.startsAt);
    const endsAt = bogotaInstant(date, demo.endsAt);

    let teacherId: string;
    if (demo.teacher === 'director') teacherId = ctx.directorId;
    else if (demo.teacher === 'teacher') teacherId = ctx.teacherId;
    else {
      // A guest teacher known only by name: a director takes their attendance.
      const [guest] = await tx.insert(schema.person).values({ fullName: demo.teacher.guest, phone: '0000000' }).returning();
      await tx.insert(schema.roleGrant).values({ personId: guest!.id, role: 'teacher' });
      teacherId = guest!.id;
    }

    const programId = demo.programSlug ? (ctx.programs.find((p) => p.slug === demo.programSlug)?.id ?? null) : null;
    const [course] = await tx
      .insert(schema.course)
      .values({
        programId,
        slug: specialSlug(demo.title, date, String(created + 1)),
        kind: 'special',
        title: demo.title,
        style: demo.style,
        description: demo.description,
        modality: demo.modality,
        room: demo.room ?? null,
        onlineUrl: demo.onlineUrl ?? null,
        defaultTeacherId: teacherId,
        startsOn: date,
        endsOn: date,
      })
      .returning();
    const block = blocks.find((b) => b.termId === term.id && b.startsOn <= date && date <= b.endsOn);
    const [session] = await tx
      .insert(schema.session)
      .values({ courseId: course!.id, termId: term.id, blockId: block?.id ?? null, startsAt, endsAt, teacherId, modality: demo.modality })
      .returning();
    created++;

    // Students who are free at that time sign up a few days before. The demo student stays
    // off upcoming lists so they can try signing up.
    const past = isLocked(endsAt, now);
    const free = ctx.students
      .slice(past ? 0 : 1)
      .filter((s) => !ctx.sessionsOf(s.id).some((x) => sessionsOverlap(x, { startsAt, endsAt })));
    const chosen: string[] = [];
    while (chosen.length < Math.min(demo.signups, free.length)) {
      const id = rnd.pick(free).id;
      if (!chosen.includes(id)) chosen.push(id);
    }
    const signedUpAt = (i: number) => new Date(Math.min(now.getTime(), startsAt.getTime()) - (i + 1) * rnd.int(3, 20) * 3600_000);
    await tx.insert(schema.specialSignup).values(
      chosen.map((personId, i) => ({ sessionId: session!.id, personId, signedUpBy: personId, signedUpAt: signedUpAt(i) })),
    );
    signupCount += chosen.length;

    if (!past) continue;
    // Someone changed their mind before it started; the history keeps it.
    const changedMind = free.find((s) => !chosen.includes(s.id));
    if (changedMind) {
      await tx.insert(schema.specialSignup).values({
        sessionId: session!.id,
        personId: changedMind.id,
        signedUpBy: changedMind.id,
        signedUpAt: signedUpAt(chosen.length + 2),
        cancelledBy: changedMind.id,
        cancelledAt: signedUpAt(0),
      });
    }
    // The director marked the list, and two people came to the door.
    await tx.execute(sql`select set_config('app.lock_job', 'on', true)`);
    const walkIns = [];
    for (const fullName of ['Camilo Restrepo', 'Daniela Suárez']) {
      const [p] = await tx
        .insert(schema.person)
        .values({ fullName, phone: `3${rnd.int(10, 23)}${rnd.int(1000000, 9999999)}` })
        .returning();
      walkIns.push(p!.id);
    }
    const marks = [
      ...chosen.map((personId) => ({ personId, origin: 'signup', state: rnd.chance(0.8) ? 'present' : 'absent' })),
      ...walkIns.map((personId) => ({ personId, origin: 'walk_in', state: 'present' })),
    ];
    await tx.insert(schema.attendance).values(
      marks.map((m) => ({ sessionId: session!.id, ...m, markedBy: ctx.directorId, markedAt: endsAt })),
    );
    await tx.insert(schema.attendanceEvent).values(
      marks.map((m) => ({ sessionId: session!.id, personId: m.personId, oldState: null, newState: m.state, source: 'director', madeBy: ctx.directorId, madeAt: endsAt })),
    );
    await tx.update(schema.session).set({ lockedAt: new Date(endsAt.getTime() + 24 * 3600_000) }).where(sql`${schema.session.id} = ${session!.id}`);
  }
  return { specialClasses: created, signups: signupCount };
}
