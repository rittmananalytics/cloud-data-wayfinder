import { useCallback, useState } from "react";

/** The width of an element, kept up to date. Give the returned ref to the element. */
export function useWidth(initial = 600): [(el: HTMLElement | null) => (() => void) | undefined, number] {
  const [width, setWidth] = useState(initial);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined;
    const measure = () => {
      const style = getComputedStyle(el);
      setWidth(Math.max(160, Math.floor(el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
