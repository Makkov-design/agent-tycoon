#!/usr/bin/env node
/**
 * The performance budget of the office scene.
 *
 * Serves the production build (`pnpm --filter @agent-tycoon/web build` with
 * `VITE_BACKEND=local VITE_PERF_HOOKS=1`), opens it in headless Chromium, loads a
 * studio with a full team of 30 agents and measures: time to the first frame of that studio, main-thread
 * CPU time (Chrome's own task accounting) and frame rate while the office is quiet, the
 * same CPU time while work goes on (a task's progress changing every tick), frame
 * rate, frame cost and draw calls while it is busy, and memory (JS heap plus the textures
 * the renderer holds). Fails (exit 1) when a number is over `budget.json`.
 *
 * The first frame of the studio is judged in its two parts. The page's start (to the first
 * frame of an empty office) is the browser, React and the renderer starting up; on CI's
 * software renderer it takes 1.2–2.2 s whatever the host's measured speed, so it is judged
 * as measured. The studio (from `__perf.load` to the frame showing the whole cast in its
 * room) is the scene's own work and follows the host, so it is judged at reference speed.
 * `__perf.load` hands the scene a fresh workspace each time: the studio replaces the empty
 * office in place, not by a move between offices (the hooks' behaviour since the M11
 * screenshot set).
 *
 *   node apps/web/perf/budget.mjs [--out results.json] [--chromium /path/to/chrome]
 *
 * `PERF_CHROMIUM` also names the browser binary; without it Playwright's own Chromium is used.
 */
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2));
const dist = resolve(args.dist ?? join(here, '..', 'dist'));
const budget = JSON.parse(await readFile(join(here, 'budget.json'), 'utf8'));
const PHASE_SECONDS = Number(args.seconds ?? 5);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) out[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}

/** A tiny static server for the build; any unknown path falls back to index.html. */
function serve(root) {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let file = join(root, decodeURIComponent(url.pathname));
      if (!file.startsWith(root)) file = join(root, 'index.html');
      try {
        const body = await readFile(file);
        res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
        res.end(body);
      } catch {
        const body = await readFile(join(root, 'index.html'));
        res.writeHead(200, { 'content-type': MIME['.html'] });
        res.end(body);
      }
    });
    server.listen(0, '127.0.0.1', () => resolveServer(server));
  });
}

const server = await serve(dist);
const port = server.address().port;
const executablePath = args.chromium ?? process.env.PERF_CHROMIUM ?? undefined;
const browser = await chromium.launch({
  executablePath,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--enable-precise-memory-info',
    '--no-sandbox',
  ],
});

/**
 * The host's speed, measured apart from the app: a blank page runs a fixed piece of work
 * (script, then software-rendered WebGL fills, read back so the renderer must finish) and
 * reports how long it took. A stall in the app's own code cannot make the host look slow.
 */
async function calibrate() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.setContent('<canvas width="1280" height="720"></canvas>');
    return await page
      .evaluate(() => {
        const started = performance.now();
        // Script: the kind of work the scene does each frame (objects, arrays, sorting).
        let sink = 0;
        for (let round = 0; round < 40; round++) {
          const items = [];
          for (let i = 0; i < 20000; i++) items.push({ x: Math.sin(i * 0.37 + round) * 1000, y: i % 97 });
          items.sort((a, b) => a.x - b.x || a.y - b.y);
          sink += items[round].x;
        }
        // Pixels: blended full-canvas fills through SwiftShader, as the office's sprites are.
        const gl = document.querySelector('canvas').getContext('webgl', { antialias: false });
        const shader = (type, src) => {
          const sh = gl.createShader(type);
          gl.shaderSource(sh, src);
          gl.compileShader(sh);
          return sh;
        };
        const program = gl.createProgram();
        gl.attachShader(
          program,
          shader(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }'),
        );
        gl.attachShader(
          program,
          shader(
            gl.FRAGMENT_SHADER,
            'precision mediump float; uniform float k; void main(){ vec2 q = gl_FragCoord.xy * 0.01 + k; gl_FragColor = vec4(fract(sin(q.x) * 43.7), fract(cos(q.y) * 12.9), k, 0.1); }',
          ),
        );
        gl.linkProgram(program);
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        const k = gl.getUniformLocation(program, 'k');
        const pixel = new Uint8Array(4);
        for (let frame = 0; frame < 30; frame++) {
          for (let fill = 0; fill < 6; fill++) {
            gl.uniform1f(k, (frame * 6 + fill) / 180);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
          }
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        }
        return { ms: performance.now() - started, sink: sink + pixel[0] };
      })
      .then((r) => r.ms);
  } finally {
    await page.close();
  }
}

