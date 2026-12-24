/** Wakes the backend for someone who has been reading for a while, or away. */
import { useEffect } from "react";
import { wakeBackend } from "./client";

/** What someone does on a page, or with it, before they press a button there. */
const SIGNS = ["pointermove", "pointerdown", "keydown"] as const;

/**
 * The backend sleeps after 5 quiet minutes, and people read a timeline or a score for longer. As they come
 * back to the page or touch anything on it, the backend is woken, so it's up, or nearly, by the time they
 * press Start. A page nobody touches lets it sleep: the free plan counts every hour it's awake.
 */
export function useAwakeBackend() {
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") wakeBackend();
    };
    document.addEventListener("visibilitychange", back);
    for (const sign of SIGNS) document.addEventListener(sign, wakeBackend, { passive: true });
    return () => {
      document.removeEventListener("visibilitychange", back);
      for (const sign of SIGNS) document.removeEventListener(sign, wakeBackend);
    };
  }, []);
}
