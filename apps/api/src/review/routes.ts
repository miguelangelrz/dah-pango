import {
  REVIEW_LISTS,
  approveRequestInput,
  denyRequestInput,
  type DirectorEnrollmentRequest,
  type ReviewList,
} from '@dah-pango/contracts';
import type { Db } from '@dah-pango/db';
import { schema } from '@dah-pango/db';
import { bogotaDate, can } from '@dah-pango/domain';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Problem } from '../admin/calendar';
import { parse, requireMember } from '../auth/routes';
import { loadCourses } from '../student/programs';
import { currentTerm } from '../student/service';
import { applyApproval, pendingRequest, reviewList } from './service';

// Directors and super admins answer students' requests to add or change a clase. Approving
// applies the change to the student's inscripciones; the answer shows in Mis solicitudes.

const isUuid = (id: string) => z.uuid().safeParse(id).success;

export async function requireReviewer(db: Db, req: FastifyRequest, reply: FastifyReply) {
  const me = await requireMember(db, req, reply);
  if (!me) return null;
  if (!can(me.roles, 'review_requests')) {
    reply.code(403).send({ error: 'Solo la dirección puede revisar solicitudes' });
    return null;
  }
  return me;
}

function sendProblem(reply: FastifyReply, err: unknown) {
  if (err instanceof Problem) return reply.code(err.status).send({ error: err.message });
  throw err;
}

export function registerReviewRoutes(app: FastifyInstance, db: Db, clock: () => Date = () => new Date()) {
  /** One request as the list shows it, after answering it. */
  async function reviewed(requestId: string, termId: string, now: Date): Promise<DirectorEnrollmentRequest | null> {
    const [term] = await db.select().from(schema.term).where(eq(schema.term.id, termId));
    const list = await reviewList(db, await loadCourses(db), term!, 'reviewed', bogotaDate(now), now);
    return list.find((r) => r.id === requestId) ?? null;
  }

  // This semestre's requests: pending (the default) or already reviewed.
  app.get<{ Querystring: { list?: string } }>('/director/enrollment-requests', async (req, reply) => {
    const me = await requireReviewer(db, req, reply);
    if (!me) return;
    const list = (req.query.list ?? 'pending') as ReviewList;
    if (!REVIEW_LISTS.includes(list)) return reply.code(400).send({ error: 'Lista inválida' });
    const now = clock();
    const today = bogotaDate(now);
    const term = await currentTerm(db, today);
    if (!term) return [];
    return reviewList(db, await loadCourses(db), term, list, today, now);
  });

  // Approving: the change starts on `startsOn` and is recorded in the student's history.
  app.post<{ Params: { id: string } }>('/director/enrollment-requests/:id/approve', async (req, reply) => {
    const me = await requireReviewer(db, req, reply);
    if (!me) return;
    const requestId = req.params.id;
    if (!isUuid(requestId)) return reply.code(404).send({ error: 'No encontramos esa solicitud' });
    const body = parse(approveRequestInput, req.body ?? {}, reply);
    if (!body) return;
    const now = clock();
    try {
      const termId = await db.transaction(async (tx) => {
        const request = await pendingRequest(tx, requestId);
        const [term] = await tx.select().from(schema.term).where(eq(schema.term.id, request.termId));
        const loaded = await loadCourses(tx);
        await applyApproval(tx, {
          request,
          term: term!,
          loaded,
          startsOn: body.startsOn,
          today: bogotaDate(now),
          now,
          directorId: me.id,
        });
        const [updated] = await tx
          .update(schema.enrollmentRequest)
          .set({ status: 'approved', approvedStart: body.startsOn, reviewedBy: me.id, reviewedAt: now, reply: body.reply || null })
          .where(and(eq(schema.enrollmentRequest.id, requestId), eq(schema.enrollmentRequest.status, 'pending')))
          .returning({ id: schema.enrollmentRequest.id });
        if (!updated) throw new Problem(409, 'Esta solicitud ya fue respondida');
        return request.termId;
      });
      return reviewed(requestId, termId, now);
    } catch (err) {
      return sendProblem(reply, err);
    }
  });

  // Denying changes nothing in the student's clases; the reply tells them why.
  app.post<{ Params: { id: string } }>('/director/enrollment-requests/:id/deny', async (req, reply) => {
    const me = await requireReviewer(db, req, reply);
    if (!me) return;
    const requestId = req.params.id;
    if (!isUuid(requestId)) return reply.code(404).send({ error: 'No encontramos esa solicitud' });
    const body = parse(denyRequestInput, req.body ?? {}, reply);
    if (!body) return;
    const now = clock();
    try {
      const request = await pendingRequest(db, requestId);
      const [updated] = await db
        .update(schema.enrollmentRequest)
        .set({ status: 'denied', reviewedBy: me.id, reviewedAt: now, reply: body.reply || null })
        .where(and(eq(schema.enrollmentRequest.id, requestId), eq(schema.enrollmentRequest.status, 'pending')))
        .returning({ id: schema.enrollmentRequest.id });
      if (!updated) throw new Problem(409, 'Esta solicitud ya fue respondida');
      return reviewed(requestId, request.termId, now);
    } catch (err) {
      return sendProblem(reply, err);
    }
  });
}
