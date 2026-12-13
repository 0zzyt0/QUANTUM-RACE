import { useTranslation } from 'react-i18next';

export function Logo({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 flex-col items-center justify-center py-2">
      <img
        src="./quantum-play.png"
        width={512}
        height={512}
        className={collapsed ? 'size-[50px]' : 'qp-emblem'}
        alt={t('app.title')}
        draggable={false}
      />
      {!collapsed && (
        <div className="text-[11px] tracking-wide text-ink-dim">{t('app.subtitle')}</div>
      )}
    </div>
  );
}
