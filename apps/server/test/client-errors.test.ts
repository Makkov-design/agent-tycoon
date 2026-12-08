import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerMessage } from '@agent-tycoon/shared';
import { buildApp } from '../src/app';
import { GameHub } from '../src/hub';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

describe('websocket validation', () => {
  it('answers an invalid command with an error code, not raw validation text', async () => {
    const hub = new GameHub({ seed: 1 });
    const app = await buildApp(hub);
    cleanups.push(() => app.close());
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    cleanups.push(() => ws.close());
    const errors: string[] = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      if (msg.type === 'error') errors.push(msg.message);
    });
    await new Promise((resolve) => ws.once('open', resolve));
    ws.send(JSON.stringify({ type: 'create_task', title: 'Long', description: 'x'.repeat(4001) }));
    await expect.poll(() => errors.length).toBe(1);
    expect(errors[0]).toBe('invalid_command');
    ws.send('not json');
    await expect.poll(() => errors.length).toBe(2);
    expect(errors[1]).toBe('invalid_json');
  });
});
