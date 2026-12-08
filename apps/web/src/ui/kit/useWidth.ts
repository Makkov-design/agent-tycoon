import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The width of an element in pixels, kept current as the window or a panel resizes, for a
 * chart that draws in real pixels rather than stretching a picture. While the element is hidden
 * (a closed tab) or where nothing can be measured, as in tests, it is `fallback`.
 */
export function useWidth<T extends HTMLElement>(fallback = 640) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}
