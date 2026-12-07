'use client';

import type { DirectorSpecialClassDetail, SpecialClassInput, TeacherOption } from '@dah-pango/contracts';
import { bogotaClock, bogotaDate } from '@dah-pango/domain';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Field, FormError, SubmitButton } from '@/components/form';
import { postJson, putJson } from '@/lib/api';

export interface ProgramChoice {
  id: string;
  name: string;
  accentColor: string | null;
}

const GUEST = 'guest';

interface FormState {
  title: string;
  style: string;
  description: string;
  programId: string;
  date: string;
  startsAt: string;
  endsAt: string;
  teacherId: string; // a teacher's id, or GUEST
  guestName: string;
  guestPhone: string;
  modality: 'on_site' | 'online';
  room: string;
  onlineUrl: string;
}

function initialState(existing?: DirectorSpecialClassDetail): FormState {
  if (!existing) {
    return {
      title: '',
      style: '',
      description: '',
      programId: '',
      date: '',
      startsAt: '15:00',
      endsAt: '17:00',
      teacherId: '',
      guestName: '',
      guestPhone: '',
      modality: 'on_site',
      room: '',
      onlineUrl: '',
    };
  }
  return {
    title: existing.title,
    style: existing.style ?? '',
    description: existing.description ?? '',
    programId: existing.program?.id ?? '',
    date: bogotaDate(new Date(existing.startsAt)),
    startsAt: bogotaClock(new Date(existing.startsAt)),
    endsAt: bogotaClock(new Date(existing.endsAt)),
    teacherId: existing.teacher.id,
    guestName: '',
    guestPhone: '',
    modality: existing.modality,
    room: existing.room ?? '',
    onlineUrl: existing.onlineUrl ?? '',
  };
}

function toInput(f: FormState): SpecialClassInput {
  return {
    title: f.title,
    style: f.style || undefined,
    description: f.description || undefined,
    programId: f.programId || null,
    date: f.date,
    startsAt: f.startsAt,
    endsAt: f.endsAt,
    teacher: f.teacherId === GUEST ? { guest: { fullName: f.guestName, phone: f.guestPhone || undefined } } : { teacherId: f.teacherId },
    modality: f.modality,
    room: f.modality === 'on_site' ? f.room || undefined : undefined,
    onlineUrl: f.modality === 'online' ? f.onlineUrl : undefined,
  };
}

/** Creates a special clase, or edits one (`existing`) until it starts. */
export function SpecialClassForm({
  teachers,
  programs,
  existing,
  onSaved,
}: {
  teachers: TeacherOption[];
  programs: ProgramChoice[];
  existing?: DirectorSpecialClassDetail;
  onSaved?: (saved: DirectorSpecialClassDetail) => void;
}) {
  const router = useRouter();
  const [f, setF] = useState(() => initialState(existing));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setF((prev) => ({ ...prev, [key]: value }));
  // A guest teacher of this clase who has no account still shows by name in the list.
  const options =
    existing && !teachers.some((t) => t.id === existing.teacher.id) ? [existing.teacher, ...teachers] : teachers;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.teacherId) return setError('Elige quién da la clase');
    setBusy(true);
    setError(null);
    try {
      if (existing) {
        const saved = await putJson<DirectorSpecialClassDetail>(`/director/special-classes/${existing.id}`, toInput(f));
        onSaved?.(saved);
        router.refresh();
      } else {
        const saved = await postJson<DirectorSpecialClassDetail>('/director/special-classes', toInput(f));
        router.push(`/app/especiales/gestion/${saved.id}`);
        return;
      }
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <Field label="Nombre de la clase" required maxLength={80} value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Taller de Waacking" />
      <Field label="Estilo (opcional)" maxLength={40} value={f.style} onChange={(e) => set('style', e.target.value)} placeholder="Waacking, Krump, Heels..." />
      <label className="block">
        <span className="text-sm font-medium">Descripción (opcional)</span>
        <textarea
          className="textarea textarea-lg mt-1 w-full bg-base-200"
          rows={3}
          maxLength={1000}
          value={f.description}
          onChange={(e) => set('description', e.target.value)}
          placeholder="Qué van a trabajar, para quién es, qué traer"
        />
      </label>

      <label className="block">
        <span className="text-sm font-medium">Programa</span>
        <select className="select select-lg mt-1 w-full bg-base-200" value={f.programId} onChange={(e) => set('programId', e.target.value)}>
          <option value="">Ninguno: abierta a toda la academia</option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <legend className="sr-only">Fecha y hora</legend>
        <div className="col-span-2 sm:col-span-1">
          <Field label="Fecha" type="date" required value={f.date} onChange={(e) => set('date', e.target.value)} />
        </div>
        <Field label="Empieza" type="time" required step={300} value={f.startsAt} onChange={(e) => set('startsAt', e.target.value)} />
        <Field label="Termina" type="time" required step={300} value={f.endsAt} onChange={(e) => set('endsAt', e.target.value)} />
      </fieldset>

      <div className="space-y-3">
        <label className="block">
          <span className="text-sm font-medium">Profe</span>
          <select className="select select-lg mt-1 w-full bg-base-200" value={f.teacherId} onChange={(e) => set('teacherId', e.target.value)}>
            <option value="" disabled>
              Elige quién da la clase
            </option>
            {options.map((t) => (
              <option key={t.id} value={t.id}>
                {t.fullName}
                {t.hasAccount ? '' : ' (invitado)'}
              </option>
            ))}
            <option value={GUEST}>+ Profe invitado nuevo</option>
          </select>
        </label>
        {f.teacherId === GUEST && (
          <div className="space-y-3 rounded-box border border-base-300 p-3">
            <Field label="Nombre del profe invitado" required maxLength={120} value={f.guestName} onChange={(e) => set('guestName', e.target.value)} />
            <Field label="Celular (opcional)" type="tel" value={f.guestPhone} onChange={(e) => set('guestPhone', e.target.value)} />
            <p className="text-xs text-mute">Un invitado no tiene cuenta: la asistencia la toma la dirección.</p>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <div role="radiogroup" aria-label="Modalidad" className="join w-full">
          {(['on_site', 'online'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={f.modality === m}
              onClick={() => set('modality', m)}
              className={`btn join-item flex-1 ${f.modality === m ? 'btn-primary' : 'bg-base-200'}`}
            >
              {m === 'on_site' ? 'Presencial' : 'En línea'}
            </button>
          ))}
        </div>
        {f.modality === 'on_site' ? (
          <Field label="Salón (opcional)" maxLength={60} value={f.room} onChange={(e) => set('room', e.target.value)} placeholder="Salón 1" />
        ) : (
          <Field
            label="Enlace de la clase"
            type="url"
            required
            value={f.onlineUrl}
            onChange={(e) => set('onlineUrl', e.target.value)}
            placeholder="https://meet.google.com/..."
            hint="Solo lo ven quienes se inscriben."
          />
        )}
      </div>

      <FormError message={error} />
      <SubmitButton busy={busy}>{existing ? 'Guardar cambios' : 'Crear clase especial'}</SubmitButton>
    </form>
  );
}
