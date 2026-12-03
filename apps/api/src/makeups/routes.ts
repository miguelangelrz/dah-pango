import { REVIEW_LISTS, answerMakeupInput, makeupRequestInput, type ReviewList } from '@dah-pango/contracts';
import type { Db } from '@dah-pango/db';
import { schema } from '@dah-pango/db';
import { bogotaDate, makeupApprovalProblem } from '@dah-pango/domain';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { Problem } from '../admin/calendar';
import { loadSession } from '../attendance/service';
import { parse } from '../auth/routes';
import { requireReviewer } from '../review/routes';
import { requireStudent } from '../student/routes';
import { currentTerm } from '../student/service';
import {
  checkMakeupRequest,
  directorMakeupRequests,
  makeupContext,
  makeupMovements,
  makeupOptions,
  pendingMakeupRequest,
  studentMakeupRequests,
  termOfSession,
  timing,
} from './service';

// Makeup requests: students ask to attend a sesión as a reposición and see the answers in
// Mis solicitudes; directors and super admins approve or deny them in Revisión.

const isUuid = (id: string) => z.uuid().safeParse(id).success;

function sendProblem(reply: FastifyReply, err: unknown) {
  if (err instanceof Problem) return reply.code(err.status).send({ error: err.message });
  throw err;
}

export function registerMakeupRoutes(app: FastifyInstance, db: Db, clock: () => Date = () => new Date()) {
  // Upcoming sesiones (two weeks) the student could ask to attend as a reposición.
  app.get('/student/makeup-options', async (req, reply) => {
    const me = await requireStudent(db, req, reply);
    if (!me) return;
    const ctx = await makeupContext(db, me.id, clock());
    return ctx ? makeupOptions(db, ctx) : [];
  });

  // Every movement of the student's makeup balance (credits never expire), newest first.
  app.get('/student/makeup-movements', async (req, reply) => {
    const me = await requireStudent(db, req, reply);
    if (!me) return;
    return makeupMovements(db, me.id);
  });

  // The student's makeup requests this semestre, newest first.
  app.get('/student/makeup-requests', async (req, reply) => {
    const me = await requireStudent(db, req, reply);
    if (!me) return;
    const term = await currentTerm(db, bogotaDate(clock()));
    return term ? studentMakeupRequests(db, me.id, term.id) : [];
  });

  app.post('/student/makeup-requests', async (req, reply) => {
    const me = await requireStudent(db, req, reply);
    if (!me) return;
    const body = parse(makeupRequestInput, req.body ?? {}, reply);
    if (!body) return;
    const now = clock();
    try {
      const saved = await db.transaction(async (tx) => {
        const loaded = await loadSession(tx, body.sessionId);
        if (!loaded) throw new Problem(404, 'No encontramos esa sesión');
        const ctx = await makeupContext(tx, me.id, now);
        if (!ctx) throw new Problem(409, 'No hay un semestre configurado');
        const programId = await checkMakeupRequest(tx, ctx, loaded);
        const [row] = await tx
          .insert(schema.makeupRequest)
          .values({ studentId: me.id, sessionId: loaded.session.id, programId, note: body.note || null, createdAt: now })
          .returning();
        const list = await studentMakeupRequests(tx, me.id, loaded.session.termId);
        return list.find((r) => r.id === row!.id)!;
      });
      return reply.code(201).send(saved);
    } catch (err) {
      return sendProblem(reply, err);
    }
  });

  // Taking back a pending request; once a director answered it, it stays as it is.
  app.post<{ Params: { id: string } }>('/student/makeup-requests/:id/withdraw', async (req, reply) => {
    const me = await requireStudent(db, req, reply);
    if (!me) return;
    const requestId = req.params.id;
    if (!isUuid(requestId)) return reply.code(404).send({ error: 'No encontramos esa solicitud' });
    const [row] = await db
      .select({ sessionId: schema.makeupRequest.sessionId })
      .from(schema.makeupRequest)
      .where(and(eq(schema.makeupRequest.id, requestId), eq(schema.makeupRequest.studentId, me.id)));
    if (!row) return reply.code(404).send({ error: 'No encontramos esa solicitud' });
    const [updated] = await db
      .update(schema.makeupRequest)
      .set({ status: 'withdrawn' })
      .where(and(eq(schema.makeupRequest.id, requestId), eq(schema.makeupRequest.status, 'pending')))
      .returning({ id: schema.makeupRequest.id });
    if (!updated) return reply.code(409).send({ error: 'El director ya respondió esta solicitud' });
    const list = await studentMakeupRequests(db, me.id, await termOfSession(db, row.sessionId));
    return list.find((r) => r.id === requestId) ?? null;
  });

  // This semestre's makeup requests for directors: pending (the default) or reviewed.
  app.get<{ Querystring: { list?: string } }>('/director/makeup-requests', async (req, reply) => {
    const me = await requireReviewer(db, req, reply);
    if (!me) return;
    const list = (req.query.list ?? 'pending') as ReviewList;
    if (!REVIEW_LISTS.includes(list)) return reply.code(400).send({ error: 'Lista inválida' });
    const now = clock();
    const term = await currentTerm(db, bogotaDate(now));
    return term ? directorMakeupRequests(db, term.id, list, now) : [];
  });

  /** Approves or denies a pending request and returns it as the reviewed list shows it. */
  function answerRoute(answer: 'approve' | 'deny') {
    app.post<{ Params: { id: string } }>(`/director/makeup-requests/:id/${answer}`, async (req, reply) => {
      const me = await requireReviewer(db, req, reply);
      if (!me) return;
      const requestId = req.params.id;
      if (!isUuid(requestId)) return reply.code(404).send({ error: 'No encontramos esa solicitud' });
      const body = parse(answerMakeupInput, req.body ?? {}, reply);
      if (!body) return;
      const now = clock();
      try {
        const termId = await db.transaction(async (tx) => {
          const request = await pendingMakeupRequest(tx, requestId);
          const loaded = (await loadSession(tx, request.sessionId))!;
          if (answer === 'approve') {
            const problem = makeupApprovalProblem(timing(loaded), now);
            if (problem) throw new Problem(409, problem);
          }
          const [updated] = await tx
            .update(schema.makeupRequest)
            .set({
              status: answer === 'approve' ? 'approved' : 'denied',
              reviewedBy: me.id,
              reviewedAt: now,
              reply: body.reply || null,
            })
            .where(and(eq(schema.makeupRequest.id, requestId), eq(schema.makeupRequest.status, 'pending')))
            .returning({ id: schema.makeupRequest.id });
          if (!updated) throw new Problem(409, 'Esta solicitud ya fue respondida');
          return loaded.session.termId;
        });
        const list = await directorMakeupRequests(db, termId, 'reviewed', now);
        return list.find((r) => r.id === requestId) ?? null;
      } catch (err) {
        return sendProblem(reply, err);
      }
    });
  }

  answerRoute('approve');
  answerRoute('deny');
}
