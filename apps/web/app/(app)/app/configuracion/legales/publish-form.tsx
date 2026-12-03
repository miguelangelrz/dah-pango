'use client';

import type { PublishedLegalDocument } from '@dah-pango/contracts';
import { LEGAL_DOCUMENT_KINDS, LEGAL_DOCUMENT_LABELS, type LegalDocumentKind } from '@dah-pango/domain';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Checkbox, Field, FormError, SubmitButton } from '@/components/form';
import { postJson } from '@/lib/api';

const SHORT_LABELS: Record<LegalDocumentKind, string> = { terms: 'Términos', data_policy: 'Política de datos' };

type CurrentVersions = Partial<Record<LegalDocumentKind, { version: string; body: string }>>;

/** Starts from the current text so the director edits it instead of pasting it whole. */
export function PublishForm({ current }: { current: CurrentVersions }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<LegalDocumentKind>('terms');
  const [body, setBody] = useState(current.terms?.body ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn btn-outline btn-block rounded-full">
        Publicar una nueva versión
      </button>
    );
  }

  function pick(next: LegalDocumentKind) {
    setKind(next);
    setBody(current[next]?.body ?? '');
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await postJson<PublishedLegalDocument>('/admin/legal-documents', {
        kind,
        version: form.get('version'),
        body,
      });
      // They have to accept it too: the app layout sends them to /terminos.
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const previous = current[kind]?.version;

  return (
    <form onSubmit={onSubmit} className="fieldset space-y-4 rounded-box border border-base-300 p-4">
      <legend className="fieldset-legend text-base">Nueva versión</legend>
      <div role="radiogroup" className="join w-full">
        {LEGAL_DOCUMENT_KINDS.map((k) => (
          <input
            key={k}
            type="radio"
            name="kind"
            aria-label={SHORT_LABELS[k]}
            title={LEGAL_DOCUMENT_LABELS[k]}
            checked={kind === k}
            onChange={() => pick(k)}
            className="btn join-item flex-1"
          />
        ))}
      </div>
      <Field
        label="Nombre de la versión"
        name="version"
        placeholder={previous ? `Antes: ${previous}` : '1'}
        hint="Por ejemplo 2, o 2027-01. No se puede repetir."
        maxLength={40}
        required
      />
      <label className="block">
        <span className="text-sm font-medium">Texto completo</span>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={12}
          required
          className="textarea mt-1 w-full bg-base-200 text-sm leading-relaxed"
        />
        <span className="mt-1 block text-xs text-mute">Los saltos de línea se respetan.</span>
      </label>
      <div className="alert alert-warning alert-soft text-sm">
        Al publicarla, todas las personas, tú también, deberán aceptarla antes de seguir usando la
        app. No se puede deshacer: para corregirla, publica otra versión.
      </div>
      <Checkbox required>Entiendo que se le pedirá a todos aceptarla de nuevo.</Checkbox>
      <FormError message={error} />
      <SubmitButton busy={busy}>Publicar</SubmitButton>
      <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-block rounded-full">
        Cancelar
      </button>
    </form>
  );
}
