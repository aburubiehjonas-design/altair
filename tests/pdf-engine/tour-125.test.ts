/** Chantier 20, tour 125 : images d'une page dans « Modifier » (écrites sur place, rognées, au fond de la page). Documents fictifs. */
import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts } from "pdf-lib";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-t125", userId: "u-t125" };
const file = (bytes: Uint8Array) => ({ name: "a.pdf", bytes });

async function color(hex: string): Promise<Buffer> {
  const c = createCanvas(60, 60);
  const g = c.getContext("2d");
  g.fillStyle = hex;
  g.fillRect(0, 0, 60, 60);
  return c.encode("png");
}
type Block = { name: string; bbox: string; content: string };
/** Page de 400 × 400 points au contenu écrit à la main ; `/Rouge` et `/Bleu` : deux images. */
async function page(content: string, blocks: Block[] = [], after?: (d: PDFDocument) => PDFRawStream) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const font = await d.embedFont(StandardFonts.HelveticaBold);
  const images = { Rouge: await d.embedPng(await color("#e00000")), Bleu: await d.embedPng(await color("#0000e0")) };
  const x = Object.fromEntries(Object.entries(images).map(([k, v]) => [k, v.ref]));
  const res = d.context.obj({ XObject: x, Font: { F: font.ref }, ExtGState: { Clair: { ca: 0.3 } } });
  for (const b of blocks) {
    const s = d.context.flateStream(b.content, {
      Type: "XObject",
      Subtype: "Form",
      BBox: b.bbox.split(" ").map(Number),
      Resources: d.context.obj({
        XObject: { ...x },
        ColorSpace: { Vert: ["CalRGB", { WhitePoint: [0.95, 1, 1.09] }] },
      }),
    });
    res.lookup(PDFName.of("XObject"), PDFDict).set(PDFName.of(b.name), d.context.register(s));
  }
  p.node.set(PDFName.of("Resources"), res);
  const main = d.context.register(d.context.flateStream(content));
  p.node.set(PDFName.of("Contents"), after ? d.context.obj([main, d.context.register(after(d))]) : main);
  return d.save();
}
/** Carré vert de 2 × 2 points, écrit dans le contenu même. */
const GREEN = "BI /W 2 /H 2 /CS /RGB /BPC 8 /F /AHx ID 00c00000c00000c00000c000> EI";

/** Couleur dominante de la page en un point (fractions de la page). */
async function look(pdf: Uint8Array): Promise<(x: number, y: number) => string> {
  const shown = await loadImage(Buffer.from((await renderPage(file(pdf), 1)).image.split(",")[1]!, "base64"));
  const g = createCanvas(shown.width, shown.height).getContext("2d");
  g.drawImage(shown, 0, 0);
  return (x, y) => {
    const [a, b, c] = g.getImageData(Math.floor(x * shown.width), Math.floor(y * shown.height), 1, 1)
      .data as unknown as [number, number, number];
    if (a > 240 && b > 240 && c > 240) return "blanc";
    if (a < 40 && b < 40 && c < 40) return "noir";
    const strong = Math.max(a, b, c);
    const name = strong === a ? "rouge" : strong === b ? "vert" : "bleu";
    return Math.min(a, b, c) > 100 ? `${name} pâle` : name;
  };
}
const images = async (pdf: Uint8Array) =>
  (await renderPage(file(pdf), 1)).images.map((i) => ({
    k: i.k,
    at: [i.x, i.y, i.w, i.h].map((v) => Math.round(v * 100) / 100),
  }));
async function edit(pdf: Uint8Array, change: Record<string, unknown>, image?: Buffer) {
  const files = [file(pdf), ...(image ? [{ name: "i.png", bytes: new Uint8Array(image) }] : [])];
  const modifs = JSON.stringify([{ t: "image-doc", p: 1, ...change }]);
  const r = await runPdfTool(owner, "modifier", files, { modifs });
  expect(r.token, JSON.stringify(r.rejected)).toBeTruthy();
  return (await readResult(owner, r.token!, 0))!.data;
}

