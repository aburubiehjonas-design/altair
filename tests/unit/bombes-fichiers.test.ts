import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { zipSync } from "fflate";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import {
  MAX_IMAGE_PIXELS,
  completePng,
  embedPngSafe,
  readImageHeader,
  safePngForPdf,
  safeToDecode,
  UnsafeImageError,
} from "@/lib/images/safe-image";
import { makeThumbnail } from "@/lib/files/thumb";
import { cutText } from "@/lib/pdf-engine/page-objects";
import { cleanPhotos } from "@/lib/pdf-engine/photo-metadata";
import { streamBytes } from "@/lib/pdf-engine/stream-bytes";
import { readXlsxSheets, XLSX_MAX_ENTRY_BYTES } from "@/lib/imports/price-list";

/**
 * Audit cyber du 20/12/2026 (CX-05, CX-06) : « bombes » de fichiers. Une image ou une archive minuscule qui demande des
 * gigaoctets une fois ouverte arrêtait le conteneur de l'application (2 Go) pour tous les restaurants. Mesures sur la copie
 * locale : PNG de 246 Ko (45 000 × 45 000) → 2,1 Go ; .xlsx de 1 Mo → 1,2 Go et 3,5 s bloquées ; PNG de 109 Ko dans un PDF
 * → 107 s bloquées. Ici, aucune image n'est décodée : seul l'en-tête est lu.
 */

