import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Ban, Gift, Info, Lock, Ticket, Trophy, Users } from 'lucide-react';
import {
  EmptyState,
  StatusBadge,
  SuitButton,
  SuitModal,
  TelemetryStat,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import {
  createGiveawayPreviewScenario,
  giveawayBadgeKind,
  type GiveawayScenarioId,
} from './arcadeGiveawayModels';

const SCENARIOS: readonly GiveawayScenarioId[] = [
  'idle',
  'open_monthly',
  'open_public',
  'locked',
  'revealed',
  'cancelled',
  'error',
];

/**
 * Active Giveaway operator widget mounted in Home `GWAY-03` (SQP-021).
 *
 * Strictly deterministic rehearsal/preview mode until Claude lands
 * `suit-giveaway` Rust engine & IPC. Never runs real draws or modifies tickets.
 */
export function GiveawayControlPanel() {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';
  const [scenario, setScenario] = useState<GiveawayScenarioId>('idle');
  const [cancelOpen, setCancelOpen] = useState(false);

  const state = useMemo(() => createGiveawayPreviewScenario(scenario), [scenario]);
  const canCancel = state.status === 'open' || state.status === 'locked';

  return (
    <div className="suit-arcade-console">
      <div className="suit-giveaway-head">
        <div className="suit-comms-badges">
          <StatusBadge status="info">{t('arcade.previewBadge')}</StatusBadge>
          <StatusBadge
            status={giveawayBadgeKind(state.status)}
            showLed
            pulse={state.status === 'open'}
          >
            {t(`giveaway.status.${state.status}`)}
          </StatusBadge>
          {state.status !== 'idle' && state.status !== 'error' && (
            <StatusBadge status={state.kind === 'public' ? 'online' : 'info'}>
              {t(`giveaway.kind.${state.kind}`)}
            </StatusBadge>
          )}
        </div>
        {canCancel && (
          <SuitButton variant="danger" onClick={() => setCancelOpen(true)}>
            <Ban size={13} aria-hidden />
            {t('arcade.cancelSession')}
          </SuitButton>
        )}
      </div>

      <div className="suit-arcade-scenarios" role="group" aria-label={t('arcade.scenarios')}>
        {SCENARIOS.map((id) => (
          <SuitButton key={id} active={scenario === id} onClick={() => setScenario(id)}>
            {t(`giveaway.scenarios.${id}`)}
          </SuitButton>
        ))}
      </div>

      {state.errorKey && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={14} aria-hidden />
          <span>{t(state.errorKey)}</span>
        </div>
      )}

      {state.status === 'cancelled' && (
        <div className="suit-inline-alert is-warn" role="status">
          <Ban size={14} aria-hidden />
          <span>{t('giveaway.cancelledRefundNotice')}</span>
        </div>
      )}

      {state.status === 'idle' ? (
        <EmptyState
          icon={Gift}
          title={t('home.noGiveaway')}
          description={t('home.giveawayStandby')}
        />
      ) : (
        state.status !== 'error' &&
        state.status !== 'cancelled' && (
          <div className="suit-giveaway-card">
            <p className="suit-title suit-giveaway-prize">{state.prizeTitle}</p>
            <p className="suit-hint suit-giveaway-policy">
              <Info size={13} aria-hidden />{' '}
              {t(state.kind === 'public' ? 'giveaway.policyPublic' : 'giveaway.policyMonthly')}
            </p>

            <div className="suit-stats">
              <TelemetryStat
                label={t('giveaway.stats.participants')}
                value={state.participantCount}
                locale={locale}
                icon={Users}
                tone="cyan"
              />
              <TelemetryStat
                label={t('giveaway.stats.totalWeight')}
                value={state.totalWeight}
                locale={locale}
                icon={Ticket}
                tone="amber"
              />
              <TelemetryStat
                label={t('giveaway.stats.ticketsSpent')}
                value={state.ticketsSpent}
                locale={locale}
                icon={Gift}
                tone="violet"
              />
            </div>

            {state.entries.length > 0 && (
              <div className="suit-arcade-chips">
                {state.entries.map((entry) => (
                  <span key={entry.displayName} className="suit-cmd-chip suit-num">
                    {entry.displayName} · ×{entry.weight}
                    {!entry.isFollower ? ` (${t('viewers.notFollower')})` : ''}
                  </span>
                ))}
              </div>
            )}

            {state.status !== 'revealed' ? (
              <div className="suit-arcade-secret-row">
                <Lock size={14} aria-hidden />
                <span>{t('giveaway.hiddenWinnerNotice')}</span>
              </div>
            ) : (
              state.winnerDisplayName && (
                <div className="suit-arcade-winners" role="status">
                  <div className="suit-arcade-winners-head">
                    <Trophy size={16} aria-hidden />
                    <span className="suit-title">
                      {t('giveaway.winnerBanner', {
                        winner: state.winnerDisplayName,
                        weight: state.winnerWeight ?? 1,
                      })}
                    </span>
                  </div>
                </div>
              )
            )}
          </div>
        )
      )}

      <SuitModal
        open={cancelOpen}
        title={t('giveaway.cancelModalTitle')}
        code="GWAY-ABORT"
        tone="crimson"
        onClose={() => setCancelOpen(false)}
        footer={
          <>
            <SuitButton onClick={() => setCancelOpen(false)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              onClick={() => {
                setCancelOpen(false);
                setScenario('cancelled');
              }}
            >
              <Ban size={14} aria-hidden />
              {t('arcade.confirmCancelSession')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">
          {t(state.kind === 'public' ? 'giveaway.cancelPublicDesc' : 'giveaway.cancelMonthlyDesc')}
        </p>
      </SuitModal>
    </div>
  );
}
