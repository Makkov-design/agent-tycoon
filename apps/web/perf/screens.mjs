#!/usr/bin/env node
/**
 * The screenshot set for reviews and the testing guide, in one command:
 *
 *   pnpm --filter @agent-tycoon/web build:perf
 *   pnpm --filter @agent-tycoon/web screens <out-dir>
 *
 * Shoots the whole window (1440×900, both docks open) for every office level with the
 * teams it can really hold (one person, and a full office: 9 in the garage, 12 in the
 * office, 15 and 30 in the studio; see OFFICE_LEVELS in packages/shared/src/balance.ts),
 * by day and by night, in the light and the dark theme, in Russian and in English. Writes
 * `<locale>-<theme>-<office>-<team>-<time>.png` and an `index.md` listing them. The office
 * is the scripted one of the perf budget, everyone at their desk. Needs the same build as
 * budget.mjs (VITE_BACKEND=local VITE_PERF_HOOKS=1); PERF_CHROMIUM picks the browser.
 * Exits 1 when the page threw or an office never got drawn, so a broken set does not pass.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCALES = ['ru', 'en'];
const THEMES = ['light', 'dark'];
const OFFICES = [
  { name: 'garage', level: 1, teams: [1, 9] },
  { name: 'office', level: 2, teams: [1, 12] },
  { name: 'studio', level: 3, teams: [1, 15, 30] },
];
const TIMES = [
  { name: 'day', minutes: 11 * 60 },
  { name: 'night', minutes: 23 * 60 },
];

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(join(here, '..', 'dist'));
const out = resolve(process.argv[2] ?? 'screens');
await mkdir(out, { recursive: true });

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

const shots = [];
let pageErrors = 0;
/** Waits for `fn` in the page, failing with `what` rather than a bare timeout. */
async function waitFor(page, what, fn) {
  try {
    await page.waitForFunction(fn, undefined, { timeout: 20_000 });
  } catch {
    throw new Error(`timed out waiting for ${what}`);
  }
}
try {
  for (const locale of LOCALES) {
    for (const theme of THEMES) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.on('pageerror', (e) => {
        pageErrors++;
        console.error('page error:', e);
      });
      // The first-run screens are done, and the language and theme are the ones to shoot.
      await page.addInitScript(
        ({ locale, theme }) => {
          try {
            localStorage.setItem('agent-tycoon.onboarded', '1');
            localStorage.setItem('agent-tycoon.locale', locale);
            localStorage.setItem('agent-tycoon.ui', JSON.stringify({ theme, guideDone: true }));
          } catch {
            /* storage may be unavailable */
          }
        },
        { locale, theme },
      );
      await page.goto(`http://127.0.0.1:${port}/?q=high`);
      await waitFor(
        page,
        `the first frame (${locale}, ${theme})`,
        () => window.__perf?.stats()?.firstFrameAt > 0,
      );
      await page.evaluate(() => window.__perf.setQuality('high'));
      for (const office of OFFICES) {
        for (const team of office.teams) {
          for (const time of TIMES) {
            await page.evaluate(({ team, level, minutes }) => window.__perf.load(team, { level, minutes }), {
              team,
              level: office.level,
              minutes: time.minutes,
            });
            await waitFor(
              page,
              `the ${office.name} with ${team} (${locale}, ${theme}, ${time.name})`,
              () => window.__perf.sceneReadyMs() !== null,
            );
            // Let the cast sit down and the docks catch up with the new office.
            await page.waitForTimeout(1500);
            const file = `${locale}-${theme}-${office.name}-${team}-${time.name}.png`;
            await page.screenshot({ path: join(out, file) });
            shots.push({ file, locale, theme, office: office.name, team, time: time.name });
            console.log('saved', file);
          }
        }
      }
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

const rows = shots.map(
  (s) => `| ${s.locale} | ${s.theme} | ${s.office} | ${s.team} | ${s.time} | [${s.file}](${s.file}) |`,
);
await writeFile(
  join(out, 'index.md'),
  [
    '# Office screenshots',
    '',
    `Taken ${new Date().toISOString()} by \`apps/web/perf/screens.mjs\`: 1440×900, both docks open,`,
    'the scripted office of the perf budget with everyone at their desk.',
    '',
    '| Language | Theme | Office | Team | Time | File |',
    '| -------- | ----- | ------ | ---- | ---- | ---- |',
    ...rows,
    '',
  ].join('\n'),
);
console.log(`${shots.length} screenshots in ${out}`);
if (pageErrors > 0) {
  console.error(`${pageErrors} page error(s) while shooting: the set may not show the real office`);
  process.exit(1);
}
