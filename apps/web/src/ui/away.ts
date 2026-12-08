import { useUi } from '../state/ui';

/** The window is not in front of the person: hidden, minimised or behind another window. */
export function isAway(): boolean {
  return document.hidden || !document.hasFocus();
}

/** Whether this browser (or the desktop app) can show system notifications at all. */
export function canNotify(): boolean {
  return typeof Notification !== 'undefined';
}

/**
 * A system notification for something that has started waiting for you, shown only while you
 * are away from the window and only when you allowed it (milestone 12). A click brings the
 * window forward and goes to what waits. The tag keeps one notification per waiting item.
 */
export function notifyAway(title: string, body: string, tag: string, onClick: () => void): void {
  if (!useUi.getState().awayNotify || !canNotify() || Notification.permission !== 'granted' || !isAway())
    return;
  try {
    const note = new Notification(title, { body, tag });
    note.onclick = () => {
      window.focus();
      onClick();
      note.close();
    };
  } catch {
    // Some browsers only allow notifications from a service worker: the toast still says it.
  }
}

/** Turns the notifications on, asking the browser first if it has not been asked yet. */
export async function allowAwayNotify(): Promise<NotificationPermission | 'unsupported'> {
  useUi.getState().setAwayNotify(true);
  if (!canNotify()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}
