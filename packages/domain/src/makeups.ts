import type { SessionTiming } from './attendance';

export interface LedgerEntry {
  programId: string;
  delta: 1 | -1;
  reason: 'notice' | 'cancellation' | 'makeup' | 'reversal';
  createdAt: Date;
}

/** Balance per program; it can be negative because a reposition can come before the miss. */
export function balances(entries: LedgerEntry[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of entries) out.set(e.programId, (out.get(e.programId) ?? 0) + e.delta);
  return out;
}

/**
 * A reposition taken in a general academy clase (no program) settles the most recent
 * credit: it counts against the program of the student's last Falta con aviso.
 * Returns null when the student has never had one; a director then picks the program.
 */
export function programForGeneralMakeup(entries: LedgerEntry[]): string | null {
  const notices = entries
    .filter((e) => e.reason === 'notice' && e.delta === 1)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return notices[0]?.programId ?? null;
}

// Makeup requests: a student asks to attend a sesión of another clase as a reposición, and
// a director approves or denies it. Once approved, the student is on that sesión's list and
// the teacher marks Reposición (which uses a credit) or Falta.

/** What a request to attend a sesión as a reposición is, as the student reads it. */
export const MAKEUP_REQUEST_LABEL = 'Reposición';

/**
 * The programas whose clases a student can ask to attend as a reposición: the ones they
 * are enrolled in this semestre and the ones where they still have credits.
 */
export function makeupProgramIds(enrolledProgramIds: string[], balances: Map<string, number>): string[] {
  const withCredit = [...balances].filter(([, balance]) => balance > 0).map(([id]) => id);
  return [...new Set([...enrolledProgramIds, ...withCredit])];
}

export interface MakeupCheck {
  /** The student is already on the sesión's list (enrolled that day, or added by a teacher). */
  listed: boolean;
  /** The student already has a pending or approved request for this sesión. */
  requested: boolean;
  /** Titles of the student's own sesiones it overlaps in time. */
  clashesWith: string[];
}

/** Why a student can't ask to attend this sesión as a reposición now, or null. */
export function makeupRequestProblem(session: SessionTiming, check: MakeupCheck, now: Date): string | null {
  if (session.status === 'cancelled') return 'Esta sesión fue cancelada';
  if (session.status === 'rescheduled') return 'Esta sesión se movió a otra fecha';
  if (now.getTime() >= session.startsAt.getTime()) {
    return 'Esta clase ya empezó. Habla con el profe para entrar como reposición.';
  }
  if (check.listed) return 'Ya estás en la lista de esta sesión';
  if (check.requested) return 'Ya pediste esta sesión';
  if (check.clashesWith.length > 0) return `Se cruza en horario con ${check.clashesWith.join(', ')}`;
  return null;
}

/**
 * Why a director can't approve a reposición in this sesión now, or null. It can be
 * approved until the sesión ends; the teacher then marks it before the lock.
 */
export function makeupApprovalProblem(session: SessionTiming, now: Date): string | null {
  if (session.status === 'cancelled') return 'Esta sesión fue cancelada';
  if (session.status === 'rescheduled') return 'Esta sesión se movió a otra fecha';
  if (now.getTime() >= session.endsAt.getTime()) return 'Esta sesión ya terminó';
  return null;
}

// The reposiciones screen: every movement of a student's balance, newest first, with the
// balance it left in its programa.

/** Why a balance moved, as the student reads it. */
export const LEDGER_REASON_LABELS: Record<LedgerEntry['reason'], string> = {
  notice: 'Falta con aviso',
  cancellation: 'Clase cancelada',
  makeup: 'Reposición tomada',
  reversal: 'Corrección',
};

/**
 * The balance each movement leaves in its programa, in the same order as `entries` (which
 * must be oldest first). Movements of different programas don't mix.
 */
export function runningBalances(entries: Pick<LedgerEntry, 'programId' | 'delta'>[]): number[] {
  const totals = new Map<string, number>();
  return entries.map((e) => {
    const total = (totals.get(e.programId) ?? 0) + e.delta;
    totals.set(e.programId, total);
    return total;
  });
}
