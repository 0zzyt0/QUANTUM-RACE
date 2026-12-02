/**
 * Minimal, sandbox-compatible preload bridge. Exposes exactly ONE function to the
 * renderer. The main process validates the method name against an allow-list and
 * every payload with Zod. No Node.js APIs leak into the renderer.
 */
import { contextBridge, ipcRenderer } from 'electron';

const IPC_CHANNEL = 'qr:invoke';

contextBridge.exposeInMainWorld('quantum', {
  invoke: (method: string, payload?: unknown) => {
    if (typeof method !== 'string' || method.length > 64) {
      return Promise.resolve({
        ok: false,
        error: { code: 'INVALID_ARGUMENT', message: 'bad method' },
      });
    }
    return ipcRenderer.invoke(IPC_CHANNEL, method, payload ?? {});
  },
});
