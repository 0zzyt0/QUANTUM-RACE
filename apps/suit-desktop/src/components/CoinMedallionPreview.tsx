import { useTranslation } from 'react-i18next';
import ueeEmblemUrl from '../assets/uee-emblem.png';
import vanduulEmblemUrl from '../assets/vanduul-emblem.png';

export type CoinMedallionPhase = 'idle' | 'open' | 'settled' | 'cancelled';

export interface CoinMedallionStageProps {
  phase: CoinMedallionPhase;
  settledSide: 'heads' | 'tails' | null;
  ueePct: number;
  vanduulPct: number;
  ueeVotes: number;
  vanduulVotes: number;
}

/**
 * Pure presentation UEE vs Vanduul Clash Stage & CSS-3D embossed gold coin medallion
 * (`SQP-042`). Never computes outcomes or exposes hidden sides before `settled`.
 */
export function CoinMedallionStage({
  phase,
  settledSide,
  ueePct,
  vanduulPct,
  ueeVotes,
  vanduulVotes,
}: CoinMedallionStageProps) {
  const { t } = useTranslation();

  const coinMotionClass =
    phase === 'open'
      ? 'is-spinning'
      : phase === 'settled' && settledSide === 'heads'
        ? 'is-landed-uee'
        : phase === 'settled' && settledSide === 'tails'
          ? 'is-landed-vanduul'
          : 'is-idle';

  const statusText =
    phase === 'open'
      ? t('coin.stageSpinning')
      : phase === 'settled' && settledSide === 'heads'
        ? t('coin.stageWonUee')
        : phase === 'settled' && settledSide === 'tails'
          ? t('coin.stageWonVanduul')
          : phase === 'settled'
            ? t('coin.stageTie')
            : t('coin.stageStandby');

  return (
    <div className="suit-coin-clash">
      <div className="suit-coin-arena">
        <div className={`suit-coin-side is-uee${settledSide === 'heads' ? ' is-winner' : ''}`}>
          <div className="suit-coin-faction-head">
            <img src={ueeEmblemUrl} alt="" className="suit-coin-emblem" aria-hidden />
            <span className="suit-title">UEE (!cara)</span>
          </div>
          <span className="suit-num suit-coin-pct">{ueePct}%</span>
          <span className="suit-hint suit-num">{t('coin.votesCount', { count: ueeVotes })}</span>
        </div>

        <div className="suit-coin-medallion-wrap" aria-label={statusText}>
          <div className={`suit-coin-medallion ${coinMotionClass}`}>
            <div className="suit-coin-face is-front">
              <img src={ueeEmblemUrl} alt="UEE" className="suit-coin-face-img" />
              <span className="suit-coin-face-tag">UEE</span>
            </div>
            <div className="suit-coin-face is-back">
              <img src={vanduulEmblemUrl} alt="Vanduul" className="suit-coin-face-img" />
              <span className="suit-coin-face-tag">VANDUUL</span>
            </div>
          </div>
          <span className="suit-coin-medallion-caption suit-num">{statusText}</span>
        </div>

        <div className={`suit-coin-side is-vanduul${settledSide === 'tails' ? ' is-winner' : ''}`}>
          <div className="suit-coin-faction-head">
            <img src={vanduulEmblemUrl} alt="" className="suit-coin-emblem" aria-hidden />
            <span className="suit-title">VANDUUL (!cruz)</span>
          </div>
          <span className="suit-num suit-coin-pct">{vanduulPct}%</span>
          <span className="suit-hint suit-num">
            {t('coin.votesCount', { count: vanduulVotes })}
          </span>
        </div>
      </div>

      <div className="suit-coin-bar suit-coin-bar-glow" aria-hidden>
        <div className="suit-coin-bar-uee" style={{ width: `${ueePct}%` }} />
        <span className="suit-coin-bar-mid" />
      </div>
    </div>
  );
}
