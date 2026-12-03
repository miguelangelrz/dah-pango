'use client';

import type { MakeupMovement } from '@dah-pango/contracts';
import { LEDGER_REASON_LABELS } from '@dah-pango/domain';
import { useState } from 'react';
import { formatMoment } from '@/lib/format';

/** Movements shown before "Ver todo". */
const RECENT = 10;

/**
 * The balance's history, newest first, one programa at a time: each programa keeps its own
 * balance, so the running total only reads right within one.
 */
export function Movements({ movements }: { movements: MakeupMovement[] }) {
  const programs = [...new Map(movements.map((m) => [m.program.id, m.program])).values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'es'),
  );
  const [program, setProgram] = useState<string | null>(programs[0]?.id ?? null);
  const [all, setAll] = useState(false);
  const filtered = movements.filter((m) => m.program.id === program);
  const shown = all ? filtered : filtered.slice(0, RECENT);

  if (movements.length === 0) return <p className="text-sm text-mute">Todavía no hay movimientos.</p>;

  return (
    <div className="space-y-3">
      {programs.length > 1 && (
        <div className="flex flex-wrap gap-2" aria-label="Programa">
          {programs.map((p) => (
            <Chip key={p.id} active={program === p.id} onClick={() => setProgram(p.id)}>
              {p.name}
            </Chip>
          ))}
        </div>
      )}
      <ul className="divide-y divide-base-300 rounded-box border border-base-300 bg-base-200">
        {shown.map((m) => (
          <li key={m.id} className="flex items-center gap-3 px-4 py-3">
            <span
              className={`flex size-9 shrink-0 items-center justify-center rounded-full font-display text-lg ${
                m.delta > 0 ? 'bg-success/15 text-success' : 'bg-info/15 text-info'
              }`}
              aria-label={m.delta > 0 ? 'Ganaste una' : 'Usaste una'}
            >
              {m.delta > 0 ? '+1' : '−1'}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{LEDGER_REASON_LABELS[m.reason]}</p>
              <p className="truncate text-sm">{m.session.courseTitle}</p>
              <p className="text-xs text-mute first-letter:uppercase">{formatMoment(m.session.startsAt)}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs text-mute">Saldo</p>
              <p className={`font-display text-xl leading-none ${m.balanceAfter < 0 ? 'text-error' : ''}`}>{m.balanceAfter}</p>
            </div>
          </li>
        ))}
      </ul>
      {!all && filtered.length > RECENT && (
        <button type="button" onClick={() => setAll(true)} className="btn btn-ghost btn-sm rounded-full">
          Ver todos los movimientos ({filtered.length})
        </button>
      )}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`btn btn-sm rounded-full ${active ? 'btn-primary' : 'btn-outline border-base-300 font-normal'}`}
    >
      {children}
    </button>
  );
}
