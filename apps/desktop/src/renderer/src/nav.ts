/**
 * QR-049 (owner decision 2026-12-08): the sidebar is grouped and the former
 * 21 modules are merged into nine sections. Merged modules live as tabs:
 *
 * - Sorteo Mensual: Sorteo · Quantum Points · Tickets · Calendario · Historial
 * - Pilotos: Espectadores · Clasificaciones · Hangar de Naves
 * - Recompensas de Sub: subs and gifted subs together
 * - Ajustes y Conexiones: General · Twitch · Overlays de OBS · NOVA AI
 * - Copias de seguridad y Auditoría
 *
 * «Verificación de Justicia» was removed from the app and from development.
 */
import {
  CalendarClock,
  Coins,
  DatabaseBackup,
  Gauge,
  HelpCircle,
  Rocket,
  Settings,
  Star,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { Route } from './lib/store';

export interface NavItem {
  route: Route;
  icon: LucideIcon;
  /** Roadmap phase in which the module ships; undefined = available now. */
  phase?: number;
}

export interface NavGroup {
  /** Locale key under `nav.groups`. */
  group: 'home' | 'giveaway' | 'games' | 'community' | 'system';
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  { group: 'home', items: [{ route: 'commandCenter', icon: Gauge }] },
  { group: 'giveaway', items: [{ route: 'giveaway', icon: CalendarClock }] },
  {
    group: 'games',
    items: [
      { route: 'coin', icon: Coins },
      { route: 'race', icon: Rocket },
      { route: 'quiz', icon: HelpCircle, phase: 7 },
    ],
  },
  {
    group: 'community',
    items: [
      { route: 'pilots', icon: Users },
      { route: 'subRewards', icon: Star, phase: 4 },
    ],
  },
  {
    group: 'system',
    items: [
      { route: 'settings', icon: Settings },
      { route: 'backup', icon: DatabaseBackup },
    ],
  },
];

export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
