#!/usr/bin/env node
/**
 * Screenshots of the built office for a visual check: `node apps/web/perf/shot.mjs out-dir`.
 * Needs the same build as budget.mjs (VITE_BACKEND=local VITE_PERF_HOOKS=1). SHOT_AGENTS
 * sets the team size (12 by default; 30 shows the largest office), SHOT_QUALITY the tier.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(join(here, '..', 'dist'));
const out = resolve(process.argv[2] ?? '.');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  const f = join(root, new URL(req.url ?? '/', 'http://x').pathname);
  try {
    const b = await readFile(f);
    res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' });
    res.end(b);
  } catch {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(await readFile(join(root, 'index.html')));
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({
  executablePath: process.env.PERF_CHROMIUM,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(() => {
  try {
    localStorage.setItem('agent-tycoon.onboarded', '1');
  } catch {
    /* storage may be unavailable */
  }
});
page.on('pageerror', (e) => console.error('page error:', e));
await page.goto(`http://127.0.0.1:${port}/?q=${process.env.SHOT_QUALITY ?? 'high'}`);
await page.waitForFunction(() => window.__perf?.stats()?.firstFrameAt > 0);
await page.evaluate(
  (agents) => {
    window.__perf.setQuality(new URLSearchParams(location.search).get('q') ?? 'high');
    window.__perf.load(agents);
    window.__perf.run('busy');
  },
  Number(process.env.SHOT_AGENTS ?? 12),
);
await page.waitForTimeout(2500);
await page.screenshot({ path: join(out, 'office-day.png') });
await page.waitForTimeout(6000);
await page.screenshot({ path: join(out, 'office-night.png') });
await page.mouse.move(720, 450);
await page.mouse.wheel(0, -600);
await page.waitForTimeout(1000);
await page.screenshot({ path: join(out, 'office-zoom.png') });
await browser.close();
server.close();
console.log('saved to', out);
