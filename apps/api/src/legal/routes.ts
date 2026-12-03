import {
  publishLegalDocument,
  type Guardian,
  type LegalDocumentHistory,
  type MyConsent,
  type PublishedLegalDocument,
} from '@dah-pango/contracts';
import type { Db } from '@dah-pango/db';
import { schema } from '@dah-pango/db';
import { can, currentLegalDocuments, legalVersionProblem, type LegalDocumentKind } from '@dah-pango/domain';
import { and, count, desc, eq, isNotNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { parse, requireMember } from '../auth/routes';
import { sessionPersonId } from '../auth/sessions';

// Términos y condiciones and the data policy (Ley 1581 de 2012): anyone can read the
// current versions, each person can see what they accepted, and directors publish new
// versions, which everyone is then asked to accept again.

async function allVersions(db: Db) {
  const rows = await db
    .select({ doc: schema.legalDocument, publishedByName: schema.person.fullName })
    .from(schema.legalDocument)
    .leftJoin(schema.person, eq(schema.person.id, schema.legalDocument.publishedBy))
    .orderBy(desc(schema.legalDocument.publishedAt));
  return rows.map((r) => ({ ...r.doc, kind: r.doc.kind as LegalDocumentKind, publishedByName: r.publishedByName }));
}

function published(doc: { id: string; kind: LegalDocumentKind; version: string; body: string; publishedAt: Date }): PublishedLegalDocument {
  return { id: doc.id, kind: doc.kind, version: doc.version, body: doc.body, publishedAt: doc.publishedAt.toISOString() };
}

export function registerLegalRoutes(app: FastifyInstance, db: Db) {
  // Public: the landing page and sign-up link here before anyone has an account.
  app.get('/legal-documents/current', async (): Promise<PublishedLegalDocument[]> => {
    return currentLegalDocuments(await allVersions(db), new Date()).map(published);
  });

  // What the logged-in person accepted, newest first. Works before they accept the current versions.
  app.get('/auth/consents', async (req, reply): Promise<MyConsent[] | void> => {
    const personId = await sessionPersonId(db, req);
    if (!personId) return reply.code(401).send({ error: 'No has ingresado' });
    const rows = await db
      .select({
        legalDocumentId: schema.consent.legalDocumentId,
        kind: schema.legalDocument.kind,
        version: schema.legalDocument.version,
        acceptedAt: schema.consent.acceptedAt,
        guardianName: schema.consent.guardianName,
      })
      .from(schema.consent)
      .innerJoin(schema.legalDocument, eq(schema.legalDocument.id, schema.consent.legalDocumentId))
      .where(eq(schema.consent.personId, personId))
      .orderBy(desc(schema.consent.acceptedAt));
    return rows.map((r) => ({ ...r, kind: r.kind as LegalDocumentKind, acceptedAt: r.acceptedAt.toISOString() }));
  });

  // The guardian who last accepted for a minor, so a new version doesn't make them type it all again.
  app.get('/auth/guardian', async (req, reply): Promise<Guardian | void> => {
    const personId = await sessionPersonId(db, req);
    if (!personId) return reply.code(401).send({ error: 'No has ingresado' });
    const [last] = await db
      .select({
        fullName: schema.consent.guardianName,
        documentType: schema.consent.guardianDocumentType,
        documentNumber: schema.consent.guardianDocument,
        phone: schema.consent.guardianPhone,
      })
      .from(schema.consent)
      .where(and(eq(schema.consent.personId, personId), isNotNull(schema.consent.guardianName)))
      .orderBy(desc(schema.consent.acceptedAt))
      .limit(1);
    if (!last?.fullName || !last.documentType || !last.documentNumber || !last.phone) {
      return reply.code(404).send({ error: 'No hay acudiente registrado' });
    }
    return {
      fullName: last.fullName,
      documentType: last.documentType as Guardian['documentType'],
      documentNumber: last.documentNumber,
      phone: last.phone,
    };
  });

  // Every version with how many people accepted it, for directors and super admins.
  app.get('/admin/legal-documents', async (req, reply): Promise<LegalDocumentHistory | void> => {
    const me = await requireMember(db, req, reply);
    if (!me) return;
    if (!can(me.roles, 'configure_academy')) {
      return reply.code(403).send({ error: 'Solo la dirección puede ver los documentos legales' });
    }
    const [versions, acceptances, [accounts]] = await Promise.all([
      allVersions(db),
      db
        .select({ id: schema.consent.legalDocumentId, n: count() })
        .from(schema.consent)
        .groupBy(schema.consent.legalDocumentId),
      db.select({ n: count() }).from(schema.account),
    ]);
    const current = new Set(currentLegalDocuments(versions, new Date()).map((d) => d.id));
    const acceptedCount = new Map(acceptances.map((a) => [a.id, a.n]));
    return {
      versions: versions.map((v) => ({
        ...published(v),
        publishedByName: v.publishedByName,
        current: current.has(v.id),
        acceptedCount: acceptedCount.get(v.id) ?? 0,
      })),
      accountCount: accounts?.n ?? 0,
    };
  });

  // Publishing takes effect right away: everyone, the director included, accepts it on their next screen.
  app.post('/admin/legal-documents', async (req, reply) => {
    const me = await requireMember(db, req, reply);
    if (!me) return;
    if (!can(me.roles, 'configure_academy')) {
      return reply.code(403).send({ error: 'Solo la dirección puede publicar documentos legales' });
    }
    const body = parse(publishLegalDocument, req.body, reply);
    if (!body) return;
    const sameKind = (await allVersions(db)).filter((d) => d.kind === body.kind).map((d) => d.version);
    const problem = legalVersionProblem(body, sameKind);
    if (problem) return reply.code(400).send({ error: problem });

    const [doc] = await db
      .insert(schema.legalDocument)
      .values({ kind: body.kind, version: body.version, body: body.body, publishedAt: new Date(), publishedBy: me.id })
      .returning();
    if (!doc) throw new Error('Legal document insert failed');
    req.log.info({ kind: doc.kind, version: doc.version, by: me.id }, 'Legal document published');
    return reply.code(201).send(published({ ...doc, kind: doc.kind as LegalDocumentKind }));
  });
}
