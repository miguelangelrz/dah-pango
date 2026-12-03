import type { MyConsent, PublishedLegalDocument } from '@dah-pango/contracts';
import { bogotaDate, LEGAL_DOCUMENT_LABELS } from '@dah-pango/domain';
import Link from 'next/link';
import { formatDate } from '@/lib/format';
import { apiGet, apiGetPublic } from '@/lib/session';

export const metadata = { title: 'Términos y política de datos · Dah Pango' };

// The current Términos y condiciones and data policy, for anyone. Logged in, it also
// says when they (or their guardian) accepted each version.
export default async function LegalPage() {
  const [docs, consents] = await Promise.all([
    apiGetPublic<PublishedLegalDocument[]>('/legal-documents/current'),
    apiGet<MyConsent[]>('/auth/consents'),
  ]);
  const acceptance = new Map((consents ?? []).map((c) => [c.legalDocumentId, c]));

  return (
    <main className="mx-auto max-w-2xl px-4 pb-16">
      <header className="flex items-center justify-between py-6">
        <Link href="/" className="font-display text-2xl tracking-wide">
          DAH PANGO
        </Link>
        <Link href={consents ? '/app' : '/'} className="btn btn-ghost btn-sm rounded-full">
          Volver
        </Link>
      </header>
      <h1 className="mt-4 font-display text-5xl leading-none uppercase">Términos y datos</h1>
      <p className="mt-3 text-sm text-mute">
        Lo que aceptas al usar la app de Dah Pango y cómo tratamos tus datos personales, según la
        Ley 1581 de 2012.
      </p>

      {docs.length > 1 && (
        <nav className="mt-6 flex flex-wrap gap-2">
          {docs.map((d) => (
            <a key={d.id} href={`#${d.kind}`} className="btn btn-outline btn-sm rounded-full">
              {LEGAL_DOCUMENT_LABELS[d.kind]}
            </a>
          ))}
        </nav>
      )}

      <div className="mt-6 space-y-6">
        {docs.map((doc) => {
          const accepted = acceptance.get(doc.id);
          return (
            <section
              key={doc.id}
              id={doc.kind}
              className="card card-border scroll-mt-4 border-base-300 bg-base-200"
            >
              <div className="card-body gap-3 p-5">
                <h2 className="font-display text-3xl leading-none tracking-wide uppercase">
                  {LEGAL_DOCUMENT_LABELS[doc.kind]}
                </h2>
                <p className="text-xs text-mute">
                  Versión {doc.version} · vigente desde el {formatDate(bogotaDate(new Date(doc.publishedAt)))}
                </p>
                {accepted && (
                  <p className="badge badge-primary badge-soft h-auto py-1 text-xs">
                    {accepted.guardianName
                      ? `${accepted.guardianName} la aceptó por ti el ${formatDate(bogotaDate(new Date(accepted.acceptedAt)))}`
                      : `La aceptaste el ${formatDate(bogotaDate(new Date(accepted.acceptedAt)))}`}
                  </p>
                )}
                <div className="text-sm leading-relaxed whitespace-pre-line">{doc.body}</div>
              </div>
            </section>
          );
        })}
        {docs.length === 0 && <p className="text-mute">Todavía no hay documentos publicados.</p>}
      </div>
    </main>
  );
}
