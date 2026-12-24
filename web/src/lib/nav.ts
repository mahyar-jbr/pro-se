/**
 * Screen moves slide: forward from the right, back from the left (styles/layout.css).
 * Links that move with a view transition mark their direction just before they go.
 */
export function markMove(direction: "forward" | "back"): void {
  document.documentElement.dataset.sbNav = direction;
}

/**
 * Opens another address in this tab, in place of this page: Back doesn't come here again, and what
 * opens has no way back to the tab this one came from.
 */
export function openHere(url: string): void {
  window.opener = null;
  window.location.replace(url);
}
