/**
 * A double tap counts as one tap, and a key held down as one press. Many people double-tap by habit,
 * or because a hand shakes, and in a round the second tap undoes the first: the mic closes as it
 * opens, or opens again after Stop, and Pause lets the round go on.
 */
import { useRef, type KeyboardEvent, type MouseEvent } from "react";

/** As long as a double click usually takes. */
const SOON_MS = 500;
/** Kept small: on a small phone the mic's neighbours are 2px away from it. */
const NEAR_PX = 24;
/** What a tap can work. Not something that's off, so it answers the first tap once it's on. */
const ON = 'button:not([aria-disabled="true"]), a, .sb-scrim';

/** Handlers for the element around a screen. The sheets and dialogs it opens count as inside it. */
export function useOneTap() {
  const last = useRef<{ at: number; x: number; y: number; on: Element } | null>(null);
  return {
    onClickCapture(e: MouseEvent) {
      const { timeStamp: at, clientX: x, clientY: y } = e;
      if (e.detail === 0 || (!x && !y)) return; // a key's click, or one without a place
      const on = (e.target as Element).closest(ON);
      const before = last.current;
      if (on) last.current = { at, x, y, on };
      if (!before || at - before.at > SOON_MS) return;
      // The same button, whatever it says now, or what has come under the finger since
      if (on !== before.on && Math.hypot(x - before.x, y - before.y) > NEAR_PX) return;
      e.preventDefault();
      e.stopPropagation();
    },
    onKeyDownCapture(e: KeyboardEvent) {
      // A held Enter presses a button again and again. A held Space presses it once, when it's let go
      if (e.repeat && e.key === "Enter" && (e.target as Element).closest("button, a")) e.preventDefault();
    },
  };
}
