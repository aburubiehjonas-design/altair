/** Tour 34 : photo presque sans texte en PowerPoint, images JPEG 2000 ouvrables partout, commentaires restants annoncés. */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { unzipSync } from "fflate";
import { PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour34", userId: "u-tour34" };
const N = (s: string) => PDFName.of(s);
async function run(tool: string, bytes: Uint8Array, options: Record<string, string> = {}) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options);
  expect(r.verdict, JSON.stringify([r.rejected, r.files])).not.toBe("echec");
  return { data: (await readResult(owner, r.token!, 0))!.data, notes: r.notes.join(" ") };
}

/** Photo fictive : dégradé et disque rouge, sans un mot. */
function photo(): Buffer {
  const g = createCanvas(600, 400).getContext("2d");
  const sky = g.createLinearGradient(0, 0, 600, 400);
  sky.addColorStop(0, "#2060c0");
  sky.addColorStop(1, "#f0d080");
  g.fillStyle = sky;
  g.fillRect(0, 0, 600, 400);
  g.fillStyle = "#c02020";
  g.beginPath();
  g.arc(300, 200, 90, 0, 7);
  g.fill();
  return g.canvas.toBuffer("image/jpeg", 88);
}

/** Carré de 16 points sur 16, rouge uni, en JPEG 2000 (le canevas ne sait pas en écrire). */
const RED_JP2 =
  "AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAEAAAABAAAwcHAAAAAAAPY29scgEAAAAAABAAAACtanAyY/9P/1EALwAAAAAAEAAAABAAAAAAAAAAAAAAABAAAAAQAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAQEBAAB/1wAEEBASEhQSEhQSEhQSEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAAKQAB/5PPtAgCt8+0CAgfz7QICB+AgICAgICAgICAgID/2Q==";

describe("« PDF en PowerPoint » d'une page de photo", () => {
  it.each(["", "Carte du soir"])("texte « %s » : une diapositive avec la photo", async (text) => {
    const d = await PDFDocument.create();
    const p = d.addPage([595, 842]);
    p.drawImage(await d.embedJpg(photo()), { x: 70, y: 400, width: 450, height: 300 });
    if (text) p.drawText(text, { x: 70, y: 350, size: 20, font: await d.embedFont(StandardFonts.Helvetica) });
    const { data, notes } = await run("pdf-vers-powerpoint", await d.save());
    const zip = unzipSync(data);
    expect(Object.keys(zip).some((n) => n.startsWith("ppt/media/"))).toBe(true);
    const slide = Buffer.from(zip["ppt/slides/slide1.xml"]!)
      .toString("utf8")
      .replace(/<[^>]+>/g, "");
    expect(slide.replace(/\s/g, "")).toContain(text.replace(/\s/g, ""));
    expect(notes.includes("Aucun texte n'a été trouvé")).toBe(!text);
  });
});

it("« Extraire les images » : une image JPEG 2000 sort en PNG, avec ses couleurs", async () => {
  const d = await PDFDocument.create();
  const p = d.addPage([200, 200]);
  const bytes = Buffer.from(RED_JP2, "base64");
  const dict = d.context.obj({
    Type: "XObject",
    Subtype: "Image",
    Width: 16,
    Height: 16,
    Filter: "JPXDecode",
    Length: bytes.length,
  });
  p.node.setXObject(N("I"), d.context.register(PDFRawStream.of(dict, bytes)));
  p.node.addContentStream(d.context.register(d.context.stream("q 100 0 0 100 50 50 cm /I Do Q")));
  const files = Object.entries(unzipSync((await run("extraire-images", await d.save())).data));
  expect(files.map(([n]) => n)).toEqual(["a-000.png"]);
  const img = await loadImage(Buffer.from(files[0]![1]));
  const g = createCanvas(16, 16).getContext("2d");
  g.drawImage(img, 0, 0);
  const [r, v, b] = g.getImageData(8, 8, 1, 1).data;
  expect([r! > 180, v! < 60, b! < 60]).toEqual([true, true, true]);
});

describe("commentaires restés dans un document à envoyer", () => {
  async function contract(comment: string | null) {
    const d = await PDFDocument.create();
    const p = d.addPage([595, 842]);
    p.drawText("Contrat de bail", { x: 60, y: 760, size: 18, font: await d.embedFont(StandardFonts.Helvetica) });
    const link = { Type: "Annot", Subtype: "Link", Rect: [60, 300, 200, 320], Contents: PDFString.of("Site") };
    const note = {
      Type: "Annot",
      Subtype: "Text",
      Rect: [500, 700, 520, 720],
      Contents: PDFHexString.fromText(comment ?? ""),
      T: PDFHexString.fromText("Gérante"),
    };
    p.node.set(N("Annots"), d.context.obj([link, note]));
    return d.save();
  }
  it.each(["assainir", "metadonnees"])("« %s » les annonce, avec la page", async (tool) => {
    const { data, notes } = await run(tool, await contract("À négocier"));
    expect(notes).toContain("1 commentaire reste lisible dans le fichier (page 1)");
    expect(Buffer.from(data).toString("latin1")).not.toContain(PDFHexString.fromText("Gérante").asString());
    expect((await run(tool, await contract(null))).notes).not.toContain("commentaire");
  });
});
