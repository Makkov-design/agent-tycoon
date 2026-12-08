# The website

The page at <https://makkov-design.github.io/agent-tycoon/>: plain HTML, CSS and one script, no
build step. `tokens.css` holds every colour and font, `base.css` the shared rules, `style.css`
the page. The pictures in `img/` are captured from the game (see `.github/assets/README.md`).

The Pages workflow (`.github/workflows/pages.yml`) publishes this folder and builds the game's
in-browser demo into `demo/` (ignored by git). To see the page locally with the demo:

```bash
VITE_BACKEND=local pnpm --filter @agent-tycoon/web exec vite build --base ./ --outDir ../../site/demo --emptyOutDir
npx serve site        # or any static file server
```

The download buttons ask GitHub for the newest installer in
[agent-tycoon-releases](https://github.com/Makkov-Office/agent-tycoon-releases) and fall back to
its latest release page, so the page never names a version.
