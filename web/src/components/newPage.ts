/**
 * Each new page says where you are. It opens at its top, the tab's title names the screen
 * ("Hearing pack | Pro Se"), and after a move from another page, focus goes to the page's heading
 * unless the page has already put it somewhere (the answer box, a saved note). A screen reader then
 * reads the new page's name, and Tab carries on from the top of it. The first page you open leaves
 * focus to the browser. Back and forward return to the place you left.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigationType } from "react-router";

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

/** The case whose tabs this address shows: /cases/7, /cases/7/evidence, /cases/7/timeline or /cases/7/practice. */
const caseTabs = (pathname: string) => /^\/cases\/([^/]+)(?:\/(?:evidence|timeline|practice))?$/.exec(pathname)?.[1];

/** After a move from another page, the new page opens at its top, and focus goes to its heading when it's free. */
export function useNewPage() {
  const { pathname, key } = useLocation();
  // Back, forward and a reload go to the place the browser remembers
  const byHistory = useNavigationType() === "POP";
  const last = useRef<string | null>(null);

  // The window keeps its scroll from page to page, so a button at the foot of one would open the next
  // part-way down. This runs before the new page is drawn.
  useLayoutEffect(() => {
    if (byHistory) return;
    const page = document.documentElement;
    const id = caseTabs(pathname);
    const sameCase = id !== undefined && caseTabs(last.current ?? "") === id;
    const tabs = sameCase ? document.querySelector('[role="tablist"]') : null;
    // Another tab of the same case: the tabs stay where they are, or come back into the window if you were below them
    if (tabs) page.scrollTop += Math.min(0, tabs.getBoundingClientRect().top);
    else page.scrollTop = 0;
  }, [key, pathname, byHistory]);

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
      // Focus is free when it's nowhere, on the page as a whole (where Safari puts it when you press a
      // link or a button, and main stays from page to page), or still on the frame around the page (a
      // footer link, the app bar); a place the page chose, or an open dialog, keeps it
      const at = document.activeElement;
      const free = at === null || at === document.body || at === main || (!main.contains(at) && at.closest('[aria-modal="true"]') === null);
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

/** Where the window was on each page that loads first, by the page's place in the browser's history. */
const places = new Map<string, number>();

/**
 * For a page that loads before it can show itself. On the way back to one, the browser moves the
 * window while the page is still short, so you'd land near its top. This moves it to the place you
 * left, once the page is `ready`. A page you're new to has no such place.
 */
export function useReturnPlace(ready: boolean) {
  const { key } = useLocation();
  useLayoutEffect(() => {
    if (!ready) return;
    const page = document.documentElement;
    const left = places.get(key);
    if (left !== undefined) page.scrollTop = left;
    const note = () => places.set(key, page.scrollTop);
    note();
    // On the way out by history, the browser moves the window before the next page is in: that isn't your place
    const stop = () => window.removeEventListener("scroll", note);
    window.addEventListener("scroll", note, { passive: true });
    window.addEventListener("popstate", stop);
    return () => {
      stop();
      window.removeEventListener("popstate", stop);
    };
  }, [ready, key]);
}

/** What each page had open, by the page's place in the browser's history. */
const opened = new Map<string, string>();

/**
 * What a page has open, such as the pack's section, and how to open another. It starts with `first`,
 * and on the way back to the page it's the one you left open.
 */
export function useReturnOpen<T extends string>(first: T): [T, (id: T) => void] {
  const { key } = useLocation();
  const [now, setNow] = useState<{ key: string; id: T } | null>(null);
  const id = now?.key === key ? now.id : ((opened.get(key) as T | undefined) ?? first);
  const open = (next: T) => {
    opened.set(key, next);
    setNow({ key, id: next });
  };
  return [id, open];
}
