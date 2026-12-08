/**
 * Numbers for charts and tiles, written the way the interface's language writes them: «1 234»
 * in Russian, «1,234» in English, big ones short («12 тыс.», «12K»).
 */
const locale = (lang: string) => (lang === 'en' ? 'en-GB' : 'ru-RU');

/** A whole count: «1 234». */
export function formatCount(n: number, lang: string): string {
  return new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 0 }).format(n);
}

/** A count in a few characters: as it is below ten thousand, then «12 тыс.», «3,4 млн». */
export function formatCompact(n: number, lang: string): string {
  if (Math.abs(n) < 10_000) return formatCount(n, lang);
  return new Intl.NumberFormat(locale(lang), { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

/** Money at API prices, to the cent: «$1.23». */
export function formatUsd(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** Money on an axis, with no more digits than its step needs: «$0», «$0.25», «$5». */
export function formatUsdTick(n: number): string {
  if (Number.isInteger(n)) return `$${n}`;
  return `$${n.toFixed(Math.abs(n) < 1 ? 2 : 1)}`;
}

/**
 * A round top for a value axis and its ticks, from 0 up in two to four even steps of 1, 2, 2.5
 * or 5 times a power of ten: the closest top above `max`, the fewer ticks on a tie. `integer`
 * keeps the steps whole, for counts.
 */
export function niceScale(max: number, { integer = false } = {}): { top: number; ticks: number[] } {
  const want = Number.isFinite(max) && max > 0 ? max : 1;
  const from = Math.floor(Math.log10(want / 4));
  let best: { step: number; count: number } | null = null;
  for (let k = from; k <= from + 2; k++)
    for (const m of [1, 2, 2.5, 5]) {
      const step = Number((m * 10 ** k).toPrecision(12));
      if (integer && !Number.isInteger(step)) continue;
      const count = Math.max(1, Math.ceil(want / step - 1e-9));
      if (count > 4) continue;
      // One step only when nothing finer fits (a top of 1 for counts up to 1).
      const top = step * count;
      const better =
        !best ||
        (count >= 2 && best.count < 2) ||
        (count >= 2 === best.count >= 2 &&
          (top < best.step * best.count - 1e-9 ||
            (Math.abs(top - best.step * best.count) < 1e-9 && count < best.count)));
      if (better) best = { step, count };
    }
  const { step, count } = best ?? { step: want, count: 1 };
  const ticks = Array.from({ length: count + 1 }, (_, i) => Number((i * step).toPrecision(12)));
  return { top: ticks.at(-1)!, ticks };
}
