import { PDFDocument, PDFName, StandardFonts, type PDFRef } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";

/** Tour 90 (C13-202) : vrai parcours, un document de 504 000 mots. Toutes les pages partagent le même contenu. */
async function crowded(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let content: PDFRef | undefined;
  for (let n = 0; n < pages; n++) {
    const page = doc.addPage([1000, 800]);
    page.node.set(PDFName.of("Resources"), doc.context.obj({ Font: { F: font.ref } }));
    content ??= doc.context.register(
      doc.context.flateStream(
        `BT /F 8 Tf ${Array.from({ length: 60 }, (_, r) =>
          Array.from({ length: 20 }, (_, c) => `1 0 0 1 ${20 + c * 48} ${770 - r * 12} Tm (m${r * 20 + c}) Tj`).join(
            " ",
          ),
        ).join(" ")} ET`,
      ),
    );
    page.node.set(PDFName.of("Contents"), content);
  }
  return doc.save();
}

describe("document trop long pour être repris mot à mot", () => {
  let bytes: Uint8Array;
  beforeAll(async () => void (bytes = await crowded(420)));
  const run = (tool: string, options: Record<string, string> = {}) =>
    runPdfTool({ organizationId: "o", userId: "u" }, tool, [{ name: "long.pdf", bytes }] as never, options);

  it("Excel et Word disent de le diviser, avant de commencer", { timeout: 120_000 }, async () => {
    await expect(run("pdf-vers-excel")).rejects.toThrow("divisez-le avec « Diviser »");
    await expect(run("pdf-vers-word", { rendu: "modifiable" })).rejects.toThrow("divisez-le avec « Diviser »");
  });
});
