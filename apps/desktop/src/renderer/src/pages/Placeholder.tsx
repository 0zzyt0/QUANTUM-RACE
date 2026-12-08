import { useTranslation } from 'react-i18next';
import { Construction } from 'lucide-react';
import { Panel } from '../components/Panel';

/** A module that is not built yet. `titleKey` is any locale key (QR-049: also inner tabs). */
export function Placeholder({ titleKey, phase }: { titleKey: string; phase: number }) {
  const { t } = useTranslation();
  return (
    <Panel className="mx-auto mt-16 max-w-xl text-center">
      <Construction className="mx-auto text-warn" size={40} />
      <h2 className="qr-title mt-4 text-[16px] font-bold">{t(titleKey)}</h2>
      <p className="qr-num mt-1 text-[12px] text-warn">
        {t('app.phase', { n: phase })} · {t('app.comingSoon')}
      </p>
      <p className="mt-4 text-[13.5px] text-ink-dim">{t('placeholder.body', { phase })}</p>
    </Panel>
  );
}
