import { dateTile } from '@/lib/format';

/** A big date block like a flyer's: weekday, day number and month, in the programa's color. */
export function DateTile({ startsAt, color }: { startsAt: string; color: string | null | undefined }) {
  const { weekday, day, month } = dateTile(startsAt);
  return (
    <span
      aria-hidden
      className="flex w-16 shrink-0 flex-col items-center justify-center rounded-box py-2 text-ink"
      style={{ background: color ?? 'var(--color-chalk)' }}
    >
      <span className="text-xs font-semibold uppercase">{weekday}</span>
      <span className="font-display text-4xl leading-none">{day}</span>
      <span className="text-xs font-semibold uppercase">{month}</span>
    </span>
  );
}

/** 'Salón 1', 'En línea' or nothing. */
export function placeOf(c: { modality: 'on_site' | 'online'; room: string | null }): string | null {
  return c.modality === 'online' ? 'En línea' : c.room;
}

export function signupLabel(count: number): string {
  return count === 1 ? '1 inscrito' : `${count} inscritos`;
}
