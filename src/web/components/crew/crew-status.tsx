import type { AttentionState, CrewStatus } from '../../../shared/crew/contract';
import { formatNumber } from '../../lib/date-format';

const labels: Record<Exclude<AttentionState, 'idle'>, string> = {
  needs_you: 'Needs you',
  working: 'Working',
  unread: 'Unread',
};

export function resolveAttention(status: CrewStatus | undefined, unread?: number): AttentionState {
  if (!status) return 'idle';
  const count = unread ?? status.unread;
  if (status.attention === 'needs_you' || status.attention === 'working') return status.attention;
  return count > 0 ? 'unread' : 'idle';
}

export function statusLabel(attention: AttentionState, unread: number) {
  if (attention === 'idle') return '';
  if (attention === 'unread') return `${unread} unread ${unread === 1 ? 'message' : 'messages'}`;
  return labels[attention];
}

export function StatusBadge({
  status,
  unread,
  compact,
}: {
  status: CrewStatus | undefined;
  unread?: number;
  compact?: boolean;
}) {
  const count = unread ?? status?.unread ?? 0;
  const attention = resolveAttention(status, unread);
  if (attention === 'idle') return null;
  const label = statusLabel(attention, count);
  const text =
    attention === 'unread'
      ? count > 99
        ? '99+'
        : String(count)
      : compact
        ? attention === 'needs_you'
          ? '!'
          : ''
        : labels[attention];
  return (
    <span
      className="crew-status"
      data-state={attention}
      role="img"
      aria-label={label}
      title={label}
    >
      {text}
    </span>
  );
}

export function usd(value: number) {
  const tiny = value > 0 && value < 0.01;
  const amount = formatNumber(tiny ? 0.01 : value, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
  });
  return tiny ? `<${amount}` : amount;
}

export function CostLine({
  prefix,
  cost,
}: {
  prefix: string;
  cost: Pick<CrewStatus, 'spentUsd' | 'planUsd'>;
}) {
  return (
    <>
      {prefix}: {usd(cost.spentUsd)}
      {cost.planUsd > 0 && <> plus about {usd(cost.planUsd)} covered by your plan</>}
    </>
  );
}