try {
  /** A fresh page showing the studio under test; its first frame is the page's own plus the cast. */
  async function openStudio() {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', (e) => console.error('page error:', e));
    await page.addInitScript((tier) => {
      // Count WebGL draw calls so the harness can report them per frame.
      window.__drawCalls = 0;
      for (const proto of [WebGL2RenderingContext?.prototype, WebGLRenderingContext?.prototype]) {
        if (!proto) continue;
        for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
          const original = proto[name];
          if (!original) continue;
          proto[name] = function (...a) {
            window.__drawCalls++;
            return original.apply(this, a);
          };
        }
      }
      try {
        localStorage.setItem('agent-tycoon.onboarded', '1');
        // The tier under test from the first frame on, so the room is built at that tier
        // inside the timed window rather than rebuilt before it.
        localStorage.setItem('agent-tycoon.quality', tier);
      } catch {
        /* storage may be unavailable */
      }
    }, budget.tier);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');

    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => window.__perf?.stats()?.firstFrameAt > 0, null, { timeout: 30_000 });
    // From the moment the document arrived, so the local file server's own time is left out.
    const pageFrameMs = await page.evaluate(() => {
      const [nav] = performance.getEntriesByType('navigation');
      return window.__perf.stats().firstFrameAt - (nav?.responseEnd ?? 0);
    });
    // The first frame that matters is the one showing the studio under test: the page's
    // own first frame (an empty office at the tier under test) plus baking the atlas and
    // the whole cast.
    await page.evaluate((agents) => window.__perf.load(agents), budget.agents);
    await page.waitForFunction(() => window.__perf.sceneReadyMs() !== null, null, { timeout: 30_000 });
    const sceneReadyMs = await page.evaluate(() => window.__perf.sceneReadyMs());
    // After the timed frame: probing the hardware creates a WebGL context of its own.
    const autoTier = await page.evaluate(() => window.__perf.autoTier());
    return { page, cdp, pageFrameMs, sceneReadyMs, autoTier };
  }

  const calibrationMs = [await calibrate(), await calibrate()];
  // Two cold loads, and the better of each part counts. The browser's first page pays its
  // one-time start (about twice the page's start of the next one here), and one load is a
  // sample, not a verdict: a runner hiccup (another job on the host) gets a second chance.
  const first = await openStudio();
  await first.page.close();
  const second = await openStudio();
  const loads = 2;
  const { page, cdp, autoTier } = second;
  const pageFrameMs = Math.min(first.pageFrameMs, second.pageFrameMs);
  const sceneReadyMs = Math.min(first.sceneReadyMs, second.sceneReadyMs);
  const firstFrameMs = pageFrameMs + sceneReadyMs;
  // Let the cast settle at their desks before the quiet phase is measured.
  await page.evaluate(() => window.__perf.run('idle'));
  await page.waitForTimeout(3000);
  // Three windows, the median of each number: a GC or a background task in one window
  // must not fail the build on its own.
  const idle = median(
    await measure(page, cdp, PHASE_SECONDS),
    await measure(page, cdp, PHASE_SECONDS),
    await measure(page, cdp, PHASE_SECONDS),
  );

  // Work going on: one task's progress changes every tick, so the panels re-render as they
  // do in most ticks of a real session. The same three-window median as the quiet phase.
  await page.evaluate(() => window.__perf.run('working'));
  await page.waitForTimeout(1000);
  const working = median(
    await measure(page, cdp, PHASE_SECONDS),
    await measure(page, cdp, PHASE_SECONDS),
    await measure(page, cdp, PHASE_SECONDS),
  );

  await page.evaluate(() => window.__perf.run('busy'));
  await page.waitForTimeout(1500);
  const busy = await measure(page, cdp, PHASE_SECONDS);
  await page.evaluate(() => window.__perf.stop());
  const heapMb = await page.evaluate(() => window.__perf.stats().heapMb);
  const textureMb = await page.evaluate(() => window.__perf.stats().textureMb);
  const memoryMb = heapMb === null ? null : heapMb + textureMb;
  const stepDowns = await page.evaluate(() => window.__perf.stats().stepDowns);
  await page.close();
  calibrationMs.push(await calibrate(), await calibrate());
  const hostMs = median(...calibrationMs.map((ms) => ({ ms }))).ms;

  const results = {
    at: new Date().toISOString(),
    autoTier,
    tier: budget.tier,
    agents: budget.agents,
    calibrationMs: round(hostMs),
    firstFrameMs: round(firstFrameMs),
    loads,
    pageFrameMs: round(pageFrameMs),
    sceneReadyMs: round(sceneReadyMs),
    idle: {
      fps: round(idle.fps),
      loopHz: round(idle.loopHz),
      cpuPercent: round(idle.cpuPercent),
      scenePercent: round(idle.scenePercent),
      frameMs: round(idle.frameMs),
      drawCalls: round(idle.drawCalls),
    },
    working: {
      fps: round(working.fps),
      cpuPercent: round(working.cpuPercent),
      scenePercent: round(working.scenePercent),
    },
    busy: {
      fps: round(busy.fps),
      loopHz: round(busy.loopHz),
      cpuPercent: round(busy.cpuPercent),
      scenePercent: round(busy.scenePercent),
      frameMs: round(busy.frameMs),
      drawCalls: round(busy.drawCalls),
    },
    heapMb: heapMb === null ? null : round(heapMb),
    textureMb: round(textureMb),
    memoryMb: memoryMb === null ? null : round(memoryMb),
    stepDowns,
  };

  // Time-based budgets are stated for the reference runner: headless Chromium on SwiftShader
  // that does the fixed calibration work in `referenceCalibrationMs`. On a slower host (a
  // busy shared CI machine) the time figures are scaled down by that ratio before they are
  // judged; a faster host is never scaled up. The calibration runs in a blank page, before
  // and after the studio, so nothing the app does can make the host look slow. The page's
  // start is the exception: CI runs from 1.3 s to 2.6 s of calibration all started the page
  // in 1.2–2.2 s, so it is judged as measured. On a host under `slowSpeed` of the reference
  // the first frame and the whole-thread figure are still printed but not enforced: that
  // host says nothing about a 2016 laptop. Draw calls, frames drawn and memory do not
  // depend on the host.
  const speed = Math.min(1, budget.referenceCalibrationMs / hostMs);
  const slowRunner = speed < budget.slowSpeed;
  const atReference = (value, unit) =>
    speed < 1 ? `${value} ${unit} (${round(value * speed)} ${unit} at reference speed)` : `${value} ${unit}`;
  const scaled = (value) => value * speed;
  const slowNote = `n/a: host at ${round(speed * 100)} % of the reference here (< ${budget.slowSpeed * 100} %)`;
  results.speed = round(speed);
  const best = `, best of ${loads} loads`;
  const checks = [
    [
      'page start (empty office)',
      `${results.pageFrameMs} ms`,
      slowRunner ? slowNote : `≤ ${budget.pageStartMs} ms as measured${best}`,
      slowRunner || results.pageFrameMs <= budget.pageStartMs,
    ],
    [
      'studio (whole cast drawn)',
      atReference(results.sceneReadyMs, 'ms'),
      slowRunner ? slowNote : `≤ ${budget.studioMs} ms${best}`,
      slowRunner || scaled(results.sceneReadyMs) <= budget.studioMs,
    ],
    // The whole main thread: the scene, the React UI redrawing on each tick, timers,
    // Chrome's own work under a software renderer. The scene's share is judged on its own.
    [
      'idle CPU (whole main thread)',
      atReference(results.idle.cpuPercent, '%'),
      slowRunner ? slowNote : `≤ ${budget.idleCpuPercent} %`,
      slowRunner || scaled(results.idle.cpuPercent) <= budget.idleCpuPercent,
    ],
    [
      'idle CPU (the scene itself)',
      atReference(results.idle.scenePercent, '%'),
      `≤ ${budget.idleScenePercent} %`,
      scaled(results.idle.scenePercent) <= budget.idleScenePercent,
    ],
    [
      'working CPU (whole main thread)',
      atReference(results.working.cpuPercent, '%'),
      slowRunner ? slowNote : `≤ ${budget.workingCpuPercent} %`,
      slowRunner || scaled(results.working.cpuPercent) <= budget.workingCpuPercent,
    ],
    [
      'idle frames drawn',
      `${results.idle.fps} fps`,
      `≤ ${budget.idleFpsMax} fps`,
      results.idle.fps <= budget.idleFpsMax,
    ],
    // A software renderer (CI, SwiftShader) caps requestAnimationFrame far below 60 Hz; the
    // frame rate is only judged where the display loop itself reaches the target.
    results.busy.loopHz >= budget.busyFpsMin
      ? [
          'busy frame rate',
          `${results.busy.fps} fps`,
          `≥ ${budget.busyFpsMin} fps`,
          results.busy.fps >= budget.busyFpsMin,
        ]
      : [
          'busy frame rate',
          `${results.busy.fps} fps`,
          `n/a: display loop at ${results.busy.loopHz} Hz here`,
          true,
        ],
    [
      'busy frame cost',
      atReference(results.busy.frameMs, 'ms'),
      `≤ ${budget.busyFrameMs} ms`,
      scaled(results.busy.frameMs) <= budget.busyFrameMs,
    ],
    [
      'draw calls per busy frame',
      `${results.busy.drawCalls}`,
      `≤ ${budget.drawCallsPerFrame}`,
      results.busy.drawCalls <= budget.drawCallsPerFrame,
    ],
    [
      'memory (JS heap + textures)',
      memoryMb === null ? 'n/a' : `${results.memoryMb} MB`,
      `≤ ${budget.memoryMb} MB (heap ${results.heapMb ?? 'n/a'} + textures ${results.textureMb})`,
      memoryMb === null || results.memoryMb <= budget.memoryMb,
    ],
  ];
  console.log(
    `Office perf budget: ${budget.agents} agents, tier "${budget.tier}" (auto would pick "${autoTier}")`,
  );
  console.log(
    `host: calibration ${results.calibrationMs} ms (reference ${budget.referenceCalibrationMs} ms, ` +
      `samples ${calibrationMs.map(round).join(' / ')}), speed ${results.speed}, display loop ${results.busy.loopHz} Hz busy`,
  );
  for (const [name, value, limit, ok] of checks) {
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name.padEnd(28)} ${String(value).padStart(10)}   budget ${limit}`);
  }
  console.log(
    `     first frame of the studio: ${results.firstFrameMs} ms (page start + studio, as measured)`,
  );
  if (stepDowns > 0) console.log(`note: the automatic tier stepped down ${stepDowns} time(s)`);
  if (args.out) await writeFile(args.out, JSON.stringify(results, null, 2));
  const failed = checks.filter((c) => !c[3]);
  if (failed.length > 0) {
    console.error(`\n${failed.length} budget check(s) failed`);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}

/**
 * Samples the scene's counters and Chrome's main-thread task time over `seconds` and
 * turns the deltas into rates. `cpuPercent` is the whole main thread (every task: the
 * ticker, React, timers, layout), `scenePercent` only the scene's update and render.
 */
async function measure(page, cdp, seconds) {
  const read = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    const metric = (name) => metrics.find((m) => m.name === name)?.value ?? 0;
    const s = await page.evaluate(() => {
      const s = window.__perf.stats();
      return {
        frames: s.frames,
        ticks: s.ticks,
        work: s.updateMs + s.renderMs,
        draws: window.__drawCalls,
        at: performance.now(),
      };
    });
    return { ...s, task: metric('TaskDuration') * 1000, clock: metric('Timestamp') * 1000 };
  };
  const a = await read();
  await page.waitForTimeout(seconds * 1000);
  const b = await read();
  const elapsed = (b.at - a.at) / 1000;
  const frames = b.frames - a.frames;
  return {
    fps: frames / elapsed,
    loopHz: (b.ticks - a.ticks) / elapsed,
    cpuPercent: ((b.task - a.task) / (b.clock - a.clock)) * 100,
    scenePercent: ((b.work - a.work) / (elapsed * 1000)) * 100,
    frameMs: frames > 0 ? (b.work - a.work) / frames : 0,
    drawCalls: frames > 0 ? (b.draws - a.draws) / frames : 0,
  };
}

/** The per-key median of the sampled rates. */
function median(...samples) {
  const out = {};
  for (const key of Object.keys(samples[0])) {
    const sorted = samples.map((s) => s[key]).sort((a, b) => a - b);
    out[key] = sorted[Math.floor(sorted.length / 2)];
  }
  return out;
}

function round(n) {
  return Math.round(n * 10) / 10;
}
