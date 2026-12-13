/** QR-049: «Pilotos» — viewer database, leaderboards and ship hangar in one section. */
import { useTranslation } from 'react-i18next';
import { Ban, ListOrdered, Users, Warehouse } from 'lucide-react';
import { TabBar, useSectionTab, type TabDef } from '../../components/TabBar';
import { Blacklist } from '../Blacklist';
import { Viewers } from '../Viewers';
import { Leaderboards } from '../Leaderboards';
import { Hangar } from '../Hangar';

const KEYS = ['viewers', 'blacklist', 'leaderboards', 'hangar'] as const;
type Key = (typeof KEYS)[number];

export function Pilots() {
  const { t } = useTranslation();
  const tab = useSectionTab<Key>('pilots', KEYS);
  const tabs: Array<TabDef<Key>> = [
    { key: 'viewers', label: t('tabs.viewers'), icon: Users },
    { key: 'blacklist', label: t('blacklist.title'), icon: Ban },
    { key: 'leaderboards', label: t('tabs.leaderboards'), icon: ListOrdered },
    { key: 'hangar', label: t('tabs.hangar'), icon: Warehouse },
  ];
  return (
    <div className="grid gap-5">
      <TabBar route="pilots" tabs={tabs} active={tab} />
      {tab === 'viewers' && <Viewers />}
      {tab === 'blacklist' && <Blacklist />}
      {tab === 'leaderboards' && <Leaderboards />}
      {tab === 'hangar' && <Hangar />}
    </div>
  );
}
