import type {
  Guardian,
  LegalDocumentHistory,
  Me,
  MyConsent,
  PublishedLegalDocument,
} from '@dah-pango/contracts';
import { schema } from '@dah-pango/db';
import { createTestDb } from '@dah-pango/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';

type TestDb = Awaited<ReturnType<typeof createTestDb>>['db'];

let db: TestDb;
let app: ReturnType<typeof buildApp>;

const NEW_TERMS = 'Nuevos términos y condiciones de la academia, versión de enero.';
const marta: Guardian = { fullName: 'Marta Gómez', documentType: 'CC', documentNumber: '52123456', phone: '3109876543' };

function cookieOf(res: { cookies: { name: string; value: string }[] }) {
  const c = res.cookies.find((c) => c.name === 'dp_session');
  return c ? `dp_session=${c.value}` : '';
}

async function member(documentNumber: string, { director = false, minor = false } = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/signup',
    payload: {
      fullName: director ? 'Jose Luis Cuesta' : 'Ana Gómez',
      documentType: minor ? 'TI' : 'CC',
      documentNumber,
      phone: '3001234567',
      password: 'clave-segura',
    },
  });
  const cookie = cookieOf(res);
  const me = res.json() as Me;
  await accept(cookie, minor ? marta : undefined);
  if (director) await db.insert(schema.roleGrant).values({ personId: me.id, role: 'director' });
  return { cookie, me };
}

async function getMe(cookie: string) {
  return (await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie } })).json() as Me;
}

async function accept(cookie: string, guardian?: Guardian) {
  const me = await getMe(cookie);
  return app.inject({
    method: 'POST',
    url: '/auth/consents',
    headers: { cookie },
    payload: { legalDocumentIds: me.pendingLegalDocuments.map((d) => d.id), guardian },
  });
}

function publish(cookie: string, payload: Record<string, string>) {
  return app.inject({ method: 'POST', url: '/admin/legal-documents', headers: { cookie }, payload });
}

beforeEach(async () => {
  ({ db } = await createTestDb());
  app = buildApp({ db });
  await db.insert(schema.legalDocument).values([
    { kind: 'terms', version: '1', body: 'Términos 1', publishedAt: new Date('2026-07-01') },
    { kind: 'data_policy', version: '1', body: 'Política 1', publishedAt: new Date('2026-07-01') },
  ]);
});

describe('reading the documents', () => {
  it('shows the current versions to anyone, without logging in', async () => {
    const res = await app.inject({ method: 'GET', url: '/legal-documents/current' });
    expect(res.statusCode).toBe(200);
    const docs = res.json() as PublishedLegalDocument[];
    expect(docs.map((d) => [d.kind, d.version])).toEqual([
      ['terms', '1'],
      ['data_policy', '1'],
    ]);
  });

  it('lists what someone accepted, with the guardian for a minor', async () => {
    const { cookie } = await member('1100000130', { minor: true });
    const consents = (await app.inject({ method: 'GET', url: '/auth/consents', headers: { cookie } })).json() as MyConsent[];
    expect(consents).toHaveLength(2);
    expect(consents[0]).toMatchObject({ version: '1', guardianName: 'Marta Gómez' });
  });
});

describe('publishing a new version', () => {
  it('lets a director publish, and asks everyone again saying what they accepted before', async () => {
    const director = await member('1000000002', { director: true });
    const student = await member('1000000100');

    const res = await publish(director.cookie, { kind: 'terms', version: '2', body: NEW_TERMS });
    expect(res.statusCode).toBe(201);

    const me = await getMe(student.cookie);
    expect(me.pendingLegalDocuments).toEqual([
      expect.objectContaining({ kind: 'terms', version: '2', acceptedVersion: '1', body: NEW_TERMS }),
    ]);
    // The app is closed to them until they accept, the director included.
    const blocked = await app.inject({ method: 'GET', url: '/admin/legal-documents', headers: { cookie: director.cookie } });
    expect(blocked.json()).toMatchObject({ code: 'consent_required' });
    expect((await accept(director.cookie)).statusCode).toBe(200);

    const history = (
      await app.inject({ method: 'GET', url: '/admin/legal-documents', headers: { cookie: director.cookie } })
    ).json() as LegalDocumentHistory;
    expect(history.accountCount).toBe(2);
    const terms = history.versions.filter((v) => v.kind === 'terms');
    expect(terms.map((v) => [v.version, v.current, v.acceptedCount, v.publishedByName])).toEqual([
      ['2', true, 1, 'Jose Luis Cuesta'],
      ['1', false, 2, null],
    ]);
  });

  it('refuses a version name already used and a missing text', async () => {
    const director = await member('1000000002', { director: true });
    const taken = await publish(director.cookie, { kind: 'data_policy', version: '1', body: NEW_TERMS });
    expect(taken.statusCode).toBe(400);
    const short = await publish(director.cookie, { kind: 'terms', version: '2', body: 'corto' });
    expect(short.statusCode).toBe(400);
  });

  it('keeps students out', async () => {
    const student = await member('1000000100');
    const res = await publish(student.cookie, { kind: 'terms', version: '2', body: NEW_TERMS });
    expect(res.statusCode).toBe(403);
  });
});

describe('guardian on file', () => {
  it('offers the last guardian again to a minor when a new version comes out', async () => {
    const director = await member('1000000002', { director: true });
    const minor = await member('1100000130', { minor: true });
    await publish(director.cookie, { kind: 'terms', version: '2', body: NEW_TERMS });

    const res = await app.inject({ method: 'GET', url: '/auth/guardian', headers: { cookie: minor.cookie } });
    expect(res.json()).toEqual(marta);

    const adult = await member('1000000100');
    const none = await app.inject({ method: 'GET', url: '/auth/guardian', headers: { cookie: adult.cookie } });
    expect(none.statusCode).toBe(404);
  });
});
