// The page's behaviour. Everything here is optional: with scripting off the page shows every
// picture and every panel, and the download buttons lead to the latest release page.
const RELEASES = 'Makkov-Office/agent-tycoon-releases';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// The download buttons point at the newest installer. The installer's name carries its
// version, so the address is read from GitHub; until it answers, and if it never does, the
// buttons lead to the latest release page.
fetch(`https://api.github.com/repos/${RELEASES}/releases/latest`, {
  headers: { accept: 'application/vnd.github+json' },
})
  .then((response) => (response.ok ? response.json() : null))
  .then((release) => {
    const installer = release?.assets?.find((asset) => /^Agent-Tycoon-Setup-.*\.exe$/.test(asset.name));
    if (!installer) return;
    const version = String(release.tag_name).replace(/^v/, '');
    for (const link of document.querySelectorAll('[data-download]')) {
      link.href = installer.browser_download_url;
      link.title = `Agent Tycoon ${version} for Windows, ${Math.round(installer.size / 1e6)} MB`;
    }
    for (const line of document.querySelectorAll('[data-version-line]')) {
      line.textContent = `Version ${version} is out for Windows.`;
    }
  })
  .catch(() => {});

// The demo is the game's own in-browser simulation and shares this site's storage: a first
// visit opens it in English, a language chosen inside the game is kept.
function prepareDemo() {
  try {
    if (!localStorage.getItem('agent-tycoon.locale')) localStorage.setItem('agent-tycoon.locale', 'en');
  } catch {
    /* storage may be unavailable */
  }
}
for (const link of document.querySelectorAll('[data-demo-link]')) link.addEventListener('click', prepareDemo);

// The bar leaves on the way down and returns on the way up.
const topBar = document.querySelector('[data-top]');
let lastY = scrollY;
addEventListener(
  'scroll',
  () => {
    const y = scrollY;
    topBar.classList.toggle('is-away', y > lastY && y > 240);
    lastY = y;
  },
  { passive: true },
);

// The recording: runs while it is on screen, and stops on request.
for (const figure of document.querySelectorAll('[data-loop]')) {
  const button = figure.querySelector('[data-loop-toggle]');
  const state = { seen: false, held: reducedMotion };
  const sync = () => {
    const run = state.seen && !state.held;
    figure.classList.toggle('is-running', run);
    for (const video of figure.querySelectorAll('video')) {
      if (run) video.play().catch(() => {});
      else video.pause();
    }
    button.textContent = state.held ? 'Play' : 'Pause';
  };
  button.addEventListener('click', () => {
    state.held = !state.held;
    sync();
  });
  new IntersectionObserver(([entry]) => {
    state.seen = entry.isIntersecting;
    sync();
  }).observe(figure);

  // "Play it here" swaps the recording for the game itself.
  const live = figure.querySelector('[data-play-live]');
  live?.addEventListener('click', () => {
    prepareDemo();
    const frame = document.createElement('iframe');
    frame.className = 'stage__media';
    frame.src = 'demo/';
    frame.title = 'Agent Tycoon, the demo office';
    frame.setAttribute('data-keep', '');
    frame.allow = 'autoplay';
    figure.querySelector('video')?.replaceWith(frame);
    figure.querySelector('.stage__controls')?.remove();
    figure.classList.remove('crt');
    frame.focus();
  });
}

// The workflow: the stage in the middle of the screen is the lit one, and the window shows its part.
const shot = document.querySelector('[data-flow-shot]');
const stages = [...document.querySelectorAll('[data-stages] > li')];
if (shot && stages.length) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        for (const stage of stages) stage.classList.toggle('is-on', stage === entry.target);
        shot.dataset.at = entry.target.dataset.stage;
      }
    },
    { rootMargin: '-45% 0px -45% 0px' },
  );
  for (const stage of stages) observer.observe(stage);
}

// The offices: tabs with arrow keys.
for (const root of document.querySelectorAll('[data-switch]')) {
  const tabs = [...root.querySelectorAll('[role="tab"]')];
  const select = (tab, focus) => {
    for (const other of tabs) {
      const on = other === tab;
      other.setAttribute('aria-selected', String(on));
      other.tabIndex = on ? 0 : -1;
      document.getElementById(other.getAttribute('aria-controls')).hidden = !on;
    }
    if (focus) tab.focus();
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab, false));
    tab.addEventListener('keydown', (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      select(tabs[(index + step + tabs.length) % tabs.length], true);
    });
  });
}
