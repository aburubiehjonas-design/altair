import { expect, it } from "vitest";
import { cleanJpeg, cleanJpx, hasPhotoTraces } from "@/lib/pdf-engine/photo-metadata";

const seg = (marker: number, body: string) =>
  Buffer.concat([
    Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]),
    Buffer.from(body, "latin1"),
  ]);
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const jfif = seg(0xe0, "JFIF\0....");
const icc = seg(0xe2, "ICC_PROFILE\0profil");
const adobe = seg(0xee, "Adobe.....");
const table = seg(0xdb, "table");
const scan = Buffer.concat([seg(0xda, "scan"), Buffer.from([1, 0xff, 0, 2, 0xff, 0xd3, 4])]);

it("JPEG : auteur, lieu, retouches et vignettes retirés ; image, couleurs et profil gardés à l'octet près", () => {
  const dirty = Buffer.concat([
    ...[SOI, jfif, seg(0xe1, "Exif\0\0GPS 48.85"), seg(0xe1, "http://ns.adobe.com/xap/1.0/\0<x/>"), icc],
    ...[seg(0xed, "Photoshop 3.0\0IPTC"), seg(0xfe, "Photo de Paul"), adobe, table, scan],
    ...[seg(0xfe, "entre deux passes"), scan, EOI, Buffer.from("Exif\0\0vignette cachée")],
  ]);
  expect(hasPhotoTraces(dirty)).toBe(true);
  expect(Buffer.from(cleanJpeg(dirty))).toEqual(Buffer.concat([SOI, jfif, icc, adobe, table, scan, scan, EOI]));
});

it("JPEG déjà propre, coupé ou illisible : rendu sans rien perdre", () => {
  for (const b of [
    Buffer.concat([SOI, jfif, table, scan, EOI]),
    Buffer.concat([SOI, table, scan]),
    Buffer.concat([SOI, table, Buffer.from([0xff, 0xdb, 0xff, 0xff, 1])]),
    Buffer.concat([SOI, table, Buffer.from([5, 6, 7])]),
    Buffer.from("autre chose"),
  ])
    expect(Buffer.from(cleanJpeg(b))).toEqual(b);
});

it("JPEG 2000 : boîtes d'informations retirées, image gardée", () => {
  const box = (type: string, body: string, size = 8 + body.length) => {
    const h = Buffer.alloc(4);
    h.writeUInt32BE(size);
    return Buffer.concat([h, Buffer.from(type + body, "latin1")]);
  };
  const [head, last] = [box("jP  ", "\r\n\x87\n"), box("jp2c", "image", 0)];
  const dirty = Buffer.concat([head, box("xml ", "<auteur/>"), box("uuid", "lieu"), last]);
  expect(Buffer.from(cleanJpx(dirty))).toEqual(Buffer.concat([head, last]));
});
