import {
  Gauge,
  Tv,
  Coins,
  Users,
  Atom,
  Ticket,
  Star,
  Gift,
  HelpCircle,
  CalendarClock,
  Rocket,
  Warehouse,
  Trophy,
  ListOrdered,
  MonitorPlay,
  Bot,
  ShieldCheck,
  BarChart3,
  ScrollText,
  DatabaseBackup,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import type { Route } from './lib/store';

export interface NavItem {
  route: Route;
  icon: LucideIcon;
  /** Roadmap phase in which the module ships; undefined = available now. */
  phase?: number;
}

export const NAV: NavItem[] = [
  { route: 'commandCenter', icon: Gauge },
  { route: 'twitch', icon: Tv },
  { route: 'viewers', icon: Users },
  { route: 'quantumPoints', icon: Atom },
  { route: 'tickets', icon: Ticket },
  { route: 'subRewards', icon: Star, phase: 4 },
  { route: 'giftRewards', icon: Gift, phase: 4 },
  { route: 'coin', icon: Coins },
  { route: 'quiz', icon: HelpCircle, phase: 7 },
  { route: 'giveaway', icon: CalendarClock },
  { route: 'raceDirector', icon: Rocket },
  { route: 'hangar', icon: Warehouse, phase: 5 },
  { route: 'prizes', icon: Trophy, phase: 3 },
  { route: 'leaderboards', icon: ListOrdered, phase: 6 },
  { route: 'overlays', icon: MonitorPlay },
  { route: 'nova', icon: Bot },
  { route: 'fairness', icon: ShieldCheck, phase: 3 },
  { route: 'statistics', icon: BarChart3, phase: 8 },
  { route: 'audit', icon: ScrollText },
  { route: 'backup', icon: DatabaseBackup, phase: 8 },
  { route: 'settings', icon: Settings },
];
