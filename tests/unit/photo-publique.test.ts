import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { pngTransparent, publicPhoto } from "@/lib/images/public-photo";
import { toJpeg } from "@/lib/services/marketing/social-images";

const GOOGLE = { maxBytes: 5 * 1024 * 1024, maxWidth: 2000, maxHeight: 2000, minSide: 250, quality: 88, png: true };

/** Moitié gauche bleue, moitié droite rouge ; `clear` : fond laissé transparent. */
async function photo(mime: "jpeg" | "png" | "webp", w = 600, h = 400, clear = false) {
  const c = createCanvas(w, h),
    g = c.getContext("2d");
  if (!clear) {
    g.fillStyle = "#0000ff";
    g.fillRect(0, 0, w / 2, h);
    g.fillStyle = "#ff0000";
    g.fillRect(w / 2, 0, w / 2, h);
  }
  return mime === "png" ? c.encode("png") : mime === "webp" ? c.encode("webp") : c.encode("jpeg", 90);
}

/** Bloc EXIF : orientation, et position GPS fictive reconnaissable. */
function withExif(jpeg: Buffer, orientation: number) {
  const tiff = Buffer.alloc(26);
  tiff.write("MM", 0, "latin1");
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff, Buffer.from("GPS-FICTIF-48.8")]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

async function pixel(data: Buffer, x: number, y: number) {
  const img = await loadImage(data);
  const c = createCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  return { w: img.width, h: img.height, rgb: [...c.getContext("2d").getImageData(x, y, 1, 1).data].slice(0, 3) };
}
const presDe = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 12);

describe("photo rendue publique (Google, Instagram, Facebook)", () => {
  it("un JPEG garde ses pixels mais perd le lieu de la prise de vue", async () => {
    const plain = await photo("jpeg");
    const sent = withExif(plain, 1);
    const out = await publicPhoto(sent, "image/jpeg", GOOGLE);
    expect(out!.mime).toBe("image/jpeg");
    expect(out!.data.includes("GPS-FICTIF")).toBe(false);
    expect(out!.data.includes("Exif")).toBe(false);
    expect(await pixel(out!.data, 20, 20)).toEqual(await pixel(plain, 20, 20));
    const meta = await toJpeg(sent, "image/jpeg");
    expect(meta!.includes("GPS-FICTIF")).toBe(false);
  });

  it("une photo prise de côté reste droite une fois ses informations retirées", async () => {
    const out = await publicPhoto(withExif(await photo("jpeg"), 6), "image/jpeg", GOOGLE);
    expect(out!.data.includes("GPS-FICTIF")).toBe(false);
    const haut = await pixel(out!.data, 200, 20);
    expect([haut.w, haut.h]).toEqual([400, 600]);
    expect(presDe(haut.rgb, [0, 0, 255])).toBe(true);
    expect(presDe((await pixel(out!.data, 200, 580)).rgb, [255, 0, 0])).toBe(true);
  });

  it("un fond transparent sort en blanc, jamais en noir", async () => {
    for (const m of ["png", "webp"] as const) {
      const src = await photo(m, 600, 400, true);
      for (const out of [(await publicPhoto(src, `image/${m}`, GOOGLE))!.data, (await toJpeg(src, `image/${m}`))!])
        expect((await pixel(out, 300, 200)).rgb).toEqual([255, 255, 255]);
    }
  });

  it("grande photo réduite, petite photo et photo incomplète refusées", async () => {
    const big = await publicPhoto(await photo("jpeg", 3000, 1500), "image/jpeg", GOOGLE);
    expect(await pixel(big!.data, 5, 5)).toMatchObject({ w: 2000, h: 1000 });
    expect(await publicPhoto(await photo("jpeg", 600, 200), "image/jpeg", GOOGLE)).toBeNull();
    for (const m of ["jpeg", "png", "webp"] as const) {
      const src = await photo(m);
      expect(await publicPhoto(src.subarray(0, Math.floor(src.length / 2)), `image/${m}`, GOOGLE)).toBeNull();
    }
    // Photo animée d'Android : le JPEG est entier, la vidéo qui le suit ne part pas.
    const live = Buffer.concat([await photo("jpeg"), Buffer.from("ftypmp42-video")]);
    expect((await publicPhoto(live, "image/jpeg", GOOGLE))!.data.includes("ftypmp42")).toBe(false);
  });

  it("fil Instagram : 4:5 à 1,91:1, recadrée au centre ; dans les limites, rien n'est coupé (tour 73)", async () => {
    // Bandes rouges en haut et en bas (ou sur les côtés) : la coupe doit être égale des deux côtés.
    const bands = async (w: number, h: number, edge: number, tall: boolean) => {
      const c = createCanvas(w, h);
      const g = c.getContext("2d");
      g.fillStyle = "#ff0000";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#0000ff";
      if (tall) g.fillRect(0, edge, w, h - 2 * edge);
      else g.fillRect(edge, 0, w - 2 * edge, h);
      return Buffer.from(await c.encode("jpeg", 95));
    };
    const blue = [0, 0, 254];
    // iPhone tenu debout (3:4), puis capture d'écran (9:16) et panorama (3:1).
    for (const [w, h, edge, tall] of [
      [1200, 1600, 40, true],
      [900, 1600, 220, true],
      [2400, 800, 420, false],
    ] as const) {
      const out = (await toJpeg(await bands(w, h, edge, tall), "image/jpeg", true))!;
      const { w: ow, h: oh, rgb } = await pixel(out, 2, 2);
      expect(ow / oh).toBeGreaterThanOrEqual(0.8);
      expect(ow / oh).toBeLessThanOrEqual(1.91);
      expect(presDe(rgb, blue)).toBe(true);
      expect(presDe((await pixel(out, ow - 3, oh - 3)).rgb, blue)).toBe(true);
    }
    const iphone = await photo("jpeg", 1200, 1600);
    expect(await pixel((await toJpeg(iphone, "image/jpeg", true))!, 2, 2)).toMatchObject({ w: 1200, h: 1500 });
    // Couchée par le téléphone : c'est la photo redressée qui compte.
    const turned = (await toJpeg(withExif(await photo("jpeg", 1600, 1200), 6), "image/jpeg", true))!;
    expect(await pixel(turned, 2, 2)).toMatchObject({ w: 1200, h: 1500 });
    // Facebook et stories : entière. Carrée : jamais touchée.
    expect(await pixel((await toJpeg(iphone, "image/jpeg"))!, 2, 2)).toMatchObject({ w: 1200, h: 1600 });
    const square = await photo("jpeg", 1000, 1000);
    expect(await pixel((await toJpeg(square, "image/jpeg", true))!, 2, 2)).toMatchObject({ w: 1000, h: 1000 });
  });

  it("PNG transparent reconnu sans décoder", async () => {
    const png = await photo("png");
    expect(pngTransparent(png)).toBe(true); // type 6 : points transparents possibles
    const opaque = Buffer.from(png);
    opaque[25] = 2;
    expect(pngTransparent(opaque)).toBe(false);
  });
});
