import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify from 'fastify';
import type { FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import {
  ClientMessage,
  PROTOCOL_VERSION,
  RESULT_PATH,
  resultContentType,
  saveFileName,
} from '@agent-tycoon/shared';
import type { ServerMessage } from '@agent-tycoon/shared';
import type { GameHub } from './hub';
import { readinessRoutes } from './readiness';
import type { ReadinessService } from './readiness';

export interface AppOptions {
  logger?: boolean;
  /** A built web app to serve at `/` (the Electron shell and `pnpm start` use this). */
  webDir?: string | null;
  /** The interface the server listens on; decides which Host headers are accepted. */
  host?: string;
  /**
   * The access token every request must carry (`AGENT_TYCOON_TOKEN`). The server's entry point
   * always gives one (milestone 20: no other program on this computer may hand the agents work);
   * without one only tests run, and only on loopback.
   */
  token?: string | null;
  /**
   * Pages on another origin that may use the server (`AGENT_TYCOON_ALLOWED_ORIGINS`). None by
   * default: the Vite dev server proxies with its own Host, so its pages are same-origin.
   */
  allowedOrigins?: readonly string[];
  /** What the computer still needs for real agents, and its fixes (milestone 23); absent: no such API. */
  readiness?: ReadinessService;
}

/** The route of a task's result (decision 31): read-only, so it needs no token (see `buildApp`). */
const RESULT_ROUTE = `${RESULT_PATH}/:taskId/*`;

/** The route of the office's page and its files (`webDir`), which hold nothing of the office. */
const PAGE_ROUTE = '/*';

/** A result page's scripts, forms and dialogs work, but never with the office's origin. */
const RESULT_CSP = 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads';

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK.has(hostnameOf(host, false) ?? host.toLowerCase());
}

function sameSecret(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A request URL without its `token` query parameter. */
export function withoutToken(url: string): string {
  if (!url.includes('token=')) return url;
  const parsed = new URL(url, 'http://x');
  parsed.searchParams.delete('token');
  return parsed.pathname + parsed.search;
}

/**
 * The token a request carries: an `Authorization: Bearer` header, or `?token=` (a browser's
 * WebSocket cannot send headers). Never a cookie: a cookie for this host would also reach every
 * other port on it, the project's own dev server included.
 */
function tokenOf(request: Pick<FastifyRequest, 'headers' | 'url'>): string | null {
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? '')?.[1];
  if (bearer) return bearer.trim();
  return new URL(request.url, 'http://x').searchParams.get('token');
}

/**
 * What answers without the token: the office's page and its files (or the 404 for a path that
 * is nothing), which hold nothing of the office, and a task's result. Judged by the route the
 * router matched, not by the raw URL, and only for reading.
 */
function needsNoToken(request: FastifyRequest): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const route = request.routeOptions.url;
  return route === undefined || route === PAGE_ROUTE || route === RESULT_ROUTE;
}

