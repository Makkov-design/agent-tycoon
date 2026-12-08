#!/usr/bin/env node
/**
 * A sheet of every character pose for a visual check of the pixel art:
 * `node apps/web/perf/gallery.mjs out.png`. Needs the same build as budget.mjs.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(join(here, '..', 'dist'));
const out = resolve(process.argv[2] ?? 'gallery.png');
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
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await page.addInitScript(() => {
  try {
    localStorage.setItem('agent-tycoon.onboarded', '1');
  } catch {
    /* storage may be unavailable */
  }
});
page.on('pageerror', (e) => console.error('page error:', e));
page.on('console', (m) => console.log('page:', m.text()));
await page.goto(`http://127.0.0.1:${port}/`);
await page.waitForFunction(() => window.__perf?.stats()?.firstFrameAt > 0);
await page.evaluate(() => window.__perf.load(6));
await page.waitForFunction(() => window.__perf.sceneReadyMs() !== null);
const box = await page.evaluate(() => {
  const scene = window.__perf.scene();
  const actors = [...scene.actors.values()];
  const Character = actors[0].char.constructor;
  const Container = scene.camera.constructor;
  const sheet = new Container();
  const anims = ['idle', 'walk', 'sit', 'type', 'think', 'coffee', 'point', 'cheer', 'nap', 'phone', 'read'];
  const roles = ['pm', 'architect', 'developer', 'designer', 'qa', 'developer'];
  anims.forEach((anim, col) => {
    actors.slice(0, 6).forEach((actor, row) => {
      const c = new Character(actor.char.outfit, 'Name', roles[row], scene.atlas);
      c.anim = anim;
      c.nameTag.visible = row === 0;
      c.position.set(30 + col * 44, 70 + row * 66);
      c.update(0.05 + col * 0.37);
      sheet.addChild(c);
    });
  });
  // Painted parts reach the atlas pages before the next frame; this sheet is not one.
  scene.atlas.flush();
  return scene.app.renderer.extract.base64({ target: sheet, resolution: 3, clearColor: '#e4d0a8' });
});
await writeFile(out, Buffer.from(box.split(',')[1], 'base64'));
await browser.close();
server.close();
console.log('saved', out);
