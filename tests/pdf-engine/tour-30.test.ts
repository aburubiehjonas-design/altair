/**
 * Tour 30 : « Vérifier les signatures ». PDF fictifs signés par pyHanko (`tests/fixtures/pdf-signes/fabriquer.py`), clés jetées.
 * Chacun a aussi été jugé par Poppler (pdfsig).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { unzipSync } from "fflate";
import { PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { outOfDate, signatureVerdict, type SignatureCheck } from "@/lib/pdf-engine/signature-verdict";

const owner = { organizationId: "org-tour30", userId: "u-tour30" };
async function check(name: string): Promise<SignatureCheck[]> {
  const bytes = readFileSync(join(__dirname, `../fixtures/pdf-signes/${name}.pdf`));
  const r = await runPdfTool(owner, "signatures", [{ name: `${name}.pdf`, bytes }], {});
  return (r.data as { report: { signatures: SignatureCheck[] } }).report.signatures;
}
const verdicts = async (name: string) => (await check(name)).map((s) => signatureVerdict(s).status);

describe("signatures intactes, quel que soit leur format", () => {
  it.each([
    ["cle-elliptique", "Clé elliptique"],
    ["cle-pss", "Clé PSS"],
    ["finit-par-zero", "Gérôme Łukasz"],
    ["horodatee", "Gérôme Łukasz"],
  ])("%s : valide, nom bien écrit", async (name, signer) => {
    const [s] = await check(name);
    expect(signatureVerdict(s!)).toEqual({ status: "valide", label: "Signature intacte, document inchangé depuis" });
    expect(s!.signer).toBe(signer);
    expect(s!.timestamped).toBe(name === "horodatee");
    // Signé à 04:16 en temps universel : l'heure de Paris est donnée.
    expect(s!.signedAt).toMatch(/^2026-12-25T05:\d\d$/);
  });

  it("horodatage de longue durée ajouté ensuite : lu comme tel, la signature reste valide", async () => {
    const all = await check("longue-duree");
    expect(all.map((s) => s.kind)).toEqual(["signature", "horodatage"]);
    expect(all.map((s) => signatureVerdict(s).status)).toEqual(["valide", "valide"]);
  });

  it("certificat périmé le jour de la signature : signalé", async () => {
    expect(outOfDate((await check("certificat-expire"))[0]!)).toBe(true);
    expect(outOfDate((await check("cle-pss"))[0]!)).toBe(false);
  });
});

describe("ce qui a changé depuis la signature", () => {
  it("un octet signé retouché : invalide", async () => {
    expect(await verdicts("alteree")).toEqual(["invalide"]);
  });
  it("un second signataire n'est pas une modification", async () => {
    expect(await verdicts("deux-signataires")).toEqual(["valide", "valide"]);
  });
  it("une page changée est nommée", async () => {
    const [s] = await check("page-changee");
    expect(s!.after).toEqual({ content: [1], marks: [], removed: 0 });
    expect(signatureVerdict(s!).label).toBe("Signature intacte, mais modifié APRÈS : contenu changé page 1");
  });
  it("une signature visible ajoutée ensuite est à regarder, sans crier à la modification", async () => {
    const [first, second] = await check("second-visible");
    expect(first!.after).toEqual({ content: [], marks: [2], removed: 0 });
    expect(signatureVerdict(first!).status).toBe("complete");
    expect(signatureVerdict(second!).status).toBe("valide");
  });
});

async function archive(tool: string, bytes: Uint8Array) {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes }], {});
  const files = r.token ? unzipSync((await readResult(owner, r.token, 0))!.data) : {};
  return { notes: r.notes.join(" "), files };
}

describe("ce qu'on sort d'un PDF", () => {
  it("pièces jointes : celles du document au nom accentué, et celles posées sur une page", async () => {
    const d = await PDFDocument.create();
    const page = d.addPage();
    await d.attach(Buffer.from("facture"), "facture.xml");
    await d.attach(Buffer.from("accent"), "../../dossier/été €.xml");
    const c = d.context;
    const spec = c.obj({
      Type: "Filespec",
      UF: PDFHexString.fromText("devis signé.txt"),
      EF: { F: c.register(c.flateStream("devis", { Type: "EmbeddedFile" })) },
    });
    const pin = c.obj({ Type: "Annot", Subtype: "FileAttachment", Rect: [50, 50, 70, 70], FS: c.register(spec) });
    pin.set(PDFName.of("Contents"), PDFString.of("devis"));
    page.node.set(PDFName.of("Annots"), c.obj([c.register(pin)]));
    const { notes, files } = await archive("extraire-pieces-jointes", await d.save());
    const read = Object.fromEntries(Object.entries(files).map(([n, b]) => [n, Buffer.from(b).toString()]));
    expect(read).toEqual({
      "facture.xml": "facture",
      ".._.._dossier_été €.xml": "accent",
      "devis signé.txt": "devis",
    });
    expect(notes).toContain("posées sur une page (page 1)");
    expect(notes).not.toContain("manque");
  });

  it("images : un logo répété sur toutes les pages sort une fois, deux logos différents sortent tous les deux", async () => {
    const d = await PDFDocument.create();
    const logo = async (color: string) => {
      const canvas = createCanvas(120, 60);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(10, 10, 80, 30);
      return d.embedPng(canvas.toBuffer("image/png"));
    };
    const [a, b] = [await logo("#aa0000"), await logo("#0000aa")];
    for (let i = 0; i < 6; i++) d.addPage().drawImage(a, { x: 20, y: 700 });
    d.addPage().drawImage(b, { x: 20, y: 700 });
    const { files } = await archive("extraire-images", await d.save());
    expect(Object.keys(files)).toHaveLength(2);
  });
});
