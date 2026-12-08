# Brand assets

Pictures the README and the repository's social preview use. Everything here is made from the
game itself or from the files in `src/`.

| File                               | What it is                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `mark.svg`, `icon-512.png`         | The mark: a pixel isometric office block with lit windows and a spark                  |
| `banner.png`, `social-preview.png` | Rendered from `src/card.html` (`?kind=banner` at 1600x520, `?kind=social` at 1280x640) |
| `office.gif`                       | A recording of the demo studio in the game                                             |
| `app.png`                          | The game window in the demo simulation                                                 |
| `daylight.png`, `offices.png`      | The office scene at three times of day and at its three sizes                          |

`src/logo.py` draws the mark on a 32x32 grid and writes the SVG, the PNG sizes and the Windows
icon (`apps/desktop/build/icon.ico`): `python3 .github/assets/src/logo.py <out-dir>` (needs
Pillow). The colours are the website's tokens (`site/tokens.css`): ember for the walls, acid for
the lit windows, the aubergine ground behind the app icon.

The screenshots come from the build the performance budget uses
(`pnpm --filter @agent-tycoon/web build:perf`), which loads a scripted office at a chosen size
and time of day; see `apps/web/perf/screens.mjs` for the same technique.

`social-preview.png` is uploaded by hand in the repository's Settings → General → Social preview.
