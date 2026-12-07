import { describe, expect, it } from 'vitest';
import { allowedStates, markProblem } from './attendance';
import {
  cancelSignupProblem,
  signupProblem,
  specialEditProblem,
  specialSlug,
  specialTimingProblem,
  termForDate,
} from './special';

const at = (date: string, time: string) => new Date(`${date}T${time}:00-05:00`);
const terms = [
  { startsOn: '2026-07-06', endsOn: '2026-12-20' },
  { startsOn: '2027-01-25', endsOn: '2027-06-13' },
];
const now = at('2026-11-10', '12:00');
const session = { startsAt: at('2026-11-20', '18:00'), endsAt: at('2026-11-20', '20:00'), status: 'scheduled' as const };

describe('termForDate', () => {
  it('finds the semestre that holds the date, edges included', () => {
    expect(termForDate(terms, '2026-12-20')).toBe(terms[0]);
    expect(termForDate(terms, '2027-01-25')).toBe(terms[1]);
    expect(termForDate(terms, '2027-01-10')).toBeUndefined();
  });
});

describe('specialTimingProblem', () => {
  it('accepts a future date inside a semestre', () => {
    expect(specialTimingProblem({ date: '2026-11-20', startsAt: '18:00', endsAt: '20:00' }, terms, now)).toBeNull();
  });

  it('needs the end after the start', () => {
    expect(specialTimingProblem({ date: '2026-11-20', startsAt: '18:00', endsAt: '18:00' }, terms, now)).toMatch(/terminar después/);
  });

  it('needs a semestre on that date', () => {
    expect(specialTimingProblem({ date: '2027-01-10', startsAt: '10:00', endsAt: '12:00' }, terms, now)).toMatch(/semestre/);
  });

  it('refuses a time that already passed, even earlier today', () => {
    expect(specialTimingProblem({ date: '2026-11-10', startsAt: '11:00', endsAt: '13:00' }, terms, now)).toMatch(/futuro/);
    expect(specialTimingProblem({ date: '2026-11-10', startsAt: '12:30', endsAt: '13:00' }, terms, now)).toBeNull();
  });
});

describe('specialEditProblem', () => {
  it('lets a director edit until the clase starts', () => {
    expect(specialEditProblem(session, at('2026-11-20', '17:59'))).toBeNull();
    expect(specialEditProblem(session, at('2026-11-20', '18:00'))).toMatch(/ya empezó/);
  });

  it('refuses a cancelled clase', () => {
    expect(specialEditProblem({ ...session, status: 'cancelled' }, now)).toMatch(/no está programada/);
  });
});

describe('signupProblem', () => {
  const free = { listed: false, clashesWith: [] };

  it('lets a student sign up until the clase starts', () => {
    expect(signupProblem(session, free, at('2026-11-20', '17:59'))).toBeNull();
    expect(signupProblem(session, free, at('2026-11-20', '18:00'))).toMatch(/en la puerta/);
  });

  it('refuses twice, or a clash with their own clases', () => {
    expect(signupProblem(session, { listed: true, clashesWith: [] }, now)).toMatch(/Ya estás inscrito/);
    expect(signupProblem(session, { listed: false, clashesWith: ['Funcional'] }, now)).toBe(
      'Se cruza en horario con Funcional',
    );
  });

  it('refuses a cancelled or moved clase', () => {
    expect(signupProblem({ ...session, status: 'cancelled' }, free, now)).toMatch(/cancelada/);
    expect(signupProblem({ ...session, status: 'rescheduled' }, free, now)).toMatch(/otra fecha/);
  });
});

describe('cancelSignupProblem', () => {
  it('lets a student take their name off until the start', () => {
    expect(cancelSignupProblem(session, true, at('2026-11-20', '17:59'))).toBeNull();
    expect(cancelSignupProblem(session, true, at('2026-11-20', '18:00'))).toMatch(/Falta/);
  });

  it('needs a sign-up to cancel', () => {
    expect(cancelSignupProblem(session, false, now)).toMatch(/No estás inscrito/);
  });
});

describe('sign-ups on the list', () => {
  it('are marked Asistió or Falta, never with a reposición', () => {
    expect(allowedStates('signup')).toEqual(['present', 'absent']);
    expect(markProblem(session, 'signup', 'excused', at('2026-11-20', '18:30'))).toMatch(/no aplica/);
    expect(markProblem(session, 'signup', 'present', at('2026-11-20', '18:30'))).toBeNull();
  });
});

describe('specialSlug', () => {
  it('keeps the title readable without accents or symbols', () => {
    expect(specialSlug('Taller de Dancehall: ¡Edición Invitada!', '2026-11-20', 'k3f9')).toBe(
      'especial-2026-11-20-taller-de-dancehall-edicion-invitada-k3f9',
    );
  });
});
