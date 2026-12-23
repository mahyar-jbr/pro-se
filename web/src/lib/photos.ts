/**
 * Gets a file ready to upload. Photos and screenshots are decoded, shrunk so the
 * long side is at most 2,000 px, and saved again as JPEG under 2 MB. Saving
 * through a canvas keeps none of the original metadata, so GPS location is gone.
 * PDFs go as they are. Everything else is refused with a plain message.
 */
import type { UploadType } from "../../../api/contract";
import { LIMITS } from "../../../api/contract";
import { PRODUCT_NAME } from "../copy";

const MAX_SIDE = 2000;
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const QUALITIES = [0.86, 0.75, 0.62];

type Prepared = { blob: Blob; name: string; type: UploadType };

/** A problem with one file, with a message that is safe to show. */
export class FileProblem extends Error {}

type Decoded = { width: number; height: number; source: CanvasImageSource; close: () => void };

export type PhotoTools = {
  decode: (file: Blob) => Promise<Decoded>;
  encode: (source: CanvasImageSource, width: number, height: number, quality: number) => Promise<Blob>;
};

const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|gif|bmp|tiff?)$/i;

/** True for a PDF, by its type or its name. */
function isPdf(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

function isImage(file: File): boolean {
  return file.type.startsWith("image/") || IMAGE_EXT.test(file.name);
}

/** What a picked file is, by its type or its name: a PDF, a screenshot (PNG), a photo, or nothing we take. */
export function fileKind(file: File): "pdf" | "photo" | "screenshot" | undefined {
  if (isPdf(file)) return "pdf";
  if (!isImage(file)) return undefined;
  return file.type === "image/png" || /\.png$/i.test(file.name) ? "screenshot" : "photo";
}

/** The largest size with the same shape whose long side is at most `max`. */
export function fitWithin(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The file name with a .jpg ending, for a photo saved again as JPEG. */
export function jpegName(name: string): string {
  const base = name.replace(/\.[^.]+$/, "") || "photo";
  return `${base}.jpg`;
}

/** The real decoder and encoder: createImageBitmap and a canvas. */
const browserTools: PhotoTools = {
  async decode(file) {
    // Applies the photo's own rotation, so the saved copy is the right way up.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
  },
  encode(source, width, height, quality) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return Promise.reject(new Error("No canvas"));
    ctx.fillStyle = "#ffffff"; // transparent screenshots get a white page, not black
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Encode failed"))), "image/jpeg", quality),
    );
  },
};

/** Gets one file ready to upload, or throws a FileProblem with a plain message. */
export async function prepareFile(file: File, tools: PhotoTools = browserTools): Promise<Prepared> {
  if (isPdf(file)) {
    if (file.size > LIMITS.maxFileBytes) throw new FileProblem("This PDF is over 10 MB. Save it smaller, or split it in two.");
    return { blob: file, name: file.name, type: "application/pdf" };
  }
  if (!isImage(file)) throw new FileProblem(`${PRODUCT_NAME} takes photos, screenshots and PDFs.`);

  let decoded: Decoded;
  try {
    decoded = await tools.decode(file);
  } catch {
    throw new FileProblem("This photo couldn't be opened here. Save it as a JPEG and try again.");
  }
  try {
    let size = fitWithin(decoded.width, decoded.height);
    for (let attempt = 0; attempt < 4; attempt++) {
      for (const quality of QUALITIES) {
        const blob = await tools.encode(decoded.source, size.width, size.height, quality);
        if (blob.size <= MAX_PHOTO_BYTES) return { blob, name: jpegName(file.name), type: "image/jpeg" };
      }
      size = { width: Math.round(size.width * 0.8), height: Math.round(size.height * 0.8) };
    }
    throw new FileProblem("This photo is too detailed to shrink. Try a screenshot of it instead.");
  } finally {
    decoded.close();
  }
}

/** Bind the storage form to the exact prepared file, and reuse its exhibit on retry. */
export async function fileSha256(file: Blob): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