/** A save carries every task's diff (each cut at 200 KB) and the logs: far past Fastify's 1 MB default. */
const SAVE_BODY_LIMIT = 64 * 1024 * 1024;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** The hostname of a `Host` header value or an origin URL; null when it does not parse. */
function hostnameOf(value: string, withScheme: boolean): string | null {
  try {
    return new URL(withScheme ? value : `http://${value}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Who may talk to the API and the WebSocket. Real-mode agents run with full tool access,
 * so a random web page the user visits must not be able to hand them tasks:
 * - a browser `Origin` must be the server itself (the Vite dev server's proxy keeps its own
 *   Host, so its pages count as that) or one allowed explicitly: not any loopback page, since
 *   the project the agents work on may run its own dev server, even on Vite's port;
 * - while the server listens on loopback, the `Host` must be a loopback name too, which stops
 *   DNS rebinding (evil.example resolving to 127.0.0.1).
 * Requests without an Origin (curl, scripts, tests) are not browsers and stay allowed.
 */
export function isTrustedRequest(
  request: Pick<FastifyRequest, 'headers'>,
  listenHost = '127.0.0.1',
  allowedOrigins: readonly string[] = [],
): boolean {
  const host = request.headers.host ?? '';
  const hostname = hostnameOf(host, false);
  const listenName = hostnameOf(listenHost, false) ?? listenHost.toLowerCase();
  if (LOOPBACK.has(listenName)) {
    if (!hostname || !LOOPBACK.has(hostname)) return false;
  }
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false; // includes the opaque "null" origin
  }
  if (originHost === host.toLowerCase()) return true;
  return allowedOrigins.includes(origin.toLowerCase().replace(/\/+$/, ''));
}

export async function buildApp(hub: GameHub, options: AppOptions = {}) {
  const token = options.token || null;
  if (!isLoopbackHost(options.host ?? '127.0.0.1') && !token)
    throw new Error(
      `Listening on ${options.host} lets anyone on the network control the agents: set AGENT_TYCOON_TOKEN.`,
    );
  const app = Fastify({
    logger: options.logger
      ? {
          // The access token never goes into the log.
          serializers: {
            req: (req: { method: string; url: string }) => ({
              method: req.method,
              url: withoutToken(req.url),
            }),
          },
        }
      : false,
  });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  // Every request, not only the paths that look like the API: the router decodes the path
  // (`/%61pi/world` is `/api/world`), so a check on the raw URL can be walked around.
  app.addHook('onRequest', async (request, reply) => {
    if (!isTrustedRequest(request, options.host, options.allowedOrigins))
      return reply.code(403).send({ error: 'forbidden origin' });
    if (!token) return;
    // The page keeps the token itself (opened once with `?token=`, it remembers it for its own
    // origin); a task's result opens in the person's own browser, which has no token (decision
    // 31), and only reads what the agents committed to a local branch.
    if (needsNoToken(request)) return;
    const given = tokenOf(request);
    if (!given || !sameSecret(given, token)) return reply.code(401).send({ error: 'token required' });
  });

  const webDir = options.webDir && existsSync(join(options.webDir, 'index.html')) ? options.webDir : null;
  if (webDir) {
    await app.register(fastifyStatic, { root: webDir, prefix: '/', wildcard: true });
    // Any unknown page is the single-page app; the API keeps its own 404s.
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api') || request.url.startsWith('/ws'))
        return reply.code(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  }

  app.get('/api/health', async () => ({
    ok: true,
    minutes: hub.world.clock.minutes,
    protocol: PROTOCOL_VERSION,
  }));

  app.get('/api/world', async () => hub.world);

  if (options.readiness) readinessRoutes(app, options.readiness);

  app.post('/api/tasks', async (request, reply) => {
    const body = typeof request.body === 'object' && request.body !== null ? request.body : {};
    // The type comes last: this endpoint only ever creates tasks.
    const parsed = ClientMessage.safeParse({ ...body, type: 'create_task' });
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues });
    const refused = hub.handle(parsed.data);
    if (refused) return reply.code(422).send({ error: refused });
    return reply.code(201).send(hub.world.tasks.at(-1));
  });

  app.get('/api/settings', async () => hub.world.settings);

  // Settings from outside the office (the desktop menu); same checks as the dialog.
  app.post('/api/settings', async (request, reply) => {
    const body = typeof request.body === 'object' && request.body !== null ? request.body : {};
    const parsed = ClientMessage.safeParse({ ...body, type: 'configure' });
    if (!parsed.success || parsed.data.type !== 'configure')
      return reply.code(400).send({ error: parsed.success ? 'invalid' : parsed.error.issues });
    const refused = await hub.configure(parsed.data);
    if (refused) return reply.code(409).send({ error: refused });
    return hub.world.settings;
  });

  // The world as a file to keep or carry to another computer.
  app.get('/api/save', async (_request, reply) =>
    reply
      .header('content-disposition', `attachment; filename="${saveFileName(Date.now())}"`)
      .type('application/json; charset=utf-8')
      .send(JSON.stringify(hub.world)),
  );

  // A save file in place of the current world (any earlier version; the current one is backed up).
  app.post(
    '/api/save',
    {
      bodyLimit: SAVE_BODY_LIMIT,
      // Fastify's own refusals (too large, not JSON) as codes the client translates.
      errorHandler: (error: { statusCode?: number }, _request, reply) => {
        const status = error.statusCode ?? 500;
        const code = status === 413 ? 'save_too_big' : status < 500 ? 'save_invalid' : 'save_failed';
        if (status >= 500) app.log.error(error);
        void reply.code(status).send({ error: code });
      },
    },
    async (request, reply) => {
      const refused = await hub.importSave(request.body);
      if (!refused) return { ok: true, version: hub.world.version };
      const status = refused === 'busy' ? 409 : refused === 'save_failed' ? 500 : 422;
      return reply.code(status).send({ error: refused });
    },
  );

  // A task's result as its agents committed it (decision 31), to open in a browser. Agents
  // wrote these files, so they never run as the office: the sandbox gives the page an opaque
  // origin, and the office refuses that origin (`isTrustedRequest`) on the API and the socket.
  app.get<{ Params: { taskId: string; '*': string } }>(RESULT_ROUTE, async (request, reply) => {
    // A folder (or the bare task address) opens its index.html, typed as the page it is.
    const asked = request.params['*'];
    const path = !asked || asked.endsWith('/') ? `${asked}index.html` : asked;
    const file = await hub.readResult(request.params.taskId, path);
    if (!file) return reply.code(404).type('text/plain; charset=utf-8').send('not found');
    return reply
      .header('content-security-policy', RESULT_CSP)
      .header('x-content-type-options', 'nosniff')
      .header('referrer-policy', 'no-referrer')
      .header('cache-control', 'no-store')
      .type(resultContentType(path))
      .send(file);
  });

  app.get('/ws', { websocket: true }, (socket) => {
    const sendRaw = (data: string) => {
      if (socket.readyState === socket.OPEN) socket.send(data);
    };
    const send = (message: ServerMessage) => sendRaw(JSON.stringify(message));
    const unsubscribe = hub.subscribe(sendRaw);
    socket.on('message', (raw: Buffer) => {
      let data: unknown;
      try {
        data = JSON.parse(raw.toString());
      } catch {
        send({ type: 'error', message: 'invalid_json' });
        return;
      }
      const parsed = ClientMessage.safeParse(data);
      if (!parsed.success) {
        // Clients translate error codes; the validation details are only for the server log.
        app.log.debug({ issues: parsed.error.issues }, 'invalid command');
        send({ type: 'error', message: 'invalid_command' });
        return;
      }
      if (parsed.data.type === 'resync') {
        sendRaw(hub.snapshotJson());
        return;
      }
      if (parsed.data.type === 'configure' || parsed.data.type === 'new_game') {
        const work = parsed.data.type === 'configure' ? hub.configure(parsed.data) : hub.newGame(parsed.data);
        work.then(
          (refused) => refused && send({ type: 'error', message: refused }),
          (err: unknown) => {
            app.log.error(err);
            send({ type: 'error', message: 'internal_error' });
          },
        );
        return;
      }
      // A throw inside a socket listener would be an uncaught exception: report it to the client instead.
      try {
        const refused = hub.handle(parsed.data);
        if (refused) send({ type: 'error', message: refused });
      } catch (err) {
        app.log.error(err);
        send({ type: 'error', message: 'internal_error' });
      }
    });
    socket.on('close', unsubscribe);
  });

  return app;
}
