/** QR-049: «Ajustes y Conexiones» — general settings plus Twitch, OBS and NOVA AI. */
import { useTranslation } from 'react-i18next';
import {
  Bot,
  MessageSquare,
  MonitorPlay,
  Settings as SettingsIcon,
  Tv,
  Volume2,
} from 'lucide-react';
import { TabBar, useSectionTab, type TabDef } from '../../components/TabBar';
import { Settings } from '../Settings';
import { Twitch } from '../Twitch';
import { Overlays } from '../Overlays';
import { Nova } from '../Nova';
import { Commands } from '../Commands';
import { AudioSettings } from '../AudioSettings';

const KEYS = ['general', 'twitch', 'commands', 'overlays', 'nova', 'audio'] as const;
type Key = (typeof KEYS)[number];

export function SettingsHub() {
  const { t } = useTranslation();
  const tab = useSectionTab<Key>('settings', KEYS);
  const tabs: Array<TabDef<Key>> = [
    { key: 'general', label: t('tabs.general'), icon: SettingsIcon },
    { key: 'twitch', label: t('tabs.twitch'), icon: Tv },
    { key: 'commands', label: t('commands.title'), icon: MessageSquare },
    { key: 'overlays', label: t('tabs.overlays'), icon: MonitorPlay },
    { key: 'nova', label: t('tabs.nova'), icon: Bot },
    { key: 'audio', label: t('audio.tab'), icon: Volume2 },
  ];
  return (
    <div className="grid gap-5">
      <TabBar route="settings" tabs={tabs} active={tab} />
      {tab === 'general' && <Settings />}
      {tab === 'twitch' && <Twitch />}
      {tab === 'commands' && <Commands />}
      {tab === 'overlays' && <Overlays />}
      {tab === 'nova' && <Nova />}
      {tab === 'audio' && <AudioSettings />}
    </div>
  );
}
