import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { PDFDict, PDFDocument, PDFName, PDFString, StandardFonts, type PDFPage } from "pdf-lib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

// Chantier 20, tour 45 : 513 PDF publics d'une dizaine de logiciels passés dans les outils ; les écarts trouvés, refaits ici.
const owner = { organizationId: "org-45", userId: "user-45" };
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "altair-45-"));
  process.env.ALTAIR_PDF_WORK_DIR = dir;
});
afterAll(() => {
  delete process.env.ALTAIR_PDF_WORK_DIR;
  rmSync(dir, { recursive: true, force: true });
});

const run = (tool: string, bytes: Uint8Array, options: Record<string, string> = {}) =>
  runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], options);
const first = async (r: Awaited<ReturnType<typeof run>>) => {
  expect(r.rejected).toEqual([]);
  return new Uint8Array((await readResult(owner, r.token!, 0))!.data);
};
const wordOf = async (bytes: Uint8Array) =>
  strFromU8(unzipSync(await first(await run("pdf-vers-word", bytes)))["word/document.xml"]!);

const stream = (body: string, dict = "") => `<<${dict}/Length ${body.length}>>stream\n${body}\nendstream`;
/** PDF écrit à la main, objet par objet : 1 est le catalogue. */
function raw(objects: string[], header = "%PDF-1.4", trailer = ""): Uint8Array {
  let out = `${header}\n`;
  const at = objects.map((o, i) => {
    const from = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return from;
  });
  const table = at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}`;
  const start = out.indexOf("xref\n0 ");
  return Buffer.from(
    `${out}trailer\n<</Size ${objects.length + 1}/Root 1 0 R${trailer}>>\nstartxref\n${start}\n%%EOF`,
    "latin1",
  );
}
const HELVETICA = "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>";
const line = (text: string) => stream(`BT /F 12 Tf 50 700 Td (${text}) Tj ET`);
const leaf = (box = "0 0 595 842") =>
  `<</Type/Page/Parent 2 0 R/MediaBox[${box}]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>`;
const TREE = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>"];

it("nombres écrits « 595. » ou « 00.5 » : le document s'ouvre", async () => {
  const bytes = raw([...TREE, leaf("0. -0. 595. 0842."), line("Facture du restaurant 169,12"), HELVETICA]);
  for (const tool of ["metadonnees", "pdf-vers-texte"]) await first(await run(tool, bytes));
});

it("en-tête abîmé et page écrite dans la liste même : modifiés comme les autres", async () => {
  const odd = raw([...TREE, leaf(), line("Facture du restaurant 169,12"), HELVETICA], "%PDF-a.b");
  const direct = raw([TREE[0]!, `<</Type/Pages/Kids[${leaf()}]/Count 1>>`, "null", line("Bonjour"), HELVETICA]);
  for (const bytes of [odd, direct]) {
    await first(await run("numeroter", bytes));
    // Aucun mot trouvé : l'outil le dit, il ne s'arrête pas sur une erreur.
    expect((await run("caviarder", bytes, { termes: "Durand" })).notes[0]).toContain("Aucun de ces mots");
  }
});

it("PDF protégé par un certificat : le message le dit", async () => {
  const lock = "<</Filter/Adobe.PubSec/SubFilter/adbe.pkcs7.s5/V 4/Length 128>>";
  const bytes = raw([...TREE, leaf(), line("x"), HELVETICA, lock], "%PDF-1.6", "/Encrypt 6 0 R/ID[<00><00>]");
  await expect(run("metadonnees", bytes)).rejects.toThrow(/certificat/);
});

it("« Compresser » : une police que Ghostscript abîme garde son texte", async () => {
  const text = "Facture du restaurant, total de 169,12 euros";
  const chars = [...new Set(text)];
  const hex = (n: number, size: number) => n.toString(16).padStart(size, "0");
  const map = chars.map((c, i) => `<${hex(i + 1, 2)}> <${hex(c.charCodeAt(0), 4)}>`).join("\n");
  const cmap = `begincmap 1 begincodespacerange <00> <FF> endcodespacerange ${chars.length} beginbfchar\n${map}\nendbfchar endcmap`;
  // Tous les signes portent le même nom : seule la table du document dit quelle lettre est laquelle.
  const names = chars.map(() => "/bullet").join(" ");
  const font = `<</Type/Font/Subtype/Type1/BaseFont/Helvetica/FirstChar 1/LastChar ${chars.length}/Widths[${chars.map(() => 500).join(" ")}]/Encoding<</Differences[1 ${names}]>>/ToUnicode 6 0 R>>`;
  // Commentaires qui ne se tassent pas : Ghostscript les retire, sa version est donc la plus légère.
  const filler = Array.from(
    { length: 400 },
    (_, i) => `% ${createHash("sha256").update(String(i)).digest("hex")}`,
  ).join("\n");
  const codes = [...text].map((c) => hex(chars.indexOf(c) + 1, 2)).join("");
  const page = stream(`BT /F 12 Tf 50 700 Td <${codes}> Tj ET\n${filler}`);
  const small = await first(await run("compresser", raw([...TREE, leaf(), page, font, stream(cmap)])));
  const read = await first(await run("pdf-vers-texte", small));
  expect(strFromU8(read)).toContain(text);
});

const blank = async (draw: (page: PDFPage, width: (t: string, size: number) => number) => void) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.setFont(font);
  draw(page, (t, size) => font.widthOfTextAtSize(t, size));
  return doc;
};

it("« Assainir » : la bulle d'une pièce jointe part avec elle, et son fichier", async () => {
  const doc = await blank((p) => p.drawText("Contrat du restaurant", { x: 50, y: 700, size: 12 }));
  const { context } = doc;
  const file = context.register(context.flateStream("secret du fichier", { Type: "EmbeddedFile" }));
  const spec = context.obj({ Type: "Filespec", F: PDFString.of("a.csv"), EF: { F: file } });
  const note = context.register(
    context.obj({ Type: "Annot", Subtype: "FileAttachment", Rect: [10, 10, 30, 30], FS: spec }),
  );
  const popup = context.register(
    context.obj({ Type: "Annot", Subtype: "Popup", Rect: [40, 10, 90, 30], Parent: note }),
  );
  doc.getPage(0).node.set(PDFName.of("Annots"), context.obj([note, popup]));
  const clean = await PDFDocument.load(await first(await run("assainir", await doc.save())));
  const kinds = clean.context
    .enumerateIndirectObjects()
    .flatMap(([, o]) => (o instanceof PDFDict ? [String(o.get(PDFName.of("Subtype")))] : []));
  expect(kinds).not.toContain("/FileAttachment");
  expect(kinds).not.toContain("/Popup");
  expect(Buffer.from(await clean.save({ useObjectStreams: false })).toString("latin1")).not.toContain("EmbeddedFile");
});

it("« PDF en Word » : prix barré au milieu d'une phrase, m², CO₂ et 1er", async () => {
  const doc = await blank((page, width) => {
    let x = 57;
    const put = (text: string, y = 700, size = 11) => {
      page.drawText(text, { x, y, size });
      const from = x;
      x += width(text, size);
      return [from, x] as const;
    };
    put("Menu du midi : ");
    const [a, b] = put("18,90 euros");
    page.drawLine({ start: { x: a, y: 703.8 }, end: { x: b, y: 703.8 }, thickness: 0.6 });
    put(" 15,90 euros tous les jours");
    x = 57;
    // Un navigateur ne rapetisse le signe que d'un sixième.
    put("Salle de 45 m", 660);
    put("2", 664, 9.2);
    put(" sans CO", 660);
    put("2", 657.5, 9.2);
    put(" depuis le 1", 660);
    put("er", 664, 9.2);
    put(" mai", 660);
  });
  const main = await wordOf(await doc.save());
  const runs = [...main.matchAll(/<w:r>(.*?)<\/w:r>/gs)].map(([, r]) => ({
    text: [...r!.matchAll(/<w:t[^>]*>([^<]*)/g)].map((m) => m[1]).join(""),
    how: /<w:strike/.test(r!) ? "barré" : (/"(super|sub)script"/.exec(r!)?.[1] ?? ""),
  }));
  expect(runs.filter((r) => r.how).map((r) => [r.text.trim(), r.how])).toEqual([
    ["18,90 euros", "barré"],
    ["2", "super"],
    ["2", "sub"],
    ["er", "super"],
  ]);
  expect(runs.map((r) => r.text).join("")).toContain("Salle de 45 m2 sans CO2 depuis le 1er mai");
});

it("« PDF en Excel » : un montant posé chiffre par chiffre reste un nombre, un mot coupé en fin de ligne ne bloque pas", async () => {
  const doc = await blank((page) => {
    [..."12,90"].forEach((c, i) => page.drawText(c, { x: 200 + i * 4, y: 700, size: 12 }));
    page.drawText("Total", { x: 50, y: 700, size: 12 });
    page.drawText("Relevé de tempé-", { x: 50, y: 660, size: 12 });
    page.drawText("ratures du frigo", { x: 50, y: 646, size: 12 });
  });
  const files = unzipSync(await first(await run("pdf-vers-excel", await doc.save())));
  expect(strFromU8(files["xl/worksheets/sheet1.xml"]!)).toMatch(/<v>12\.90?<\/v>/);
});

it("« Pivoter » : une page serrée tournée d'un quart de tour passe le contrôle", async () => {
  const doc = await blank((page) => {
    for (let n = 0; n < 40; n++)
      page.drawText(`Ligne ${n} : tomates en grappe et basilic, ${n},50`, { x: 40, y: 800 - n * 9, size: 9 });
  });
  await first(await run("pivoter", await doc.save(), { angle: "90" }));
});
