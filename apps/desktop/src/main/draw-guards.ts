import { DomainError } from '@quantum-race/shared';
import { prizeTime } from '../shared/prize-time.js';
import type { GiveawayStatusDto, IpcRequest } from '../shared/ipc.js';

/** Reopening a profile or signing in again invalidates pending work, even
 * with the same channel. The scope includes the authorization generation. */
export function pinDrawChannel(
  read: () => { database: object | null; scope: string | null; channel: string | null },
) {
  const start = read();
  return () => {
    const current = read();
    if (
      !start.database ||
      current.database !== start.database ||
      current.scope !== start.scope ||
      current.channel !== start.channel
    )
      throw new DomainError('CONFLICT', 'draw connection changed');
    return start.scope ? current.channel : null;
  };
}

export function prizeConfirmation(
  status: Pick<GiveawayStatusDto, 'mode' | 'season' | 'prize'>,
  p: IpcRequest<'giveaway.prize'>,
  tr: (key: string, vars?: Record<string, string | number>) => string,
) {
  const { season, prize } = status;
  const candidate = prize?.candidates.find((c) => c.rank === p.expect.rank);
  if (
    !season ||
    season.id !== p.seasonId ||
    season.opensAt !== p.opensAt ||
    status.mode !== p.mode ||
    !prize ||
    prize.closedAt !== null ||
    !candidate ||
    prize.currentRank !== p.expect.rank ||
    prize.drawId !== p.expect.drawId ||
    prize.revision !== p.expect.revision
  )
    throw new DomainError('CONFLICT', 'prize turn changed');
  // Never copy the operator's private evidence into the confirmation.
  return tr('confirm.giveawayPrize.' + p.action, {
    mode: tr('status.mode.' + status.mode),
    name: '@' + candidate.name,
    rank: tr('giveaway.prizeRank.' + candidate.rank),
    medium: p.medium ? tr('giveaway.media.' + p.medium) : '',
    reason: p.reason ? tr('giveaway.declineReasons.' + p.reason) : '',
    at:
      p.respondedAt === undefined
        ? tr('confirm.giveawayPrize.now')
        : prizeTime(p.respondedAt, season.timezone) + ' · ' + new Date(p.respondedAt).toISOString(),
    season: season.name,
  });
}
