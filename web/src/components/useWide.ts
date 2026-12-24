/**
 * What the window has room for. Both follow it as it's resized, and are false where there's no
 * window to ask.
 */
import { useSyncExternalStore } from "react";

function media(text: string) {
  const query = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(text) : null);
  return {
    subscribe(onChange: () => void) {
      const mq = query();
      mq?.addEventListener("change", onChange);
      return () => mq?.removeEventListener("change", onChange);
    },
    matches: () => query()?.matches ?? false,
  };
}

const WIDE = media("(min-width: 960px)");
const SHORT = media("(max-height: 29.98rem)");

/** Laptop-wide (960px and up), where the binder lies open and screens show more side by side */
export function useWide(): boolean {
  return useSyncExternalStore(WIDE.subscribe, WIDE.matches, () => false);
}

/** Too short for a pinned bar: a phone on its side. The bar in components.css lets go at the same height. */
export function useShort(): boolean {
  return useSyncExternalStore(SHORT.subscribe, SHORT.matches, () => false);
}
