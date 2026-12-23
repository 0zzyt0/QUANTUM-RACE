import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  UserCheck,
} from 'lucide-react';
import {
  EmptyState,
  StatusBadge,
  SuitButton,
  SuitModal,
  formatTelemetryNumber,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { economyIpc, type BlockedViewer, type ViewerPage } from '../ipc';
import {
  VIEWER_PAGE_SIZE,
  clampPage,
  directoryErrorKey,
  normalizeBlockLogin,
  normalizeSearch,
  pageCount,
} from './viewerDirectoryModels';

interface PendingBlock {
  login: string;
  twitchUserId: string | null;
  blocked: boolean;
}

/**
 * Viewer list and editable blacklist (SQP-064), read from and written to
 * SQLite through `economyIpc`. Every block or unblock is confirmed and audited
 * by the backend.
 */
export function ViewerDirectoryPanel() {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';
  const fmt = (n: number) => formatTelemetryNumber(n, locale);

  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<ViewerPage | null>(null);
  const [blacklist, setBlacklist] = useState<BlockedViewer[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [addLogin, setAddLogin] = useState('');
  const [pending, setPending] = useState<PendingBlock | null>(null);
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);

  const load = useCallback((text: string, index: number) => {
    setLoading(true);
    return Promise.all([
      economyIpc.listViewers(text, VIEWER_PAGE_SIZE, index * VIEWER_PAGE_SIZE),
      economyIpc.getBlacklist(),
    ])
      .then(([viewers, blocked]) => {
        if (!mountedRef.current) return;
        setData(viewers);
        setBlacklist(blocked);
        setErrorKey(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        const mapped = directoryErrorKey(err);
        setErrorKey(mapped.key);
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load(search, page);
    return () => {
      mountedRef.current = false;
    };
  }, [load, search, page]);

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(0);
    setSearch(normalizeSearch(query));
  };

  const handleAdd = (e: FormEvent) => {
    e.preventDefault();
    const login = normalizeBlockLogin(addLogin);
    if (!login) {
      setErrorKey('directory.errors.invalid');
      return;
    }
    setErrorKey(null);
    setPending({ login, twitchUserId: null, blocked: true });
  };

  const confirm = () => {
    if (!pending) return;
    setBusy(true);
    economyIpc
      .setBlocked(pending.login, pending.twitchUserId, pending.blocked)
      .then((list) => {
        if (!mountedRef.current) return;
        setBlacklist(list);
        setAddLogin('');
        setPending(null);
        void load(search, page);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setErrorKey(directoryErrorKey(err).key);
        setPending(null);
      })
      .finally(() => {
        if (mountedRef.current) setBusy(false);
      });
  };

  const total = data?.total ?? 0;
  const pages = pageCount(total);

  return (
    <div className="suit-directory">
      <form className="suit-search-bar" onSubmit={handleSearch}>
        <div className="suit-input-wrap">
          <Search size={15} className="suit-input-icon" aria-hidden />
          <input
            type="text"
            className="suit-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('directory.searchPlaceholder')}
            aria-label={t('directory.searchLabel')}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <SuitButton type="submit" variant="primary" disabled={loading}>
          {t('directory.searchAction')}
        </SuitButton>
        <SuitButton onClick={() => void load(search, page)} disabled={loading}>
          <RefreshCw size={14} aria-hidden />
          {t('directory.refresh')}
        </SuitButton>
      </form>

      {errorKey && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{t(errorKey)}</span>
        </div>
      )}

      {data && data.rows.length === 0 ? (
        <EmptyState icon={Search} title={t('directory.empty')} description="" />
      ) : (
        <ul className="suit-directory-list" aria-label={t('directory.listLabel')}>
          {data?.rows.map((row) => (
            <li key={row.userId} className="suit-directory-row">
              <div className="suit-directory-who">
                <span className="suit-directory-name">{row.displayName}</span>
                <span className="suit-num suit-viewer-login">@{row.login}</span>
              </div>
              <span className="suit-num">{fmt(row.qc)} QC</span>
              <span className="suit-num">
                {fmt(row.tickets)} {t('home.tickets')}
              </span>
              <div className="suit-viewer-badges">
                {!row.isFollower && (
                  <StatusBadge status="standby">{t('viewers.notFollower')}</StatusBadge>
                )}
                {row.quarantined && (
                  <StatusBadge status="error">{t('viewers.quarantined')}</StatusBadge>
                )}
                {row.blacklisted && (
                  <StatusBadge status="warning">{t('viewers.blacklisted')}</StatusBadge>
                )}
              </div>
              <SuitButton
                variant={row.blacklisted ? 'primary' : 'danger'}
                disabled={busy}
                onClick={() =>
                  setPending({
                    login: row.login,
                    twitchUserId: row.twitchUserId,
                    blocked: !row.blacklisted,
                  })
                }
              >
                {row.blacklisted ? (
                  <UserCheck size={14} aria-hidden />
                ) : (
                  <Ban size={14} aria-hidden />
                )}
                {row.blacklisted ? t('directory.unblock') : t('directory.block')}
              </SuitButton>
            </li>
          ))}
        </ul>
      )}

      <div className="suit-directory-pager">
        <SuitButton
          onClick={() => setPage((p) => clampPage(p - 1, total))}
          disabled={loading || page === 0}
          aria-label={t('directory.prev')}
        >
          <ChevronLeft size={14} aria-hidden />
        </SuitButton>
        <span className="suit-num">
          {t('directory.page', { page: page + 1, pages, total: fmt(total) })}
        </span>
        <SuitButton
          onClick={() => setPage((p) => clampPage(p + 1, total))}
          disabled={loading || page + 1 >= pages}
          aria-label={t('directory.next')}
        >
          <ChevronRight size={14} aria-hidden />
        </SuitButton>
      </div>

      <div className="suit-directory-blacklist">
        <span className="suit-field-label">
          {t('directory.blacklistTitle', { count: blacklist?.length ?? 0 })}
        </span>
        <span className="suit-hint">{t('directory.blacklistHint')}</span>
        <form className="suit-search-bar" onSubmit={handleAdd}>
          <input
            type="text"
            className="suit-input suit-num"
            value={addLogin}
            onChange={(e) => setAddLogin(e.target.value)}
            placeholder={t('directory.addPlaceholder')}
            aria-label={t('directory.addLabel')}
            autoComplete="off"
            spellCheck={false}
          />
          <SuitButton type="submit" variant="danger" disabled={busy || addLogin.trim() === ''}>
            <Ban size={14} aria-hidden />
            {t('directory.block')}
          </SuitButton>
        </form>
        <ul className="suit-directory-list">
          {blacklist?.map((entry) => (
            <li key={`${entry.twitchUserId ?? ''}:${entry.login}`} className="suit-directory-row">
              <div className="suit-directory-who">
                <span className="suit-num">@{entry.login}</span>
                <span className="suit-hint">
                  {entry.twitchUserId
                    ? t('directory.byId', { id: entry.twitchUserId })
                    : t('directory.byLogin')}
                </span>
              </div>
              <SuitButton
                variant="primary"
                disabled={busy}
                onClick={() =>
                  setPending({
                    login: entry.login,
                    twitchUserId: entry.twitchUserId,
                    blocked: false,
                  })
                }
              >
                <UserCheck size={14} aria-hidden />
                {t('directory.unblock')}
              </SuitButton>
            </li>
          ))}
        </ul>
      </div>

      <SuitModal
        open={pending !== null}
        title={
          pending?.blocked ? t('directory.confirmBlockTitle') : t('directory.confirmUnblockTitle')
        }
        code="AUDIT"
        tone={pending?.blocked ? 'crimson' : 'emerald'}
        onClose={() => !busy && setPending(null)}
      >
        {pending && (
          <>
            <p className="suit-panel-desc">
              {t(pending.blocked ? 'directory.confirmBlock' : 'directory.confirmUnblock', {
                login: pending.login,
              })}
            </p>
            <div className="suit-modal-footer">
              <SuitButton onClick={() => setPending(null)} disabled={busy}>
                {t('viewers.cancel')}
              </SuitButton>
              <SuitButton
                variant={pending.blocked ? 'danger' : 'primary'}
                disabled={busy}
                onClick={confirm}
              >
                {busy
                  ? t('viewers.saving')
                  : pending.blocked
                    ? t('directory.block')
                    : t('directory.unblock')}
              </SuitButton>
            </div>
          </>
        )}
      </SuitModal>
    </div>
  );
}