describe("images écrites dans le contenu même", () => {
  it("se proposent, se déplacent, se remplacent et se retirent", async () => {
    const pdf = await page(`q 100 0 0 100 40 260 cm ${GREEN} Q q 80 0 0 80 200 40 cm /Rouge Do Q`);
    expect(await images(pdf)).toEqual([
      { k: 0, at: [0.5, 0.7, 0.2, 0.2] },
      { k: 1, at: [0.1, 0.1, 0.25, 0.25] },
    ]);
    const moved = await look(await edit(pdf, { k: 1, x: 0.6, y: 0.1, w: 0.25, h: 0.25 }));
    expect([moved(0.72, 0.22), moved(0.2, 0.2), moved(0.6, 0.8)]).toEqual(["vert", "blanc", "rouge"]);
    const swapped = await look(
      await edit(pdf, { k: 1, x: 0.1, y: 0.1, w: 0.25, h: 0.25, i: 0 }, await color("#0000e0")),
    );
    expect(swapped(0.2, 0.2)).toBe("bleu");
    const gone = await edit(pdf, { k: 1, x: 0, y: 0, w: 0.1, h: 0.1, d: true });
    expect((await look(gone))(0.2, 0.2)).toBe("blanc");
    expect(await images(gone)).toHaveLength(1);
  });
  it("dans un bloc : sortie de son cadre avec sa couleur, citée par un nom que seul le bloc connaît", async () => {
    const mask = "BI /W 8 /H 1 /IM true /BPC 1 /F /AHx ID 00> EI";
    const content = `q /Vert cs 0 0.6 0 sc 60 0 0 60 10 10 cm ${mask} Q`;
    const pdf = await page("q 1 0 0 1 40 260 cm /B Do Q", [{ name: "B", bbox: "0 0 80 80", content }]);
    expect(await images(pdf)).toEqual([{ k: 0, at: [0.13, 0.18, 0.15, 0.15] }]);
    const at = await look(await edit(pdf, { k: 0, x: 0.6, y: 0.6, w: 0.2, h: 0.2 }));
    expect([at(0.7, 0.7), at(0.2, 0.25)]).toEqual(["vert", "blanc"]);
  });
});

describe("page dont un morceau de contenu est vide", () => {
  it("ses images se proposent quand même", async () => {
    const pdf = await page("q 100 0 0 100 40 260 cm /Rouge Do Q", [], (d) =>
      PDFRawStream.of(d.context.obj({ Filter: "FlateDecode", Length: 0 }), new Uint8Array()),
    );
    expect(await images(pdf)).toEqual([{ k: 0, at: [0.1, 0.1, 0.25, 0.25] }]);
  });
});

