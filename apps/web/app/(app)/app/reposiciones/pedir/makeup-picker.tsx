'use client';

import type { MakeupBalance, MakeupOption, StudentMakeupRequest } from '@dah-pango/contracts';
import { bogotaDate } from '@dah-pango/domain';
import Link from 'next/link';
import { useState } from 'react';
import { FormError } from '@/components/form';
import { ProgramStripe } from '@/components/page-shell';
import { postJson } from '@/lib/api';
import { formatDayLong, formatTime } from '@/lib/format';

/** Options grouped by Bogotá day, in order. */
function byDay(options: MakeupOption[]): { date: string; options: MakeupOption[] }[] {
  const days: { date: string; options: MakeupOption[] }[] = [];
  for (const o of options) {
    const date = bogotaDate(new Date(o.startsAt));
    const last = days.at(-1);
    if (last?.date === date) last.options.push(o);
    else days.push({ date, options: [o] });
  }
  return days;
}

function nearDay(date: string, today: string): string | null {
  const diff = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return diff === 0 ? 'Hoy' : diff === 1 ? 'Mañana' : null;
}

export function MakeupPicker({
  options: initial,
  balances,
  today,
}: {
  options: MakeupOption[];
  balances: MakeupBalance[];
  today: string;
}) {
  const [options, setOptions] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<StudentMakeupRequest | null>(null);

  const chosen = options.find((o) => o.id === selected) ?? null;
  // A general clase uses the credit of the programa of the last Falta con aviso; the
  // server decides, so only programa clases show which balance they use.
  const balanceOf = (o: MakeupOption) => (o.program ? balances.find((b) => b.program.id === o.program!.id)?.balance ?? 0 : null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return setError('Elige una clase');
    setBusy(true);
    setError(null);
    try {
      const request = await postJson<StudentMakeupRequest>('/student/makeup-requests', {
        sessionId: selected,
        note: note.trim() || undefined,
      });
      setSent(request);
      setOptions((list) => list.map((o) => (o.id === selected ? { ...o, requested: true } : o)));
      setSelected(null);
      setNote('');
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="space-y-6">
      <Balances balances={balances} />

      {sent && (
        <div role="status" className="alert alert-success alert-soft items-start text-sm">
          <span className="flex-1">
            Listo. Pediste reponer en <span className="font-semibold">{sent.session.course.title}</span> el{' '}
            {formatDayLong(bogotaDate(new Date(sent.session.startsAt)))}. Te avisamos en{' '}
            <Link href="/app/solicitudes" className="link font-semibold">
              Mis solicitudes
            </Link>{' '}
            cuando el director responda.
          </span>
        </div>
      )}

      {options.length === 0 ? (
        <p className="rounded-box border border-dashed border-base-300 p-6 text-center text-mute">
          No hay clases de tus programas en las próximas dos semanas.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-6">
          {byDay(options).map((day) => {
            const near = nearDay(day.date, today);
            return (
              <section key={day.date} aria-label={formatDayLong(day.date)} className="space-y-2">
                <h2 className="flex items-baseline gap-2 border-b border-base-300 pb-1">
                  {near && <span className="font-display text-xl text-primary uppercase">{near}</span>}
                  <span className={`first-letter:uppercase ${near ? 'text-sm text-mute' : 'font-display text-xl uppercase'}`}>
                    {formatDayLong(day.date)}
                  </span>
                </h2>
                <ul className="space-y-2" role="radiogroup" aria-label={`Clases del ${formatDayLong(day.date)}`}>
                  {day.options.map((o) => (
                    <li key={o.id}>
                      <OptionCard
                        option={o}
                        checked={selected === o.id}
                        onPick={() => {
                          setSelected(o.id);
                          setError(null);
                        }}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}

          {chosen && (
            <div className="sticky bottom-3 space-y-3 rounded-box border border-primary bg-base-200 p-4 shadow-lg">
              <p className="text-sm">
                Reponer en <span className="font-semibold">{chosen.course.title}</span>,{' '}
                {formatDayLong(bogotaDate(new Date(chosen.startsAt)))} a las {formatTime(chosen.startsAt)}
              </p>
              {balanceOf(chosen) !== null && balanceOf(chosen)! <= 0 && (
                <p className="text-xs text-warning">
                  No tienes reposiciones a favor en {chosen.program!.name}. Si la aprueban, tu saldo queda en{' '}
                  {balanceOf(chosen)! - 1}.
                </p>
              )}
              <label className="block">
                <span className="text-sm text-mute">Mensaje para el director (opcional)</span>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder="Por ejemplo: falté el lunes por trabajo"
                  className="textarea mt-1 w-full bg-base-100"
                />
              </label>
              <FormError message={error} />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="btn btn-primary flex-1 rounded-full font-display text-lg tracking-wide uppercase"
                >
                  {busy ? <span className="loading loading-spinner" aria-label="Un momento" /> : 'Enviar solicitud'}
                </button>
                <button type="button" disabled={busy} onClick={() => setSelected(null)} className="btn btn-ghost rounded-full">
                  Cancelar
                </button>
              </div>
            </div>
          )}
          {!chosen && <FormError message={error} />}
        </form>
      )}

      <p className="text-xs text-mute">
        Puedes reponer en clases de tus programas o en clases generales, hasta que la clase empiece. La reposición se
        descuenta cuando el profe te marca en la lista.
      </p>
    </div>
  );
}

function Balances({ balances }: { balances: MakeupBalance[] }) {
  if (balances.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {balances.map((b) => (
        <div key={b.program.id} className="flex items-center gap-2 rounded-box border border-base-300 bg-base-200 px-3 py-2">
          <span aria-hidden className="size-2.5 rounded-full" style={{ background: b.program.accentColor ?? 'var(--color-chalk)' }} />
          <span className="text-sm">{b.program.name}</span>
          <span className={`font-display text-2xl leading-none ${b.balance < 0 ? 'text-error' : b.balance > 0 ? 'text-primary' : ''}`}>
            {b.balance}
          </span>
        </div>
      ))}
      <p className="w-full text-xs text-mute">Reposiciones a favor por programa.</p>
    </div>
  );
}

function OptionCard({ option: o, checked, onPick }: { option: MakeupOption; checked: boolean; onPick: () => void }) {
  const blocked = o.clashesWith.length > 0 || o.requested;
  const place = o.modality === 'online' ? 'En línea' : o.room;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={blocked}
      onClick={onPick}
      className={`flex w-full items-stretch gap-3 rounded-box border p-4 text-left transition ${
        checked ? 'border-primary bg-primary/10' : 'border-base-300 bg-base-200'
      } ${blocked ? 'cursor-not-allowed opacity-50' : 'hover:border-primary'}`}
    >
      <ProgramStripe color={o.program?.accentColor} />
      <span className="min-w-0 flex-1">
        <span className="block font-display text-2xl leading-none">{formatTime(o.startsAt)}</span>
        <span className="mt-1 block truncate font-semibold">{o.course.title}</span>
        <span className="block text-sm text-mute">
          hasta {formatTime(o.endsAt)} · {o.teacherName}
          {place ? ` · ${place}` : ''}
        </span>
        <span className="block text-xs text-mute">{o.program?.name ?? 'Clase general'}</span>
        {blocked && (
          <span className="mt-1 block text-xs font-semibold text-warning">
            {o.requested ? 'Ya la pediste' : `Se cruza con ${o.clashesWith.join(', ')}`}
          </span>
        )}
      </span>
      <span
        aria-hidden
        className={`mt-1 size-5 shrink-0 rounded-full border-2 ${checked ? 'border-primary bg-primary' : 'border-base-content/40'}`}
      />
    </button>
  );
}
