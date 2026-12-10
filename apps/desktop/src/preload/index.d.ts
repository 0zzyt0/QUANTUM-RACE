import type { QuantumApi } from '../shared/ipc';

declare global {
  interface Window {
    quantum: QuantumApi;
  }
}

export {};