describe("une image déplacée garde son rang, ses réglages et son découpage", () => {
  it("un fond découpé à la page reste derrière le texte", async () => {
    // Le fond déborde de la page : seul ce qui s'en voit se saisit.
    const pdf = await page(
      "q 0 0 400 400 re W n q 480 0 0 480 -40 -40 cm /Rouge Do Q 0 g 100 100 200 200 re f Q BT /F 40 Tf 20 20 Td (Menu) Tj ET",
    );
    expect(await images(pdf)).toEqual([{ k: 0, at: [0, 0, 1, 1] }]);
    const at = await look(await edit(pdf, { k: 0, x: 0.05, y: 0, w: 1, h: 1 }));
    expect([at(0.5, 0.5), at(0.9, 0.9), at(0.02, 0.5)]).toEqual(["noir", "rouge", "blanc"]);
    const swapped = await look(await edit(pdf, { k: 0, x: 0, y: 0, w: 1, h: 1, i: 0 }, await color("#0000e0")));
    expect([swapped(0.5, 0.5), swapped(0.9, 0.9)]).toEqual(["noir", "bleu"]);
  });
  it("une photo rognée emporte son rognage et sa transparence ; la suite de la page ne change pas", async () => {
    const pdf = await page(
      [
        "q /Clair gs 0 0 1 rg 100 200 100 100 re W n q 300 0 0 300 0 100 cm /Rouge Do Q",
        // Même découpage et mêmes réglages qu'avant pour ce qui suit.
        "0 0 400 220 re f Q 0 g 300 0 50 50 re f",
      ].join("\n"),
    );
    expect(await images(pdf)).toEqual([{ k: 0, at: [0.25, 0.25, 0.25, 0.25] }]);
    const at = await look(await edit(pdf, { k: 0, x: 0.6, y: 0.6, w: 0.25, h: 0.25 }));
    expect([at(0.7, 0.7), at(0.55, 0.7), at(0.9, 0.7)]).toEqual(["rouge pâle", "blanc", "blanc"]);
    expect([at(0.3, 0.3), at(0.3, 0.47), at(0.3, 0.6), at(0.8, 0.95)]).toEqual(["blanc", "bleu pâle", "blanc", "noir"]);
  });
  it("une photo ronde reste ronde, dans la page comme dans un bloc", async () => {
    const round =
      "q 200 100 m 200 155 155 200 100 200 c 45 200 0 155 0 100 c 0 45 45 0 100 0 c 155 0 200 45 200 100 c h W n";
    const draw = `${round} 200 0 0 200 0 0 cm /Bleu Do Q`;
    const cases = [await page(draw), await page("/B Do", [{ name: "B", bbox: "0 0 400 400", content: draw }])];
    for (const pdf of cases) {
      expect(await images(pdf)).toEqual([{ k: 0, at: [0, 0.5, 0.5, 0.5] }]);
      const at = await look(await edit(pdf, { k: 0, x: 0.5, y: 0, w: 0.5, h: 0.5 }));
      expect([at(0.75, 0.25), at(0.52, 0.02), at(0.98, 0.48), at(0.25, 0.75)]).toEqual([
        "bleu",
        "blanc",
        "blanc",
        "blanc",
      ]);
    }
  });
  it("hors du cadre de son bloc : reposée juste après lui, sous le texte écrit ensuite", async () => {
    const block = { name: "B", bbox: "0 0 100 100", content: "q 200 0 0 200 0 0 cm /Bleu Do Q" };
    const pdf = await page("q /B Do Q 0 g 250 250 50 50 re f", [block]);
    expect(await images(pdf)).toEqual([{ k: 0, at: [0, 0.75, 0.25, 0.25] }]);
    const at = await look(await edit(pdf, { k: 0, x: 0.5, y: 0.1, w: 0.4, h: 0.4 }));
    expect([at(0.68, 0.32), at(0.85, 0.15), at(0.95, 0.3), at(0.1, 0.9)]).toEqual(["noir", "bleu", "blanc", "blanc"]);
  });
  it("instructions collées : l'image ne disparaît pas", async () => {
    const pdf = await page("q 400 0 0 400 0 0 cm/Rouge Do Q");
    expect((await look(await edit(pdf, { k: 0, x: 0.5, y: 0.5, w: 0.5, h: 0.5 })))(0.75, 0.75)).toBe("rouge");
  });
});

/** Bon fictif, quatre fois « Lefèvre » dans des écritures qui imitent la main, droites ou penchées : lu « Aefèvne », « Lefène »… */
const NAMES = [
  [0.4915, 0.207, 0.6378, 0.301],
  [0.4933, 0.406, 0.6409, 0.501],
  [0.5018, 0.63, 0.6119, 0.72],
  [0.494, 0.81, 0.6112, 0.893],
] as const;

it("« Caviarder » : un nom à la main très mal lu est noirci, le reste de la page non", async () => {
  const d = await PDFDocument.create();
  const image = await d.embedPng(readFileSync("tests/fixtures/caviarder/noms-fictifs-mal-lus.png"));
  d.addPage([595.4, 360]).drawImage(image, { x: 0, y: 0, width: 595.4, height: 360 });
  const r = await runPdfTool(owner, "caviarder", [file(await d.save())], { termes: "Lefèvre" });
  const at = await look((await readResult(owner, r.token!, 0))!.data);
  for (const [x0, y0, x1, y1] of NAMES) {
    let dark = 0;
    for (let i = 0; i < 20; i++)
      for (let j = 0; j < 10; j++)
        if (at(x0 + ((i + 0.5) * (x1 - x0)) / 20, y0 + ((j + 0.5) * (y1 - y0)) / 10) === "noir") dark++;
    expect(dark / 200, `nom en ${x0}, ${y0}`).toBeGreaterThan(0.7);
  }
  // Colonne de gauche, écrite à la machine : aucun aplat noir.
  for (const y of [0.229, 0.279, 0.429, 0.479, 0.629, 0.679, 0.829, 0.879])
    expect([0.1, 0.105, 0.11, 0.115, 0.12].every((x) => at(x, y) === "noir")).toBe(false);
  expect(r.files[0]!.checks.map((c) => c.label)).toContain("Écriture peu lisible, masquée par prudence");
});
