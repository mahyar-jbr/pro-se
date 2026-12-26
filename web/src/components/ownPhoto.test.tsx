/** Tests for a person's own photo on its card: when it loads, what's there until then, and links that stop working. */
import { act, fireEvent, render } from "@testing-library/react";
import { ExhibitItem, ownPhoto } from "./casebits";

const link = (file: string, signature: string) => `https://files.example.test/evidence/${file}?X-Amz-Signature=${signature}`;

/** Says that the card has come into view, as the browser's own watch would. */
let comeIntoView: () => void;
beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly tell: (cards: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.tell([{ isIntersecting: false }]); // a browser always says where things are first
        comeIntoView = () => act(() => this.tell([{ isIntersecting: true }]));
      }
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function renderCard(photo: string, onPhotoFail?: () => void) {
  const card = (src: string) => (
    <ul>
      <ExhibitItem number={3} kind="photo" photo={src} onPhotoFail={onPhotoFail} title="Thermostat" status={{ tone: "done", text: "Read" }} />
    </ul>
  );
  const view = render(card(photo));
  const img = () => view.container.querySelector("img")!;
  return { img, src: () => img().getAttribute("src"), drawing: () => view.container.querySelector(".sb-doc__art"), give: (src: string) => view.rerender(card(src)) };
}

it("loads when its card comes into view, and the drawing stays until it has", () => {
  const { img, src, drawing } = renderCard(link("e3", "a"));
  expect(src()).toBeNull();
  comeIntoView();
  expect(src()).toBe(link("e3", "a"));
  expect(img().getAttribute("alt")).toBe(""); // the title beside it already names the file
  expect(drawing()).toBeTruthy();
  fireEvent.load(img());
  expect(drawing()).toBeNull();
});

it("doesn't load again when the same file has a fresh link, and does when it's another file", () => {
  const { img, src, drawing, give } = renderCard(link("e3", "a"));
  comeIntoView();
  fireEvent.load(img());
  give(link("e3", "b"));
  expect(src()).toBe(link("e3", "a"));
  expect(drawing()).toBeNull();
  give(link("e3-again", "c"));
  expect(drawing()).toBeTruthy();
  comeIntoView();
  expect(src()).toBe(link("e3-again", "c"));
});

it("keeps the drawing when it can't load, says so, and tries a fresh link", () => {
  const onFail = vi.fn();
  const { img, src, drawing, give } = renderCard(link("e3", "old"), onFail);
  comeIntoView();
  fireEvent.error(img());
  expect(onFail).toHaveBeenCalledTimes(1);
  expect(drawing()).toBeTruthy();
  give(link("e3", "new"));
  expect(src()).toBe(link("e3", "new"));
  fireEvent.load(img());
  expect(drawing()).toBeNull();
});

it("is only for photos: the sample has thumbnails, and a PDF keeps its drawing", () => {
  const signed = link("e1", "a");
  expect(ownPhoto({ fileUrl: signed, title: "Thermostat", contentType: "image/jpeg" })).toBe(signed);
  expect(ownPhoto({ fileUrl: signed, title: "Hydro bill", contentType: "application/pdf" })).toBeUndefined();
  expect(ownPhoto({ fileUrl: "/sample/exhibit-3.jpg", title: "Thermostat" })).toBeUndefined();
  expect(ownPhoto({ title: "Not read yet", contentType: "image/jpeg" })).toBeUndefined();
});
