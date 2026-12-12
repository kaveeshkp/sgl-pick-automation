import { create } from "qrcode";
import { zlibSync } from "fflate";
function uint(n: number) {
  return new Uint8Array([
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
  ]);
}
function concat(...arrays: Uint8Array[]) {
  const result = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    result.set(a, at);
    at += a.length;
  }
  return result;
}
function chunk(name: string, data: Uint8Array) {
  const body = concat(new TextEncoder().encode(name), data);
  let crc = 0xffffffff;
  for (const b of body) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return concat(uint(data.length), body, uint((crc ^ 0xffffffff) >>> 0));
}
export function qrPNG(value: string): Uint8Array {
  const matrix = create(value, { errorCorrectionLevel: "M" }).modules,
    size = (matrix.size + 8) * 10,
    pixels = new Uint8Array(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const at = y * (size * 4 + 1);
    for (let x = 0; x < size; x++) {
      const r = Math.floor(y / 10) - 4,
        c = Math.floor(x / 10) - 4,
        dark =
          r >= 0 &&
          c >= 0 &&
          r < matrix.size &&
          c < matrix.size &&
          matrix.data[r * matrix.size + c],
        color = dark ? 0 : 255;
      pixels.set([color, color, color, 255], at + 1 + x * 4);
    }
  }
  return concat(
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk(
      "IHDR",
      concat(uint(size), uint(size), new Uint8Array([8, 6, 0, 0, 0])),
    ),
    chunk("IDAT", zlibSync(pixels)),
    chunk("IEND", new Uint8Array()),
  );
}
export function base64(bytes: Uint8Array) {
  let value = "";
  for (let i = 0; i < bytes.length; i += 8192)
    value += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(value);
}
