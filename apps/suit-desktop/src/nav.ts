import {
  Binary,
  BrainCircuit,
  Coins,
  Gem,
  Gift,
  House,
  Landmark,
  MonitorPlay,
  Rocket,
  Settings,
  type LucideIcon,
} from 'lucide-react';

export type Route =
  | 'home'
  | 'coin'
  | 'quiz'
  | 'race'
  | 'mining'
  | 'datahack'
  | 'giveaway'
  | 'bank'
  | 'obs'
  | 'settings';

export interface NavItem {
  route: Route;
  icon: LucideIcon;
}

/** Labeled cockpit tabs: Home · minigames · Giveaway & Bank · OBS · Settings. Groups get a divider. */
export const NAV: NavItem[][] = [
  [{ route: 'home', icon: House }],
  [
    { route: 'coin', icon: Coins },
    { route: 'quiz', icon: BrainCircuit },
    { route: 'race', icon: Rocket },
    { route: 'mining', icon: Gem },
    { route: 'datahack', icon: Binary },
  ],
  [
    { route: 'giveaway', icon: Gift },
    { route: 'bank', icon: Landmark },
  ],
  [
    { route: 'obs', icon: MonitorPlay },
    { route: 'settings', icon: Settings },
  ],
];

export type DockPosition = 'bottom' | 'left' | 'right';

export function loadDockPosition(): DockPosition {
  try {
    const v = localStorage.getItem('suit.dock');
    if (v === 'bottom' || v === 'left' || v === 'right') return v;
  } catch {
    /* storage unavailable */
  }
  return 'bottom';
}

export function saveDockPosition(p: DockPosition) {
  try {
    localStorage.setItem('suit.dock', p);
  } catch {
    /* storage unavailable */
  }
}
