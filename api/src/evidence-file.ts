import { crc32 } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { LIMITS, type UploadType } from "../contract.ts";
import { EvidenceFileError } from "./evidence-storage.ts";

function validJpeg(bytes: Buffer): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return false;
  let foundFrame = false;
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length - 2) return false;
    if (marker === 0xda) return foundFrame && length >= 6 && offset + length < bytes.length - 2;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 11 || !bytes.readUInt16BE(offset + 3) || !bytes.readUInt16BE(offset + 5)) return false;
      foundFrame = true;
    }
    offset += length;
  }
  return false;
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function validPng(bytes: Buffer): boolean {
  if (!bytes.subarray(0, 8).equals(pngSignature)) return false;
  let data = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) return false;
    if (offset === 8 && (type !== "IHDR" || length !== 13 ||
      !bytes.readUInt32BE(offset + 8) || !bytes.readUInt32BE(offset + 12))) return false;
    if (type === "IDAT" && length > 0) data = true;
    if (type === "IEND") return data && length === 0 && end + 4 === bytes.length;
    offset = end + 4;
  }
  return false;
}

function validWebp(bytes: Buffer): boolean {
  if (bytes.length < 20 || bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 12) !== "WEBP" || bytes.readUInt32LE(4) + 8 !== bytes.length) return false;
  let image = false;
  let offset = 12;
  for (; offset + 8 <= bytes.length;) {
    const type = bytes.toString("ascii", offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > bytes.length) return false;
    if (type === "VP8 ") image = length >= 10 && bytes.subarray(start + 3, start + 6).equals(Buffer.from([0x9d, 0x01, 0x2a]));
    else if (type === "VP8L") image = length >= 5 && bytes[start] === 0x2f;
    else if (type === "ANMF") {
      // Extended animated WebP stores its image chunk inside each frame.
      if (length < 24 || !["VP8 ", "VP8L", "ALPH"].includes(bytes.toString("ascii", start + 16, start + 20))) return false;
      image = true;
    }
    offset = start + length + (length % 2);
  }
  return image && offset === bytes.length;
}

const images = { "image/jpeg": validJpeg, "image/png": validPng, "image/webp": validWebp };

export async function validateEvidenceFile(input: Uint8Array, type: UploadType): Promise<void> {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (!bytes.length || bytes.length > LIMITS.maxFileBytes) throw new EvidenceFileError("unreadable");

  if (type === "application/pdf") {
    if (!/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(bytes.toString("ascii", 0, 12)) ||
      !/%%EOF[\x00\t\n\f\r ]*$/.test(bytes.toString("ascii", Math.max(0, bytes.length - 1024)))) {
      throw new EvidenceFileError("unreadable");
    }
    let pages: number;
    try {
      const document = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
      pages = document.getPageCount();
    } catch {
      throw new EvidenceFileError("unreadable");
    }
    if (pages > LIMITS.maxPdfPages) throw new EvidenceFileError("too_many_pages");
    if (pages === 0) throw new EvidenceFileError("unreadable");
  } else if (!images[type](bytes)) {
    throw new EvidenceFileError("unreadable");
  }
}
