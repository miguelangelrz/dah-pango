import { SPECIAL_CLASS_LISTS, specialClassInput, type SpecialClassList } from '@dah-pango/contracts';
import type { Db } from '@dah-pango/db';
import { schema } from '@dah-pango/db';
import { can, cancelSignupProblem, signupProblem } from '@dah-pango/domain';
import { eq, gt, lte } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Problem } from '../admin/calendar';
import { rostersOf } from '../attendance/service';
import { parse, requireMember } from '../auth/routes';
import { requireStudent } from '../student/routes';
import {
  createSpecialClass,
  directorSpecialClassDetail,
  directorSpecialClasses,
  liveSignup,
  loadSpecialClass,
  loadSpecialClasses,
  studentSpecialClasses,
  timing,
  updateSpecialClass,
} from './service';

// Special clases: directors and super admins create and edit them; students see the
// upcoming ones, sign up ahead and can take their name off until the clase starts.

const isUuid = (id: string) => z.uuid().safeParse(id).success;
/** How many past special clases the director's list shows. */
const PAST_SHOWN = 50;

async function requireClassManager(db: Db, req: FastifyRequest, reply: FastifyReply) {
  const me = await requireMember(db, req, reply);
  if (!me) return null;
  if (!can(me.roles, 'manage_classes')) {
    reply.code(403).send({ error: 'Solo la dirección crea y edita clases' });
    return null;
  }
  return me;
}

function sendProblem(reply: FastifyReply, err: unknown) {
  if (err instanceof Problem) return reply.code(err.status).send({ error: err.message });
  throw err;
}

export function registerSpecialClassRoutes(app: FastifyInstance, db: Db, clock: () => Date = () => new Date()) {
  // Upcoming special clases (until they end, soonest first), or past ones (newest first).
  app.get<{ Querystring: { list?: string } }>('/director/special-classes', async (req, reply) => {
    const me = await requireClassManager(db, req, reply);
    if (!me) return;
    const list = (req.query.list ?? 'upcoming') as SpecialClassList;
    if (!SPECIAL_CLASS_LISTS.includes(list)) return reply.code(400).send({ error: 'Lista inválida' });
    const now = clock();
    const loaded =
      list === 'upcoming'
        ? await loadSpecialClasses(db, gt(schema.session.endsAt, now))
        : (await loadSpecialClasses(db, lte(schema.session.endsAt, now))).reverse().slice(0, PAST_SHOWN);
    return directorSpecialClasses(db, loaded, now);
  });

  app.get<{ Params: { id: string } }>('/director/special-classes/:id', async (req, reply) => {
    const me = await requireClassManager(db, req, reply);
    if (!me) return;
    const loaded = isUuid(req.params.id) ? await loadSpecialClass(db, req.params.id) : null;
    if (!loaded) return reply.code(404).send({ error: 'No encontramos esa clase especial' });
    return directorSpecialClassDetail(db, loaded, clock());
  });

  app.post('/director/special-classes', async (req, reply) => {
    const me = await requireClassManager(db, req, reply);
    if (!me) return;
    const body = parse(specialClassInput, req.body, reply);
    if (!body) return;
    const now = clock();
    try {
      const courseId = await db.transaction((tx) => createSpecialClass(tx, body, now));
      const loaded = (await loadSpecialClass(db, courseId))!;
      return reply.code(201).send(await directorSpecialClassDetail(db, loaded, now));
    } catch (err) {
      return sendProblem(reply, err);
    }
  });

  // Changes are allowed until the clase starts; the people signed up stay on the list.
  app.put<{ Params: { id: string } }>('/director/special-classes/:id', async (req, reply) => {
    const me = await requireClassManager(db, req, reply);
    if (!me) return;
    const body = parse(specialClassInput, req.body, reply);
    if (!body) return;
    const loaded = isUuid(req.params.id) ? await loadSpecialClass(db, req.params.id) : null;
    if (!loaded) return reply.code(404).send({ error: 'No encontramos esa clase especial' });
    const now = clock();
    try {
      await db.transaction((tx) => updateSpecialClass(tx, loaded, body, me.id, now));
      return directorSpecialClassDetail(db, (await loadSpecialClass(db, loaded.course.id))!, now);
    } catch (err) {
      return sendProblem(reply, err);
    }
  });

  // Upcoming special clases for students, with their sign-up and clashes.
  app.get('/student/special-classes', async (req, reply) => {
    const me = await requireStudent(db, req, reply);
    if (!me) return;
    return studentSpecialClasses(db, me.id, clock());
  });

  app.post<{ Params: { id: string } }>('/student/special-classes/:id/signup', async (req, reply) => {
    const me = await requireStudent(db, req, reply);
    if (!me) return;
    const loaded = isUuid(req.params.id) ? await loadSpecialClass(db, req.params.id) : null;
    if (!loaded) return reply.code(404).send({ error: 'No encontramos esa clase especial' });
    const now = clock();
    try {
      await db.transaction(async (tx) => {
        const [option] = await studentSpecialClasses(tx, me.id, now, loaded.course.id);
        const roster = (await rostersOf(tx, [loaded.session])).get(loaded.session.id) ?? [];
        const problem = signupProblem(
          timing(loaded),
          { listed: roster.some((r) => r.personId === me.id), clashesWith: option?.clashesWith ?? [] },
          now,
        );
        if (problem) throw new Problem(409, problem);
        await tx.insert(schema.specialSignup).values({
          sessionId: loaded.session.id,
          personId: me.id,
          signedUpBy: me.id,
          signedUpAt: now,
        });
      });
      const [view] = await studentSpecialClasses(db, me.id, now, loaded.course.id);
      return reply.code(201).send(view);
    } catch (err) {
      return sendProblem(reply, err);
    }
  });

  // Taking their name off before the clase starts; the sign-up stays in the history.
  app.post<{ Params: { id: string } }>('/student/special-classes/:id/cancel-signup', async (req, reply) => {
    const me = await requireStudent(db, req, reply);
    if (!me) return;
    const loaded = isUuid(req.params.id) ? await loadSpecialClass(db, req.params.id) : null;
    if (!loaded) return reply.code(404).send({ error: 'No encontramos esa clase especial' });
    const now = clock();
    const signup = await liveSignup(db, loaded.session.id, me.id);
    const problem = cancelSignupProblem(timing(loaded), signup !== null, now);
    if (problem) return reply.code(409).send({ error: problem });
    await db
      .update(schema.specialSignup)
      .set({ cancelledAt: now, cancelledBy: me.id })
      .where(eq(schema.specialSignup.id, signup!.id));
    const [view] = await studentSpecialClasses(db, me.id, now, loaded.course.id);
    return view;
  });
}
