/**
 * QR-049 (owner 2026-12-08): the active giveaway's announcement as it looks in
 * OBS, with its show/hide button, shown in the Command Center. Only the OBS
 * visibility changes here; the giveaway itself is never opened or closed.
 */
import { useTranslation } from 'react-i18next';
import { CalendarClock, Eye, EyeOff } from 'lucide-react';
import { DEFAULT_BANNER_TEMPLATE } from '@quantum-race/shared';
import { Panel, Empty } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';
import { useUi } from '../../lib/store';
import { dateTime } from '../../lib/format';
import type { SimpleGiveawayDto } from '../../../../shared/ipc';
import { BannerPreview } from './BannerEditor';
import { useImage, useNow } from './common';

export function ActiveBanner({ className }: { className?: string }) {
  const { t } = useTranslation();
  const go = useUi((s) => s.go);
  const act = useAction();
  const now = useNow(1000);
  const { data: dto } = useApi<SimpleGiveawayDto>('giveaway.simple', {}, { pollMs: 3_000 });
  const imageUrl = useImage(dto?.image?.id);
  const logoUrl = useImage(dto?.logo?.id);
  // Review K3 (QR-050): only a giveaway that is still running can be shown.
  // A finished or cancelled one appears here only while its banner is still
  // visible, and then only to hide it (never re-announced from here).
  const running =
    !!dto &&
    dto.seasonId !== null &&
    (dto.phase === 'scheduled' ||
      dto.phase === 'open' ||
      dto.phase === 'closed' ||
      dto.phase === 'ready');
  const active = running || (!!dto && dto.seasonId !== null && dto.bannerVisible);

  return (
    <Panel className={className} title={t('dashboard.bannerTitle')}>
      {!dto || !active ? (
        <div className="grid gap-3">
          <Empty>{t('dashboard.bannerNone')}</Empty>
          <div>
            <button type="button" className="qr-btn" onClick={() => go('giveaway', 'giveaway')}>
              <CalendarClock size={15} /> {t('dashboard.bannerGo')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <BannerPreview
            previewMode="overlay"
            name={dto.template?.headline || dto.name || ''}
            prize={dto.prize?.name ?? ''}
            description={dto.prize?.description}
            value={dto.prize?.value}
            entryCommands={dto.walletEnabled ? dto.entryCommands : undefined}
            instructions={dto.prize?.instructions}
            phase={dto.phase!}
            mode={dto.mode}
            timezone={dto.timezone}
            cutoffAt={dto.cutoffAt}
            drawAt={dto.drawAt}
            participants={dto.participants}
            totalTickets={dto.totalDrawTickets}
            template={dto.template ?? DEFAULT_BANNER_TEMPLATE}
            imageSrc={imageUrl}
            logoSrc={logoUrl}
            now={now}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11.5px] ${dto.bannerShowing ? 'border-ok/50 text-ok' : 'border-ink-faint/40 text-ink-faint'}`}
            >
              {t(dto.bannerShowing ? 'gw.banner.onAir' : 'gw.banner.offAir')}
              {dto.bannerNextChangeAt &&
                ` · ${t(dto.bannerShowing ? 'gw.banner.until' : 'gw.banner.next', { at: dateTime(dto.bannerNextChangeAt) })}`}
            </span>
            <button
              type="button"
              className="qr-btn"
              disabled={!running && !dto.bannerVisible}
              onClick={() =>
                void act('giveaway.banner', {
                  seasonId: dto.seasonId!,
                  visible: !dto.bannerVisible,
                })
              }
            >
              {dto.bannerVisible ? <EyeOff size={14} /> : <Eye size={14} />}{' '}
              {t(dto.bannerVisible ? 'gw.banner.hide' : 'gw.banner.show')}
            </button>
            <button
              type="button"
              className="qr-btn ml-auto"
              onClick={() => go('giveaway', 'giveaway')}
            >
              <CalendarClock size={15} /> {t('dashboard.bannerGo')}
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}
