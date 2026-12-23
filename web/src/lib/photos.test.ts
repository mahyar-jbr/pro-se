/** Tests for photo preparation: size, quality steps, PDFs and refusals. */
import { FileProblem, MAX_PHOTO_BYTES, fileKind, fitWithin, jpegName, prepareFile, type PhotoTools } from "./photos";

/** A fake encoder: bigger pictures and higher quality make bigger files. */
function fakeTools(opts: { width: number; height: number; bytesPerPixelAtFull?: number; failDecode?: boolean }) {
  const calls: { width: number; height: number; quality: number }[] = [];
  let closed = false;
  const tools: PhotoTools = {
    async decode() {
      if (opts.failDecode) throw new Error("cannot decode");
      return { width: opts.width, height: opts.height, source: {} as CanvasImageSource, close: () => (closed = true) };
    },
    async encode(_source, width, height, quality) {
      calls.push({ width, height, quality });
      const size = Math.round(width * height * (opts.bytesPerPixelAtFull ?? 0.3) * quality);
      return new Blob([new Uint8Array(size)], { type: "image/jpeg" });
    },
  };
  return { tools, calls, isClosed: () => closed };
}

const file = (name: string, type: string, size = 10) => new File([new Uint8Array(size)], name, { type });

describe("fitWithin", () => {
  it("shrinks the long side to 2,000 px and keeps the shape", () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(1170, 2532)).toEqual({ width: 924, height: 2000 });
  });

  it("never makes small pictures bigger", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

describe("prepareFile", () => {
  it("turns an iPhone-size photo into a JPEG at 2,000 px, under 2 MB", async () => {
    const { tools, calls, isClosed } = fakeTools({ width: 4032, height: 3024 });
    const out = await prepareFile(file("IMG_0042.HEIC", "image/heic", 3_000_000), tools);
    expect(out.type).toBe("image/jpeg");
    expect(out.name).toBe("IMG_0042.jpg");
    expect(out.blob.size).toBeLessThanOrEqual(MAX_PHOTO_BYTES);
    expect(calls[0]).toMatchObject({ width: 2000, height: 1500 });
    expect(isClosed()).toBe(true);
  });

  it("lowers the quality, then the size, until it fits", async () => {
    const { tools, calls } = fakeTools({ width: 4032, height: 3024, bytesPerPixelAtFull: 1.2 });
    const out = await prepareFile(file("busy.jpg", "image/jpeg"), tools);
    expect(out.blob.size).toBeLessThanOrEqual(MAX_PHOTO_BYTES);
    expect(calls.length).toBeGreaterThan(3); // tried every quality at 2,000 px first
    expect(calls.at(-1)!.width).toBeLessThan(2000);
  });

  it("saves screenshots as JPEG too", async () => {
    const { tools } = fakeTools({ width: 1170, height: 2532 });
    const out = await prepareFile(file("Screenshot 2026-11-03.png", "image/png"), tools);
    expect(out).toMatchObject({ type: "image/jpeg", name: "Screenshot 2026-11-03.jpg" });
  });

  it("sends PDFs as they are, up to 10 MB", async () => {
    const pdf = file("hydro-bill.pdf", "application/pdf", 1000);
    expect(await prepareFile(pdf, fakeTools({ width: 1, height: 1 }).tools)).toEqual({ blob: pdf, name: "hydro-bill.pdf", type: "application/pdf" });
    await expect(prepareFile(file("big.pdf", "application/pdf", 11 * 1024 * 1024))).rejects.toThrow("This PDF is over 10 MB");
  });

  it("refuses other kinds of files plainly", async () => {
    const error = await prepareFile(file("notes.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).catch((e) => e);
    expect(error).toBeInstanceOf(FileProblem);
    expect(error.message).toBe("Pro\u00A0Se takes photos, screenshots and PDFs.");
  });

  it("says what to do when a photo can't be opened", async () => {
    const { tools } = fakeTools({ width: 1, height: 1, failDecode: true });
    await expect(prepareFile(file("odd.heic", "image/heic"), tools)).rejects.toThrow("Save it as a JPEG and try again.");
  });
});

describe("fileKind", () => {
  it.each([
    ["lease.pdf", "application/pdf", "pdf"], ["lease.pdf", "", "pdf"], ["1000012345", "image/jpeg", "photo"], ["scan.tiff", "", "photo"], ["IMG_1.HEIC", "image/heic", "photo"],
    ["texts.png", "image/png", "screenshot"], ["texts.PNG", "", "screenshot"], ["notes.docx", "", undefined], ["notes.txt", "text/plain", undefined],
  ])("%s (%s) is %s", (name, type, kind) => expect(fileKind(file(name, type))).toBe(kind));
});

describe("jpegName", () => {
  it("swaps the extension", () => {
    expect(jpegName("IMG_1.HEIC")).toBe("IMG_1.jpg");
    expect(jpegName("photo")).toBe("photo.jpg");
  });
});
