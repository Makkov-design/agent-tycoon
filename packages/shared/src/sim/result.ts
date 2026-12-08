import type { Task } from '../types';

/**
 * Opening a task's result (decision 31): the server hands out the files committed on the
 * task's branch under `/result/<task id>/<path>`, so a web page an agent made opens in the
 * browser as a page, with its styles, scripts and pictures beside it.
 */
export const RESULT_PATH = '/result';

/** Where `path` of a task's result is served; every segment is escaped on its own. */
export function resultUrl(taskId: string, path: string): string {
  const segments = path.split('/').map(encodeURIComponent).join('/');
  return `${RESULT_PATH}/${encodeURIComponent(taskId)}/${segments}`;
}

const PAGE = /\.html?$/i;

/**
 * The page to open for a task's result: among the files its work added or changed, an
 * `index.html` nearest the top, otherwise the HTML file nearest the top; null when the work
 * touched no page (nothing to open in a browser).
 */
export function resultPage(task: Pick<Task, 'files'>): string | null {
  const pages = task.files.filter((f) => f.status !== 'deleted' && PAGE.test(f.path)).map((f) => f.path);
  const depth = (path: string) => path.split('/').length;
  const index = (path: string) => (/(^|\/)index\.html?$/i.test(path) ? 0 : 1);
  pages.sort((a, b) => index(a) - index(b) || depth(a) - depth(b) || a.localeCompare(b));
  return pages[0] ?? null;
}

/** Content types for the files a result page usually pulls in; anything else is plain bytes. */
const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  pdf: 'application/pdf',
};

export function resultContentType(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  return TYPES[ext] ?? 'application/octet-stream';
}
