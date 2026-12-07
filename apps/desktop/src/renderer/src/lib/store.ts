import { create } from 'zustand';

export type Route =
  | 'commandCenter'
  | 'twitch'
  | 'viewers'
  | 'quantumPoints'
  | 'tickets'
  | 'subRewards'
  | 'giftRewards'
  | 'coin'
  | 'quiz'
  | 'giveaway'
  | 'raceDirector'
  | 'hangar'
  | 'prizes'
  | 'leaderboards'
  | 'overlays'
  | 'nova'
  | 'fairness'
  | 'statistics'
  | 'audit'
  | 'backup'
  | 'settings';

export type Motion = 'full' | 'reduced';

interface Toast {
  id: number;
  kind: 'ok' | 'error';
  text: string;
}

interface UiState {
  route: Route;
  collapsed: boolean;
  motion: Motion;
  mode: 'production' | 'demo';
  version: string;
  refreshKey: number;
  toasts: Toast[];
  go(route: Route): void;
  toggleCollapsed(): void;
  setMotion(m: Motion): void;
  setMode(m: 'production' | 'demo'): void;
  setVersion(v: string): void;
  refresh(): void;
  toast(kind: Toast['kind'], text: string): void;
  dismiss(id: number): void;
}

function savedMotion(): Motion {
  try {
    return localStorage.getItem('qr.motion') === 'reduced' ? 'reduced' : 'full';
  } catch {
    return 'full';
  }
}

let toastId = 0;

export const useUi = create<UiState>((set) => ({
  route: 'commandCenter',
  collapsed: false,
  motion: savedMotion(),
  mode: 'production',
  version: '',
  refreshKey: 0,
  toasts: [],
  go: (route) => set({ route }),
  toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
  setMotion: (motion) => {
    try {
      localStorage.setItem('qr.motion', motion);
    } catch {
      /* ignore */
    }
    set({ motion });
  },
  setMode: (mode) => set({ mode }),
  setVersion: (version) => set({ version }),
  refresh: () => set((s) => ({ refreshKey: s.refreshKey + 1 })),
  toast: (kind, text) => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 4500);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
