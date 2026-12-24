/** Tests for leaving a page for another address. */
import { openHere } from "./nav";

it("opens an address in this page's place, with no way back to the tab that opened this one", () => {
  window.opener = {};
  const pages = history.length;
  openHere("#a-file");
  expect(location.hash).toBe("#a-file");
  expect(history.length).toBe(pages);
  expect(window.opener).toBeNull();
});
