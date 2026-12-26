import { crc32, deflateSync } from "node:zlib";

/** PNG valide (niveaux de gris, trait horizontal) pour tester les signatures tracées. Aucune donnée réelle. */
export function testPng(width = 120, height = 40): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width + 1) * height, 255);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    if (y === Math.floor(height / 2)) for (let x = 5; x < width - 5; x++) raw[y * (width + 1) + 1 + x] = 20;
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
export const testPngDataUrl = (w?: number, h?: number) =>
  `data:image/png;base64,${Buffer.from(testPng(w, h)).toString("base64")}`;

/** Petit JPEG entier (en-tête, points, fin), pour les photos de pointage. Aucune donnée réelle. */
export const testJpeg = () =>
  new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0,
    0x3f, 0, 0x55, 0xff, 0xd9,
  ]);
