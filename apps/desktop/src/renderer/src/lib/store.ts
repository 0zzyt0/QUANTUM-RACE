import { create } from 'zustand';

/**
 * QR-049 (owner 2026-12-08): nine sections in five groups. Merged modules are
 * tabs inside their section (see `nav.ts`).
 */
export type Route =
  | 'commandCenter'
  | 'giveaway'
  | 'coin'
  | 'race'
  | 'quiz'
  | 'pilots'
  | 'subRewards'
  | 'settings'
  | 'backup';

export type Motion = 'full' | 'reduced';
export type Theme = 'dark' | 'light';

interface Toast {
  id: number;
  kind: 'ok' | 'error';
  text: string;
}

interface UiState {
  route: Route;
  /** Selected inner tab per section (kept while switching sections). */
  tabs: Partial<Record<Route, string>>;
  collapsed: boolean;
  motion: Motion;
  theme: Theme;
  mode: 'production' | 'demo';
  version: string;
  refreshKey: number;
  toasts: Toast[];
  go(route: Route, tab?: string): void;
  setTab(route: Route, tab: string): void;
  toggleCollapsed(): void;
  setMotion(m: Motion): void;
  setTheme(theme: Theme): void;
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

function savedTheme(): Theme {
  try {
    return localStorage.getItem('qr.theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

let toastId = 0;

export const useUi = create<UiState>((set) => ({
  route: 'commandCenter',
  tabs: {},
  collapsed: false,
  motion: savedMotion(),
  theme: savedTheme(),
  mode: 'production',
  version: '',
  refreshKey: 0,
  toasts: [],
  go: (route, tab) => set((s) => ({ route, tabs: tab ? { ...s.tabs, [route]: tab } : s.tabs })),
  setTab: (route, tab) => set((s) => ({ tabs: { ...s.tabs, [route]: tab } })),
  toggleCollapsed: () => set((s) => ({ collapsed: !s.collapsed })),
  setMotion: (motion) => {
    try {
      localStorage.setItem('qr.motion', motion);
    } catch {
      /* ignore */
    }
    set({ motion });
  },
  setTheme: (theme) => {
    try {
      localStorage.setItem('qr.theme', theme);
    } catch {
      /* ignore */
    }
    set({ theme });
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
