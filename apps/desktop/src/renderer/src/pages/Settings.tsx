import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Save } from 'lucide-react';
import { Panel } from '../components/Panel';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';
import { setLanguage, LANGUAGES, type Language } from '../i18n';
import type { EconomyConfig } from '@quantum-race/shared/config';

import { WalletTransition } from './giveaway/WalletTransition';

export function Settings() {
  const { t, i18n } = useTranslation();
  const act = useAction();
  const { motion, setMotion, theme, setTheme, mode, setMode } = useUi();
  const { data: wallet } = useApi<{ active: boolean }>('wallet.status');
  const { data: cfg } = useApi<EconomyConfig>('config.get');
  const [draft, setDraft] = useState<EconomyConfig | null>(null);

  useEffect(() => {
    if (cfg) setDraft(structuredClone(cfg));
  }, [cfg]);

  const patch = (fn: (c: EconomyConfig) => void) =>
    setDraft((d) => {
      if (!d) return d;
      const c = structuredClone(d);
      fn(c);
      return c;
    });

  const intVal = (v: string, min = 0) => Math.max(min, Math.floor(Number(v) || 0));

  return (
    <div className="grid grid-cols-12 gap-5">
      <Panel className="col-span-4" title={t('settings.title')}>
        <label className="block text-[12px] text-ink-dim">
          {t('settings.language')}
          <select
            className="qr-input mt-1"
            value={i18n.language}
            onChange={(e) => setLanguage(e.target.value as Language)}
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l === 'es' ? 'Español' : 'English'}
              </option>
            ))}
          </select>
        </label>
        <label className="mt-4 block text-[12px] text-ink-dim">
          {t('settings.theme')}
          <select
            className="qr-input mt-1"
            value={theme}
            onChange={(e) => setTheme(e.target.value === 'light' ? 'light' : 'dark')}
          >
            <option value="dark">{t('settings.themeDark')}</option>
            <option value="light">{t('settings.themeLight')}</option>
          </select>
        </label>
        <label className="mt-4 block text-[12px] text-ink-dim">
          {t('settings.motion')}
          <select
            className="qr-input mt-1"
            value={motion}
            onChange={(e) => setMotion(e.target.value as 'full' | 'reduced')}
          >
            <option value="full">{t('settings.motionFull')}</option>
            <option value="reduced">{t('settings.motionReduced')}</option>
          </select>
        </label>
        <label className="mt-4 block text-[12px] text-ink-dim">
          {t('settings.dataMode')}
          <select
            className="qr-input mt-1"
            value={mode}
            onChange={async (e) => {
              const r = await act<{ mode: 'production' | 'demo' }>('app.setMode', {
                mode: e.target.value as 'production' | 'demo',
              });
              if (r) setMode(r.mode);
            }}
          >
            <option value="production">{t('status.mode.production')}</option>
            <option value="demo">{t('status.mode.demo')}</option>
          </select>
          <span className="mt-1 block text-[11.5px] text-ink-faint">
            {t('settings.dataModeHelp')}
          </span>
        </label>
      </Panel>

      {draft && (
        <Panel className="col-span-8" title={t('settings.economy')} subtitle={`v${draft.version}`}>
          <div className="grid grid-cols-2 gap-4">
            <label className="text-[12px] text-ink-dim">
              {t('settings.ticketRate')}
              <input
                type="number"
                min={1}
                className="qr-input qr-num mt-1"
                value={draft.tickets.giveawayQpPerTicket}
                onChange={(e) =>
                  patch((c) => void (c.tickets.giveawayQpPerTicket = intVal(e.target.value, 1)))
                }
              />
            </label>
            <label className="text-[12px] text-ink-dim">
              {t('settings.maxTickets')}
              <input
                type="number"
                min={1}
                className="qr-input qr-num mt-1"
                value={draft.tickets.maxTicketsPerSeason ?? ''}
                onChange={(e) =>
                  patch(
                    (c) =>
                      void (c.tickets.maxTicketsPerSeason =
                        e.target.value === '' ? null : intVal(e.target.value, 1)),
                  )
                }
              />
            </label>
          </div>

          <div className="mt-6 rounded-lg border border-warn/40 bg-warn/6 p-4">
            <div className="flex items-center gap-2">
              <AlertTriangle size={18} className="text-warn" />
              <h3 className="qr-title text-[12px] font-bold text-warn">
                {t('settings.paidTitle')}
              </h3>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-dim">
              {t('settings.paidWarning')}
            </p>

            <label className="mt-4 flex items-center gap-3 text-[13px]">
              <input
                type="checkbox"
                checked={draft.tickets.unifiedQp === true}
                disabled={
                  (mode === 'demo' || wallet?.active === true) && cfg?.tickets.unifiedQp === true
                }
                onChange={(e) =>
                  patch((c) => {
                    c.tickets.unifiedQp = e.target.checked;
                    if (e.target.checked) c.tickets.loyaltyBonus.enabled = false;
                  })
                }
              />
              {t('settings.unifiedQp')}
            </label>
            <p className="text-[12px] text-ink-dim">{t('settings.unifiedQpHelp')}</p>
            {draft.tickets.unifiedQp !== true && (
              <>
                <label className="mt-4 flex items-center gap-3 text-[13px]">
                  <input
                    type="checkbox"
                    checked={draft.tickets.loyaltyBonus.enabled}
                    onChange={(e) =>
                      patch((c) => void (c.tickets.loyaltyBonus.enabled = e.target.checked))
                    }
                  />
                  {t('settings.loyaltyBonus')}
                </label>
                <div className="mt-2 grid grid-cols-2 gap-4 pl-7">
                  <label className="text-[12px] text-ink-dim">
                    {t('settings.loyaltyRate')}
                    <input
                      type="number"
                      min={1}
                      className="qr-input qr-num mt-1"
                      value={draft.tickets.loyaltyBonus.loyaltyQpPerTicket}
                      onChange={(e) =>
                        patch(
                          (c) =>
                            void (c.tickets.loyaltyBonus.loyaltyQpPerTicket = intVal(
                              e.target.value,
                              1,
                            )),
                        )
                      }
                    />
                  </label>
                  <label className="text-[12px] text-ink-dim">
                    {t('settings.loyaltyCap')}
                    <input
                      type="number"
                      min={0}
                      className="qr-input qr-num mt-1"
                      value={draft.tickets.loyaltyBonus.maxBonusTicketsPerSeason}
                      onChange={(e) =>
                        patch(
                          (c) =>
                            void (c.tickets.loyaltyBonus.maxBonusTicketsPerSeason = intVal(
                              e.target.value,
                            )),
                        )
                      }
                    />
                  </label>
                </div>
              </>
            )}

            <label className="mt-4 flex items-center gap-3 text-[13px]">
              <input
                type="checkbox"
                checked={draft.quiz.subscriberShieldEnabled}
                onChange={(e) =>
                  patch((c) => void (c.quiz.subscriberShieldEnabled = e.target.checked))
                }
              />
              {t('settings.shield')}
            </label>
          </div>

          <div className="mt-5 flex justify-end">
            <button
              type="button"
              className="qr-btn"
              onClick={async () => {
                // The main process shows the before → after changes in a native
                // dialog and asks for confirmation (QR-031).
                await act<EconomyConfig>('config.save', { config: draft }, (c) =>
                  t('settings.saved', { version: c.version }),
                );
              }}
            >
              <Save size={16} /> {t('settings.save')}
            </button>
          </div>
        </Panel>
      )}
      {mode === 'production' && wallet && (
        <WalletTransition
          active={wallet.active}
          dirty={JSON.stringify(draft) !== JSON.stringify(cfg)}
        />
      )}
    </div>
  );
}
