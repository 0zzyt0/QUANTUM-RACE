import { useTranslation } from 'react-i18next';
import {
  ArrowUpRight,
  Coins,
  HelpCircle,
  Pickaxe,
  Rocket,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import { StatusBadge } from '@quantum-race/suit-ui';
import {
  ARCADE_DECK_CARDS,
  deriveArcadeCardStatus,
  type ArcadeDeckRoute,
} from './arcadeDeckModels';

const ROUTE_ICONS: Record<ArcadeDeckRoute, LucideIcon> = {
  race: Rocket,
  coin: Coins,
  quiz: HelpCircle,
  mining: Pickaxe,
  datahack: Terminal,
};

export interface ArcadeDeckPanelProps {
  streamLive: boolean;
  onLaunch?: (route: ArcadeDeckRoute) => void;
}

/** Quick-launch tactical deck on Home for all 5 SUIT minigames (`SQP-042`). */
export function ArcadeDeckPanel({ streamLive, onLaunch }: ArcadeDeckPanelProps) {
  const { t } = useTranslation();

  return (
    <div className="suit-arcade-deck">
      <p className="suit-hint">
        {streamLive ? t('home.deck.hintOnline') : t('home.deck.hintOffline')}
      </p>
      <div className="suit-arcade-deck-grid">
        {ARCADE_DECK_CARDS.map((card) => {
          const Icon = ROUTE_ICONS[card.route];
          const status = deriveArcadeCardStatus(card, streamLive);
          return (
            <button
              key={card.route}
              type="button"
              className={`suit-deck-card is-tone-${card.tone}`}
              onClick={() => onLaunch?.(card.route)}
              disabled={!onLaunch}
            >
              <div className="suit-deck-card-top">
                <span className="suit-deck-card-icon" aria-hidden>
                  <Icon size={16} />
                </span>
                <span className="suit-cmd-chip suit-num">{card.code}</span>
                <StatusBadge status={status.badge} showLed pulse={status.pulse}>
                  {t(status.labelKey)}
                </StatusBadge>
              </div>
              <div className="suit-deck-card-body">
                <div className="suit-deck-card-title-row">
                  <span className="suit-title">{t(card.titleKey)}</span>
                  <ArrowUpRight size={14} className="suit-deck-card-arrow" aria-hidden />
                </div>
                <p className="suit-hint">{t(card.descKey)}</p>
              </div>
              <div className="suit-deck-card-cmds">
                {card.commands.map((cmd) => (
                  <span key={cmd} className="suit-cmd-chip suit-num">
                    {cmd}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
