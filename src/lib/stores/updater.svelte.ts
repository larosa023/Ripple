import { isTauri } from '../stremio/http';

export interface UpdateInfo {
  current: string;
  version: string;
  notes: string;
  pageUrl: string;
  downloadUrl: string;
}

type Status = 'idle' | 'checking' | 'available' | 'none' | 'installing' | 'error';

export const updater: {
  status: Status;
  info: UpdateInfo | null;
  error: string;
  dismissed: boolean;
  version: string;
  /** Installer download progress, 0–1 (−1 while the size isn't known yet). */
  progress: number;
} = $state({ status: 'idle', info: null, error: '', dismissed: false, version: '', progress: -1 });

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(cmd, args);
}

export async function loadVersion() {
  if (!isTauri) return;
  const { getVersion } = await import('@tauri-apps/api/app');
  updater.version = await getVersion();
}

export async function checkForUpdate(): Promise<void> {
  if (!isTauri || updater.status === 'checking' || updater.status === 'installing') return;
  updater.status = 'checking';
  updater.error = '';
  try {
    const info = await invoke<UpdateInfo | null>('check_update');
    updater.info = info;
    updater.status = info ? 'available' : 'none';
    if (info) updater.dismissed = false;
  } catch (e) {
    updater.status = 'error';
    updater.error = String(e);
  }
}

export async function installUpdate(): Promise<void> {
  if (!updater.info) return;
  updater.status = 'installing';
  updater.progress = -1;
  const { listen } = await import('@tauri-apps/api/event');
  const stop = await listen<[number, number]>('update://progress', (e) => {
    const [done, total] = e.payload;
    updater.progress = total > 0 ? Math.min(1, done / total) : -1;
  });
  try {
    // Downloads, starts the installer, and closes Ripple; it reopens when done.
    await invoke('install_update', { url: updater.info.downloadUrl });
  } catch (e) {
    // Keep the banner so "Update" can be tried again, and say what went wrong.
    updater.status = 'available';
    updater.error = String(e);
    const { toast } = await import('./toast.svelte');
    toast(`Update failed: ${String(e).replace(/^Error:\s*/, '')}`, 'error', 9000);
  } finally {
    stop();
  }
}
