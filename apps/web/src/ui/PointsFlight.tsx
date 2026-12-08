import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Effect } from '@agent-tycoon/shared';
import { useGame } from '../state/store';
import { iconElement } from './Icon';

interface Flight {
  icon: 'design' | 'tech' | 'bug';
  text: string;
  cls: string;
}

function flightsOf(effects: Effect[]): Flight[] {
  const out: Flight[] = [];
  for (const effect of effects) {
    if (effect.kind !== 'points') continue;
    if (effect.points.design) out.push({ icon: 'design', text: `+${effect.points.design}`, cls: 'design' });
    if (effect.points.tech) out.push({ icon: 'tech', text: `+${effect.points.tech}`, cls: 'tech' });
    if (effect.points.bugs) out.push({ icon: 'bug', text: `+${effect.points.bugs}`, cls: 'bugs' });
  }
  return out;
}

/**
 * Points earned in the office fly from the stage into the project counter in the top bar,
 * which bumps when they land. Purely visual: watches the store's effects before the scene drains them.
 */
export function PointsFlight() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    return useGame.subscribe((next, prev) => {
      if (next.effects === prev.effects || next.effects.length <= prev.effects.length) return;
      const fresh = next.effects.slice(prev.effects.length);
      const host = hostRef.current;
      const target = document.querySelector<HTMLElement>('[data-counter="points"]');
      if (!host || !target) return;
      const from = host.getBoundingClientRect();
      // The chips start over the office, but live over the whole page: the stage clips its children
      // and the counter sits above it in the top bar.
      const stage = document.querySelector('.stage')?.getBoundingClientRect() ?? from;
      const to = target.getBoundingClientRect();
      flightsOf(fresh).forEach((flight, i) => {
        const el = document.createElement('span');
        el.className = `fly fly--${flight.cls}`;
        el.append(iconElement(flight.icon), ` ${flight.text}`);
        const x0 = stage.left - from.left + stage.width / 2 + (i - 1) * 40;
        const y0 = stage.top - from.top + stage.height * 0.45;
        el.style.left = `${x0}px`;
        el.style.top = `${y0}px`;
        host.appendChild(el);
        const dx = to.left + to.width / 2 - from.left - x0;
        const dy = to.top + to.height / 2 - from.top - y0;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            el.style.transform = `translate(${dx}px, ${dy}px) scale(0.5)`;
            el.style.opacity = '0';
          });
        });
        setTimeout(
          () => {
            el.remove();
            target.classList.remove('is-bump');
            void target.offsetWidth;
            target.classList.add('is-bump');
          },
          900 + i * 60,
        );
      });
    });
  }, []);

  // Mounted on the body, outside the clipped stage, so a chip can reach the counter in the top bar.
  return createPortal(
    <div className="flights" ref={hostRef} aria-hidden="true" data-testid="flights" />,
    document.body,
  );
}