const crc = (b: Buffer) => {
  let c = ~0;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
};
const chunk = (type: string, data: Buffer) => {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, c]);
};
/** PNG noir et blanc (1 bit) de w × h, très petit sur le disque. Seules quelques lignes sont écrites : l'en-tête suffit. */
function png(w: number, h: number, rows = h, noisy = false): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([1, 0, 0, 0, 0], 8);
  const line = Buffer.alloc(1 + Math.ceil(w / 8));
  const noise = (y: number) => Buffer.from(line.map((_, x) => (x ? (x * x * 31 + y * y * 17 + x * y) % 251 : 0)));
  const raw = Buffer.concat(Array.from({ length: Math.min(rows, h) }, (_, y) => (noisy ? noise(y) : line)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
function jpegHeader(w: number, h: number): Buffer {
  // SOI, APP0 (longueur 16), SOF0 (largeur/hauteur), EOI : assez pour lire la taille.
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.from([
    0xff,
    0xc0,
    0x00,
    0x11,
    8,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

describe("bombes d'images (CX-05)", () => {
  it("lit la taille dans l'en-tête sans décoder", () => {
    expect(readImageHeader(png(640, 480))).toEqual({ mime: "image/png", width: 640, height: 480 });
    expect(readImageHeader(jpegHeader(4032, 3024))).toEqual({ mime: "image/jpeg", width: 4032, height: 3024 });
    expect(readImageHeader(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
  });

  it("une photo de téléphone passe, une image géante est refusée", () => {
    expect(safeToDecode(jpegHeader(8064, 6048))).toBe(true); // 48 Mpx
    expect(safeToDecode(png(45_000, 45_000, 2))).toBe(false);
    expect(safeToDecode(png(20_000, 10))).toBe(false); // côté > 16 384
    expect(safeToDecode(jpegHeader(9000, 9000))).toBe(false); // 81 Mpx
    expect(9000 * 9000).toBeGreaterThan(MAX_IMAGE_PIXELS);
    expect(safeToDecode(Buffer.from("pas une image"))).toBe(false);
  });

  it("miniature : une image géante ne passe jamais par le décodeur", async () => {
    // Le chargement à froid du module natif ne fait pas partie de ce qu'on mesure
    // (il dépassait seul 2 s sur un runner CI chargé).
    await import("@napi-rs/canvas");
    const t = Date.now();
    expect(await makeThumbnail(png(45_000, 45_000, 2), "image/png", 200)).toBeNull();
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it("PDF : un PNG de plus de 12 Mpx n'est pas intégré (pdf-lib le décoderait en entier)", async () => {
    expect(safePngForPdf(png(400, 120))).toBe(true);
    expect(safePngForPdf(png(30_000, 30_000, 2))).toBe(false);
    const doc = await PDFDocument.create();
    await expect(embedPngSafe(doc, png(30_000, 30_000, 2))).rejects.toBeInstanceOf(UnsafeImageError);
    const ok = await embedPngSafe(doc, png(40, 20));
    expect(ok.width).toBe(40);
  });

  it("PDF : un PNG reçu incomplet est refusé (pdf-lib le lirait sans fin, serveur bloqué)", async () => {
    // Points tous différents : l'image occupe assez d'octets pour être coupée en plein milieu.
    const whole = png(200, 200, 200, true);
    expect(await completePng(whole)).not.toBeNull();
    const doc = await PDFDocument.create();
    for (const share of [0.3, 0.6, 0.95]) {
      const cut = whole.subarray(0, Math.floor(whole.length * share));
      expect(await completePng(cut)).toBeNull();
      await expect(embedPngSafe(doc, cut)).rejects.toBeInstanceOf(UnsafeImageError);
    }
    // Fin de fichier présente, mais image coupée : la longueur annoncée est juste, son contenu ne se déplie pas.
    const idat = whole.indexOf("IDAT");
    const half = Math.floor(whole.readUInt32BE(idat - 4) / 2);
    const holed = Buffer.concat([
      whole.subarray(0, idat - 4),
      Buffer.from([half >>> 24, (half >>> 16) & 255, (half >>> 8) & 255, half & 255]),
      whole.subarray(idat, idat + 4 + half),
      Buffer.alloc(4),
      whole.subarray(-12),
    ]);
    expect(await completePng(holed)).toBeNull();
  });
});

describe("bombes d'archives Excel (CX-06)", () => {
  /** .xlsx dont une feuille annonce plus que le plafond (taille réécrite dans l'archive : rien n'est réellement gros). */
  function xlsxDeclaring(size: number): Uint8Array {
    const z = Buffer.from(
      zipSync({
        "xl/workbook.xml": new TextEncoder().encode(
          '<workbook><sheets><sheet name="a" r:id="rId1"/></sheets></workbook>',
        ),
        "xl/worksheets/sheet1.xml": new TextEncoder().encode("<worksheet><sheetData/></worksheet>"),
      }),
    );
    // Taille non compressée du 2e fichier, dans son en-tête local et dans le répertoire central.
    let seen = 0;
    for (let i = 0; i + 4 < z.length; i++) {
      const sig = z.readUInt32LE(i);
      if (sig === 0x04034b50 && seen++ === 1) z.writeUInt32LE(size, i + 22);
      if (sig === 0x02014b50 && z.toString("latin1", i + 46, i + 46 + z.readUInt16LE(i + 28)).endsWith("sheet1.xml"))
        z.writeUInt32LE(size, i + 24);
    }
    return new Uint8Array(z);
  }

  it("refuse une feuille qui annonce plus que le plafond, sans la décompresser", () => {
    expect(() => readXlsxSheets(xlsxDeclaring(XLSX_MAX_ENTRY_BYTES + 1))).toThrow(/trop volumineux/);
  });
});

describe("flux d'un PDF décompressé avec un plafond (C13-058)", () => {
  const MO = 1024 * 1024;
  const flux = async (contenu: Uint8Array, filtre: string | string[], parms?: object) => {
    const doc = await PDFDocument.create();
    const dict = doc.context.obj({ Filter: filtre, ...(parms && { DecodeParms: parms }) } as never);
    return { doc, s: PDFRawStream.of(dict as never, contenu) };
  };
  const bombe = deflateSync(Buffer.alloc(80 * MO), { level: 9 });

  it("flux normal lu à l'identique, seul ou après un autre filtre, même abîmé à la fin", async () => {
    const texte = Buffer.from("BT /F1 12 Tf (Bonjour) Tj ET\n".repeat(200));
    const z = deflateSync(texte);
    expect(Buffer.from(streamBytes((await flux(z, "FlateDecode")).s)).equals(texte)).toBe(true);
    const hexa = Buffer.from(`${z.toString("hex")}>`);
    const { s } = await flux(hexa, ["ASCIIHexDecode", "FlateDecode"]);
    expect(Buffer.from(streamBytes(s)).equals(texte)).toBe(true);
    const abime = await flux(z.subarray(0, z.length - 4), "FlateDecode");
    expect(Buffer.from(streamBytes(abime.s)).equals(texte)).toBe(true);
    const brut = PDFRawStream.of((await PDFDocument.create()).context.obj({}) as never, texte);
    expect(Buffer.from(streamBytes(brut)).equals(texte)).toBe(true);
  });

  it("bombe refusée, y compris abîmée exprès ou cachée derrière un autre filtre", async () => {
    expect(bombe.length).toBeLessThan(100_000);
    for (const [b, f] of [
      [bombe, "FlateDecode"],
      [bombe.subarray(0, bombe.length - 4), "FlateDecode"],
      [deflateSync(bombe), ["FlateDecode", "FlateDecode"]],
      [Buffer.from(`${bombe.toString("hex")}>`), ["ASCIIHexDecode", "FlateDecode"]],
    ] as [Uint8Array, string | string[]][]) {
      const { s } = await flux(b, f);
      expect(() => streamBytes(s)).toThrow(/trop lourd/);
    }
    // Répétition simple (RunLength) : 128 octets pour 2.
    const { s } = await flux(Buffer.alloc(200_000, Buffer.from([129, 0])), "RunLengthDecode");
    expect(() => streamBytes(s, 5 * MO)).toThrow(/trop lourd/);
  });

  it("photo emballée dans une bombe : refusée avant d'être dépliée (C13-066)", async () => {
    const { doc, s } = await flux(bombe, ["FlateDecode", "DCTDecode"]);
    doc.context.register(s);
    expect(() => cleanPhotos(doc)).toThrow(/trop lourd/);
    // Une vraie photo emballée est toujours nettoyée.
    const photo = Buffer.from("ffd8ffe1000b457869660000475053ffd9", "hex");
    const vraie = await flux(deflateSync(photo), ["FlateDecode", "DCTDecode"]);
    const ref = vraie.doc.context.register(vraie.s);
    cleanPhotos(vraie.doc);
    const propre = vraie.doc.context.lookup(ref) as PDFRawStream;
    expect(Buffer.from(propre.contents).toString("hex")).toBe("ffd8ffd9");
    expect(String(propre.dict.get(PDFName.of("Filter")))).toBe("/DCTDecode");
  });

  it("page fabriquée : l'éditeur répond, le contenu n'est jamais ouvert en entier", async () => {
    const { doc, s } = await flux(bombe, "FlateDecode");
    const page = doc.addPage();
    page.node.set(PDFName.of("Contents"), doc.context.register(s));
    expect(() => cutText(page, [{ x: 0, y: 0, w: 1, h: 1 }])).toThrow(/trop lourd/);
  });
});
