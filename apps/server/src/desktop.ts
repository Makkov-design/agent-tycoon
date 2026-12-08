/**
 * What the server asks of the desktop shell that started it, over the IPC channel the shell
 * opens (apps/desktop/src/main.ts): the system's folder picker, which only a desktop app has
 * (milestone 23). The server asks; the shell shows the dialog over its window and answers with
 * the folder, or null when it was cancelled.
 */

/** How long a picker may stay open before the question is given up. */
const PICK_TIMEOUT_MS = 30 * 60_000;

interface Channel {
  send?: (message: unknown) => unknown;
  connected?: boolean;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'disconnect', listener: () => void): unknown;
}

/** The shell's folder picker; undefined when no shell started the server (`pnpm dev`, tests). */
export function shellFolderPicker(channel: Channel = process): (() => Promise<string | null>) | undefined {
  if (typeof channel.send !== 'function') return undefined;
  const send = channel.send.bind(channel);
  let next = 0;
  const waiting = new Map<number, (path: string | null) => void>();
  channel.on('message', (message) => {
    const answer = message as { type?: unknown; id?: unknown; path?: unknown } | null;
    if (answer?.type !== 'picked-folder' || typeof answer.id !== 'number') return;
    waiting.get(answer.id)?.(typeof answer.path === 'string' && answer.path ? answer.path : null);
  });
  // The shell went away: nobody will answer.
  channel.on('disconnect', () => {
    for (const done of [...waiting.values()]) done(null);
  });
  return () =>
    new Promise<string | null>((resolve) => {
      const id = ++next;
      const timer = setTimeout(() => finish(null), PICK_TIMEOUT_MS);
      timer.unref();
      const finish = (path: string | null) => {
        clearTimeout(timer);
        waiting.delete(id);
        resolve(path);
      };
      waiting.set(id, finish);
      if (channel.connected === false) return finish(null);
      try {
        send({ type: 'pick-folder', id });
      } catch {
        finish(null);
      }
    });
}
