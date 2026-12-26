export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
  action?: ToastAction;
  /** How long it stays up, in ms (drives the Undo countdown ring). */
  ms: number;
}

export const toasts: { list: Toast[] } = $state({ list: [] });
let next = 1;

export function dismiss(id: number) {
  toasts.list = toasts.list.filter((t) => t.id !== id);
}

/** Shows a toast. Toasts with an action stay longer so there's time to click it. */
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 3500, action?: ToastAction): number {
  const id = next++;
  const life = action ? Math.max(ms, 10000) : ms;
  toasts.list.push({ id, text, kind, action, ms: life });
  setTimeout(() => dismiss(id), life);
  return id;
}
