import type { MakeupBalance } from '@dah-pango/contracts';

/** The makeup balance per programa: big numbers, red when negative. */
export function Balances({ balances, compact = false }: { balances: MakeupBalance[]; compact?: boolean }) {
  if (balances.length === 0) return null;
  const tone = (n: number) => (n < 0 ? 'text-error' : n > 0 ? 'text-primary' : '');
  if (compact) {
    return (
      <div className="flex flex-wrap gap-2">
        {balances.map((b) => (
          <div key={b.program.id} className="flex items-center gap-2 rounded-box border border-base-300 bg-base-200 px-3 py-2">
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: b.program.accentColor ?? 'var(--color-chalk)' }} />
            <span className="text-sm">{b.program.name}</span>
            <span className={`font-display text-2xl leading-none ${tone(b.balance)}`}>{b.balance}</span>
          </div>
        ))}
        <p className="w-full text-xs text-mute">Reposiciones a favor por programa.</p>
      </div>
    );
  }
  return (
    <ul className="grid grid-cols-2 gap-3">
      {balances.map((b) => (
        <li
          key={b.program.id}
          className="relative overflow-hidden rounded-box border border-base-300 bg-base-200 p-4"
        >
          <span aria-hidden className="absolute inset-x-0 top-0 h-1" style={{ background: b.program.accentColor ?? 'var(--color-chalk)' }} />
          <p className="text-sm text-mute">{b.program.name}</p>
          <p className={`font-display text-6xl leading-none ${tone(b.balance)}`}>{b.balance}</p>
          <p className="mt-1 text-xs text-mute">
            {b.balance === 1 ? 'reposición a favor' : b.balance < 0 ? 'repusiste de más' : 'reposiciones a favor'}
          </p>
        </li>
      ))}
    </ul>
  );
}
