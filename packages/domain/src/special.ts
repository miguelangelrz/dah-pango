import type { SessionTiming } from './attendance';
import { bogotaInstant, parseIsoDate, type IsoDate } from './dates';
import type { DateRange } from './calendar';

// Special clases: one-off dates (a workshop, a guest teacher) with their own list.
// A director creates them; students sign up ahead, and anyone else joins at the door as
// a walk-in. Sign-ups are marked Asistió or Falta only: no reposiciones are earned or
// used in a special clase.

export interface SpecialClassTiming {
  date: IsoDate;
  startsAt: string; // 'HH:MM'
  endsAt: string;
}

/** The semestre a special clase falls in, or undefined. Every sesión belongs to one. */
export function termForDate<T extends DateRange>(terms: T[], date: IsoDate): T | undefined {
  const day = parseIsoDate(date);
  return terms.find((t) => parseIsoDate(t.startsOn) <= day && day <= parseIsoDate(t.endsOn));
}

/**
 * Why a special clase can't be scheduled at this date and time, or null. It needs a
 * semestre on that date, ends after it starts, and can't be set in the past.
 */
export function specialTimingProblem(timing: SpecialClassTiming, terms: DateRange[], now: Date): string | null {
  if (timing.startsAt >= timing.endsAt) return 'La clase debe terminar después de empezar';
  if (!termForDate(terms, timing.date)) return 'Esa fecha no está dentro de ningún semestre';
  if (bogotaInstant(timing.date, timing.startsAt).getTime() <= now.getTime()) {
    return 'La clase especial debe ser en el futuro';
  }
  return null;
}

/** A special clase can be edited until it starts; after that its list is history. */
export function specialEditProblem(session: SessionTiming, now: Date): string | null {
  if (session.status !== 'scheduled') return 'Esta clase especial no está programada';
  if (now.getTime() >= session.startsAt.getTime()) return 'Esta clase especial ya empezó y no se puede editar';
  return null;
}

export interface SignupCheck {
  /** Already on the list (signed up, or added at the door). */
  listed: boolean;
  /** Titles of the student's own sesiones that overlap this one. */
  clashesWith: string[];
}

/** Why a student can't sign up for a special clase now, or null. Sign-ups close when it starts. */
export function signupProblem(session: SessionTiming, check: SignupCheck, now: Date): string | null {
  if (session.status === 'cancelled') return 'Esta clase especial fue cancelada';
  if (session.status === 'rescheduled') return 'Esta clase especial se movió a otra fecha';
  if (now.getTime() >= session.startsAt.getTime()) {
    return 'Esta clase ya empezó. Habla con el profe para entrar en la puerta.';
  }
  if (check.listed) return 'Ya estás inscrito en esta clase';
  if (check.clashesWith.length > 0) return `Se cruza en horario con ${check.clashesWith.join(', ')}`;
  return null;
}

/** Why a student can't take back their sign-up now, or null. It can be taken back until the clase starts. */
export function cancelSignupProblem(session: SessionTiming, signedUp: boolean, now: Date): string | null {
  if (!signedUp) return 'No estás inscrito en esta clase';
  if (session.status !== 'scheduled') return 'Esta clase especial no está programada';
  if (now.getTime() >= session.startsAt.getTime()) {
    return 'La clase ya empezó: si no vas, el profe te marca Falta';
  }
  return null;
}

/** A URL-safe, unique slug for a new special clase: 'especial-2026-11-20-hip-hop-k3f9'. */
export function specialSlug(title: string, date: IsoDate, suffix: string): string {
  const words = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return ['especial', date, words, suffix].filter(Boolean).join('-');
}
