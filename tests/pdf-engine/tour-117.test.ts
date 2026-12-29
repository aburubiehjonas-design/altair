/** Tour 117 : « Réparer » un PDF reçu incomplet, et dire ce qui manque. Moteurs réels, document fictif. */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-117", userId: "u" };

async function booklet(useObjectStreams: boolean) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 5; i++) {
    const page = doc.addPage([400, 300]);
    for (let l = 0; l < 12; l++)
      page.drawText(`Page ${i}, ligne ${l + 1} : total 12${l},50`, { x: 40, y: 270 - l * 20, size: 14, font });
  }
  return Buffer.from(await doc.save({ useObjectStreams }));
}
async function repair(bytes: Buffer) {
  const r = await runPdfTool(owner, "reparer", [{ name: "a.pdf", bytes: new Uint8Array(bytes) }], {});
  const data = new Uint8Array((await readResult(owner, r.token!, 0))!.data);
  const text = await runPdfTool(owner, "pdf-vers-texte", [{ name: "b.pdf", bytes: data }], {});
  return {
    notes: r.notes.join(" "),
    check: (label: string) => r.files[0]!.checks.find((c) => c.label === label),
    text: Buffer.from((await readResult(owner, text.token!, 0))!.data).toString("utf8"),
  };
}

describe("« Réparer » un fichier incomplet", () => {
  it("fin du fichier et liste des pages perdues : les pages présentes reviennent", async () => {
    const whole = await booklet(false);
    const text = whole.toString("latin1");
    // Table, fin de fichier et liste des pages absentes, comme après un téléchargement coupé.
    const cut = Buffer.from(
      text.slice(0, text.lastIndexOf("\nxref")).replace(/\/Type \/(Pages|Catalog)/g, (m) => "x".repeat(m.length)),
      "latin1",
    );
    const r = await repair(cut);
    for (let i = 1; i <= 5; i++) expect(r.text).toContain(`Page ${i}, ligne 12 : total 1211,50`);
    expect(r.notes).toContain("5 pages retrouvées");
    expect(r.check("Pages récupérées")?.status).toBe("attention");
  });

  it("dessin d'une page abîmé : la page est nommée", async () => {
    const bytes = await booklet(false);
    let at = -1;
    for (let i = 0; i < 3; i++) at = bytes.indexOf("stream\n", at + 10);
    bytes.fill(0, at + 30, at + 90);
    const r = await repair(bytes);
    expect(r.notes).toContain("Récupération PARTIELLE");
    expect(r.check("Contenu des pages")).toMatchObject({ status: "attention" });
    expect(r.check("Contenu des pages")!.detail).toMatch(/: page \d$/);
  });

  it.each([true, false])("document sain : aucune fausse alerte (objets groupés : %s)", async (grouped) => {
    const r = await repair(await booklet(grouped));
    expect(r.notes).toContain("structure vérifiée");
    expect(r.check("Contenu des pages")?.status).toBe("ok");
    expect(r.check("Pages récupérées")?.status).toBe("ok");
  });
});
