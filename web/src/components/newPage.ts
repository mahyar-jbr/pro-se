/**
 * Each new page says where you are. The tab's title names the screen ("Hearing pack | Pro Se"),
 * and after a move from another page, focus goes to the page's heading unless the page has already
 * put it somewhere (the answer box, a saved note). A screen reader then reads the new page's name,
 * and Tab carries on from the top of it. The first page you open leaves focus to the browser.
 */
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/** The landing's title, as in index.html, and the title of any page that doesn't name itself. */
export const HOME_TITLE = "Pro Se: rehearse your hearing out loud";

/**
 * Names the screen in the tab. Pass the screen's own fixed name, never anything the person typed
 * or uploaded (a case title, a name, an address, a file's name): tab titles end up in the
 * browser's history, on shared screens and in screen shares. Leaving the screen puts the landing's
 * title back.
 */
export function usePageTitle(name: string | null) {
  useEffect(() => {
    document.title = name ? `${name} | Pro Se` : HOME_TITLE;
    return () => {
      document.title = HOME_TITLE;
    };
  }, [name]);
}

/** After a move from another page, focus goes to the new page's heading when it's free. */
export function useNewPage() {
  const { pathname } = useLocation();
  const last = useRef<string | null>(null);
  useEffect(() => {
    // A real move, not a second run of the same page's effect
    const moved = last.current !== null && last.current !== pathname;
    last.current = pathname;
    if (!moved) return;
    // The page may still be loading: move once its heading is in
    const land = () => {
      const main = document.getElementById("main");
      const heading = main?.querySelector<HTMLElement>("h1");
      if (!main || !heading) return false;
      // Focus is free when it's nowhere, or still on the frame around the page (a footer link,
      // the app bar); a place the page chose, or an open dialog, keeps it
      const at = document.activeElement;
      const free = at === null || at === document.body || (!main.contains(at) && at.closest('[aria-modal="true"]') === null);
      if (free) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
      return true;
    };
    if (land()) return;
    const main = document.getElementById("main");
    if (!main) return;
    const watch = new MutationObserver(() => {
      if (land()) watch.disconnect();
    });
    watch.observe(main, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [pathname]);
}
