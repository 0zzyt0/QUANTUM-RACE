/** QR-049: «Pilotos» — viewer database, leaderboards and ship hangar in one section. */
import { useTranslation } from 'react-i18next';
import { ListOrdered, Users, Warehouse } from 'lucide-react';
import { TabBar, useSectionTab, type TabDef } from '../../components/TabBar';
import { Viewers } from '../Viewers';
import { Placeholder } from '../Placeholder';
import { Leaderboards } from '../Leaderboards';

const KEYS = ['viewers', 'leaderboards', 'hangar'] as const;
type Key = (typeof KEYS)[number];

export function Pilots() {
  const { t } = useTranslation();
  const tab = useSectionTab<Key>('pilots', KEYS);
  const tabs: Array<TabDef<Key>> = [
    { key: 'viewers', label: t('tabs.viewers'), icon: Users },
    { key: 'leaderboards', label: t('tabs.leaderboards'), icon: ListOrdered },
    { key: 'hangar', label: t('tabs.hangar'), icon: Warehouse, phase: 5 },
  ];
  return (
    <div className="grid gap-5">
      <TabBar route="pilots" tabs={tabs} active={tab} />
      {tab === 'viewers' && <Viewers />}
      {tab === 'leaderboards' && <Leaderboards />}
      {tab === 'hangar' && <Placeholder titleKey="tabs.hangar" phase={5} />}
    </div>
  );
}
