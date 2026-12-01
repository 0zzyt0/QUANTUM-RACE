import {
  Gauge,
  Tv,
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
  { route: 'twitch', icon: Tv, phase: 4 },
  { route: 'viewers', icon: Users },
  { route: 'quantumPoints', icon: Atom },
  { route: 'tickets', icon: Ticket },
  { route: 'subRewards', icon: Star, phase: 4 },
  { route: 'giftRewards', icon: Gift, phase: 4 },
  { route: 'quiz', icon: HelpCircle, phase: 7 },
  { route: 'giveaway', icon: CalendarClock, phase: 3 },
  { route: 'raceDirector', icon: Rocket, phase: 5 },
  { route: 'hangar', icon: Warehouse, phase: 5 },
  { route: 'prizes', icon: Trophy, phase: 3 },
  { route: 'leaderboards', icon: ListOrdered, phase: 6 },
  { route: 'overlays', icon: MonitorPlay, phase: 6 },
  { route: 'nova', icon: Bot, phase: 7 },
  { route: 'fairness', icon: ShieldCheck, phase: 3 },
  { route: 'statistics', icon: BarChart3, phase: 8 },
  { route: 'audit', icon: ScrollText },
  { route: 'backup', icon: DatabaseBackup, phase: 8 },
  { route: 'settings', icon: Settings },
];
