import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IpcMethod, IpcRequest } from '../../../shared/ipc';
import { api, ApiError } from './api';
import { useUi } from './store';

/** Load data from the main process; reloads when `refreshKey` changes. */
export function useApi<T>(
  method: IpcMethod,
  payload?: IpcRequest<typeof method>,
  opts: { pollMs?: number } = {},
) {
  const refreshKey = useUi((s) => s.refreshKey);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(payload ?? {});

  const load = useCallback(() => {
    api<T>(method, payload)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? e.code : 'INTERNAL'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, key]);

  useEffect(load, [load, refreshKey]);
  useEffect(() => {
    if (!opts.pollMs) return;
    const id = setInterval(load, opts.pollMs);
    return () => clearInterval(id);
  }, [load, opts.pollMs]);
  return { data, error, reload: load };
}

/** Run a mutation, toast the result, and refresh every view. */
export function useAction() {
  const { t } = useTranslation();
  const toast = useUi((s) => s.toast);
  const refresh = useUi((s) => s.refresh);
  return useCallback(
    async <T>(
      method: IpcMethod,
      payload: IpcRequest<typeof method>,
      okText?: (r: T) => string,
    ): Promise<T | null> => {
      try {
        const r = await api<T>(method, payload);
        if (okText) toast('ok', okText(r));
        refresh();
        return r;
      } catch (e) {
        const code = e instanceof ApiError ? e.code : 'INTERNAL';
        const msg =
          e instanceof ApiError && e.message === 'PAID_ADVANTAGE_MID_SEASON'
            ? t('settings.paidMidSeason')
            : e instanceof ApiError && e.message === 'PAID_ADVANTAGE_FROZEN'
              ? t('settings.paidFrozen')
              : e instanceof ApiError && e.message === 'DRAW_CAP_FROZEN'
                ? t('settings.drawCapFrozen')
                : t(`errors.${code}`, { defaultValue: code });
        toast('error', msg);
        return null;
      }
    },
    [t, toast, refresh],
  );
}
