import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_PAGES, pdfDePhotos, reunirPhotos } from "@/lib/web/photos-pdf";

vi.mock("@/lib/web/shrink-photo", () => ({ preparerPhotos: vi.fn() }));
const { preparerPhotos } = await import("@/lib/web/shrink-photo");
const prepare = vi.mocked(preparerPhotos);

/** En-tête JPEG minimal (taille lue par pdf-lib), suivi de `poids` octets. */
const jpeg = (w: number, h: number, poids = 0) =>
  new Uint8Array([
    ...[0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255],
    ...[0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xd9],
    ...new Uint8Array(poids),
  ]);
const photo = (n: number) => new File([jpeg(300, 400)], `bail-${n}.jpg`, { type: "image/jpeg" });
const photos = (n: number) => Array.from({ length: n }, (_, i) => photo(i + 1));
/** Chaque photo pèse `poids(essai)` octets une fois réduite. */
const reduit = (poids: (essai: number) => number) => {
  let essai = 0;
  prepare.mockImplementation(async (files, o) => {
    const p = poids(essai++);
    for (const f of files ?? []) await o.prete(new Blob([jpeg(300, 400, p)], { type: "image/jpeg" }), f);
    return null;
  });
};
afterEach(() => prepare.mockReset());

describe("photos d'un même papier réunies (C05-039)", () => {
  it("une page A4 par photo, dans l'ordre, en largeur si la photo l'est", async () => {
    const doc = await PDFDocument.load(await pdfDePhotos([jpeg(300, 400), jpeg(400, 300), jpeg(300, 400)]));
    expect(doc.getPages().map((p) => (p.getWidth() > p.getHeight() ? "largeur" : "hauteur"))).toEqual([
      "hauteur",
      "largeur",
      "hauteur",
    ]);
  });
  it("trois photos donnent un seul PDF de trois pages, au nom de la première", async () => {
    reduit(() => 0);
    const r = await reunirPhotos(photos(3));
    if (!("file" in r)) throw new Error(r.probleme);
    expect(r.file).toMatchObject({ name: "bail-1.pdf", type: "application/pdf" });
    expect((await PDFDocument.load(await r.file.arrayBuffer())).getPageCount()).toBe(3);
  });
  it("trop lourd : réduit davantage, puis le dit au lieu d'envoyer un document refusé", async () => {
    reduit((essai) => (essai ? 100_000 : 2_000_000));
    expect(await reunirPhotos(photos(3))).toHaveProperty("file");
    expect(prepare).toHaveBeenCalledTimes(2);
    reduit(() => 2_000_000);
    expect(await reunirPhotos(photos(3))).toEqual({ probleme: expect.stringContaining("trop lourdes") });
  });
  it("une photo illisible ou trop de pages : aucun document incomplet", async () => {
    prepare.mockResolvedValue("« bail-2.jpg » n'est pas lisible.");
    expect(await reunirPhotos(photos(2))).toEqual({ probleme: "« bail-2.jpg » n'est pas lisible." });
    expect(await reunirPhotos(photos(MAX_PAGES + 1))).toEqual({
      probleme: expect.stringContaining("12 pages au plus"),
    });
  });
});
