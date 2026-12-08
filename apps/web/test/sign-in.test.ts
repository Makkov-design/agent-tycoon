import { afterEach, describe, expect, it } from 'vitest';
import { serverToken, signInFromAddress, signed, withToken } from '../src/state/backend';

afterEach(() => {
  history.replaceState(null, '', '/');
  localStorage.clear();
});

describe('signing in to the game server from the address (milestone 20)', () => {
  it('keeps the token for this page’s origin and takes it out of the address bar', () => {
    history.replaceState(null, '', '/?view=team&token=abc%2B1#office');
    signInFromAddress();
    expect(serverToken()).toBe('abc+1');
    expect(location.pathname + location.search + location.hash).toBe('/?view=team#office');
    // A later load without it keeps the one it has.
    signInFromAddress();
    expect(serverToken()).toBe('abc+1');
  });

  it('signs the requests and the WebSocket with it, and nothing without one', () => {
    expect(serverToken()).toBeNull();
    expect(signed({ method: 'POST' })).toEqual({ method: 'POST' });
    expect(withToken('ws://localhost:5173/ws')).toBe('ws://localhost:5173/ws');
    history.replaceState(null, '', '/?token=t%26k');
    signInFromAddress();
    const init = signed({ method: 'POST', headers: { 'content-type': 'application/json' } });
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer t&k');
    expect(headers.get('content-type')).toBe('application/json');
    expect(withToken('ws://localhost:5173/ws')).toBe('ws://localhost:5173/ws?token=t%26k');
  });
});
