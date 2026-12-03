import type { LegalDocumentHistory } from '@dah-pango/contracts';
import { bogotaDate, LEGAL_DOCUMENT_KINDS, LEGAL_DOCUMENT_LABELS } from '@dah-pango/domain';
import Link from 'next/link';
import { formatDate } from '@/lib/format';
import { apiGet } from '@/lib/session';
import { PublishForm } from './publish-form';

export default async function LegalDocumentsPage() {
  const history = await apiGet<LegalDocumentHistory>('/admin/legal-documents');
  const versions = history?.versions ?? [];
  const accountCount = history?.accountCount ?? 0;

  return (
    <div className="space-y-6">
      <p className="text-sm text-mute">
        Todas las personas aceptan la versión vigente de cada documento antes de usar la app. Al
        publicar una nueva versión, se la pedimos a todos de nuevo; a los menores (TI), a través de
        su acudiente.{' '}
        <Link href="/legales" className="link text-chalk">
          Ver como la ven todos
        </Link>
      </p>

      {LEGAL_DOCUMENT_KINDS.map((kind) => {
        const ofKind = versions.filter((v) => v.kind === kind);
        const current = ofKind.find((v) => v.current);
        const older = ofKind.filter((v) => !v.current);
        const share = current && accountCount > 0 ? Math.round((current.acceptedCount / accountCount) * 100) : 0;
        return (
          <section key={kind} className="card card-border border-base-300 bg-base-200">
            <div className="card-body gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold">{LEGAL_DOCUMENT_LABELS[kind]}</h2>
                {current && <span className="badge badge-primary badge-sm">Versión {current.version}</span>}
              </div>
              {current ? (
                <>
                  <p className="text-xs text-mute">
                    Vigente desde el {formatDate(bogotaDate(new Date(current.publishedAt)))}
                    {current.publishedByName ? ` · publicó ${current.publishedByName}` : ''}
                  </p>
                  <div>
                    <div className="flex justify-between text-sm">
                      <span>La aceptaron</span>
                      <span className="font-medium">
                        {current.acceptedCount} de {accountCount} cuentas
                      </span>
                    </div>
                    <progress className="progress progress-primary mt-1 w-full" value={share} max={100} />
                  </div>
                  <details className="text-sm">
                    <summary className="cursor-pointer text-mute">Leer el texto vigente</summary>
                    <div className="mt-2 max-h-72 overflow-y-auto whitespace-pre-line text-mute">
                      {current.body}
                    </div>
                  </details>
                </>
              ) : (
                <p className="text-sm text-mute">Todavía no hay una versión publicada.</p>
              )}
              {older.length > 0 && (
                <ul className="border-t border-base-300 pt-3 text-xs text-mute">
                  {older.map((v) => (
                    <li key={v.id} className="flex justify-between gap-2 py-0.5">
                      <span>
                        Versión {v.version} · {formatDate(bogotaDate(new Date(v.publishedAt)))}
                      </span>
                      <span>{v.acceptedCount} la aceptaron</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        );
      })}

      <PublishForm
        current={Object.fromEntries(
          versions.filter((v) => v.current).map((v) => [v.kind, { version: v.version, body: v.body }]),
        )}
      />
    </div>
  );
}
