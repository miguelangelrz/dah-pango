import { describe, expect, it } from 'vitest';
import { makeupApprovalProblem, makeupProgramIds, makeupRequestProblem, runningBalances } from './makeups';
import { sessionsOverlap } from './schedule';

const at = (time: string) => new Date(`2026-11-10T${time}:00-05:00`);
const session = { startsAt: at('18:00'), endsAt: at('19:00'), status: 'scheduled' as const };
const free = { listed: false, requested: false, clashesWith: [] };

describe('makeupProgramIds', () => {
  it('joins the programas the student is in with the ones where they still have credits', () => {
    const balances = new Map([
      ['en-rouge', 2],
      ['at-my-house', 0],
      ['old', -1],
    ]);
    expect(makeupProgramIds(['at-my-house'], balances)).toEqual(['at-my-house', 'en-rouge']);
  });
});

describe('makeupRequestProblem', () => {
  it('lets the student ask before the clase starts', () => {
    expect(makeupRequestProblem(session, free, at('17:59'))).toBeNull();
  });

  it('stops at the start: from then on the teacher adds makeups', () => {
    expect(makeupRequestProblem(session, free, at('18:00'))).toMatch(/ya empezó/);
  });

  it('rejects cancelled and moved sesiones', () => {
    expect(makeupRequestProblem({ ...session, status: 'cancelled' }, free, at('10:00'))).toMatch(/cancelada/);
    expect(makeupRequestProblem({ ...session, status: 'rescheduled' }, free, at('10:00'))).toMatch(/otra fecha/);
  });

  it('rejects a sesión the student is already on, or already asked for', () => {
    expect(makeupRequestProblem(session, { ...free, listed: true }, at('10:00'))).toMatch(/Ya estás/);
    expect(makeupRequestProblem(session, { ...free, requested: true }, at('10:00'))).toMatch(/Ya pediste/);
  });

  it('names the clases it overlaps', () => {
    expect(makeupRequestProblem(session, { ...free, clashesWith: ['Funcional'] }, at('10:00'))).toBe(
      'Se cruza en horario con Funcional',
    );
  });
});

describe('makeupApprovalProblem', () => {
  it('can be approved until the sesión ends', () => {
    expect(makeupApprovalProblem(session, at('18:30'))).toBeNull();
    expect(makeupApprovalProblem(session, at('19:00'))).toMatch(/terminó/);
  });

  it('rejects cancelled sesiones', () => {
    expect(makeupApprovalProblem({ ...session, status: 'cancelled' }, at('10:00'))).toMatch(/cancelada/);
  });
});

describe('sessionsOverlap', () => {
  it('is true when one starts before the other ends, false back to back', () => {
    const other = (from: string, to: string) => ({ startsAt: at(from), endsAt: at(to) });
    expect(sessionsOverlap(session, other('18:30', '19:30'))).toBe(true);
    expect(sessionsOverlap(session, other('19:00', '20:00'))).toBe(false);
    expect(sessionsOverlap(session, other('17:00', '18:00'))).toBe(false);
  });
});

describe('runningBalances', () => {
  it('keeps one running total per programa, and lets it go negative', () => {
    const entries = [
      { programId: 'house', delta: -1 as const },
      { programId: 'rouge', delta: 1 as const },
      { programId: 'house', delta: 1 as const },
      { programId: 'house', delta: 1 as const },
    ];
    expect(runningBalances(entries)).toEqual([-1, 1, 0, 1]);
  });
});
