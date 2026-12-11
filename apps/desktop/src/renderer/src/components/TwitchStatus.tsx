import { useTranslation } from 'react-i18next';
import { Radio } from 'lucide-react';
import type { TwitchInfoDto, TwitchRoleDto } from '../../../shared/ipc';
import { useApi } from '../lib/useApi';

type Tone = 'ok' | 'warn' | 'crit' | 'off';

const DOT: Record<Tone, string> = {
  ok: 'bg-ok',
  warn: 'bg-warn',
  crit: 'bg-crit',
  off: 'bg-ink-faint',
};

function roleTone(r: TwitchRoleDto): Tone {
  if (r.state === 'connected') return r.error ? 'warn' : 'ok';
  if (r.state === 'pending') return 'warn';
  if (r.state === 'unavailable' || r.error) return 'crit';
  return 'off';
}

/** Compact below 2xl (1536 px): dot + short label, full text in the tooltip. */
function Chip({
  tone,
  short,
  text,
  title,
}: {
  tone: Tone;
  short: string;
  text: string;
  title?: string;
}) {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap" title={title ?? text}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`} />
      <span className="2xl:hidden">{short}</span>
      <span className="hidden 2xl:inline">{text}</span>
    </span>
  );
}

/**
 * Header Twitch status (QR-037). Three separate facts, never inferred from
 * each other: OAuth per account, the live event feed (EventSub), and whether
 * the stream is live (known only while events are connected).
 */
export function TwitchStatus() {
  const { t } = useTranslation();
  const { data, error } = useApi<TwitchInfoDto>('twitch.info', {}, { pollMs: 5000 });

  if (error || !data) {
    return (
      <span className="flex items-center gap-2">
        <Radio size={15} className="text-ink-faint" />
        {error ? t('status.twitch.unknown') : '…'}
      </span>
    );
  }
  if (!data.config && !data.configError) {
    return (
      <span className="flex items-center gap-2">
        <Radio size={15} className="text-ink-faint" />
        {t('status.twitchOffline')}
      </span>
    );
  }

  const role = (r: TwitchRoleDto, name: string) => {
    const state = t(`status.twitch.role.${r.state}`);
    const text = `${name} ${state}`;
    return {
      tone: data.configError ? ('crit' as Tone) : roleTone(r),
      short: name,
      text,
      title: r.error ? `${text} · ${t('status.twitch.errorHint', { code: r.error })}` : text,
    };
  };
  const ev = data.events;
  const evTone: Tone =
    ev.state === 'connected'
      ? 'ok'
      : ev.state === 'error'
        ? 'crit'
        : ev.state === 'off'
          ? 'off'
          : 'warn';
  const live: Tone = ev.stream === 'online' ? 'ok' : 'off';

  return (
    <span className="flex items-center gap-3 2xl:gap-4" aria-label={t('status.twitch.label')}>
      <Radio size={15} className="text-ink-faint" />
      <Chip {...role(data.broadcaster, data.broadcaster.login ?? data.channel)} />
      <Chip {...role(data.bot, t('status.twitch.bot'))} />
      <Chip
        tone={evTone}
        short={t('status.twitch.eventsShort')}
        text={t(`status.twitch.events.${ev.state}`)}
        title={
          ev.error
            ? `${t(`status.twitch.events.${ev.state}`)} · ${t('status.twitch.errorHint', { code: ev.error })}`
            : undefined
        }
      />
      <Chip
        tone={
          ev.chat === 'connected'
            ? 'ok'
            : ev.chat === 'error'
              ? 'crit'
              : ev.chat === 'off'
                ? 'off'
                : 'warn'
        }
        short={t('status.twitch.chatShort')}
        text={t(`status.twitch.chat.${ev.chat}`)}
      />
      {ev.state === 'connected' && (
        <Chip
          tone={live}
          short={t(`status.twitch.stream.${ev.stream}`)}
          text={t(`status.twitch.stream.${ev.stream}`)}
        />
      )}
    </span>
  );
}
