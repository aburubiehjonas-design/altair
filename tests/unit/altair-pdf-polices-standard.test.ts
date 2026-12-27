import { PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { pageWidths } from "@/lib/pdf-engine/page-objects";

/** Page dont les `count` polices sont des polices standard, sans tableau de largeurs. */
async function polices(count: number) {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const noms = Array.from({ length: count }, (_, i) => `G${i}`);
  const police = { Type: "Font", Subtype: "Type1", BaseFont: "Helvetica" };
  const refs = Object.fromEntries(noms.map((n) => [n, doc.context.register(doc.context.obj(police))]));
  page.node.set(PDFName.of("Resources"), doc.context.obj({ Font: refs }));
  const lire = pageWidths(page);
  return noms.filter((n) => lire(n)).length;
}

describe("largeurs des polices standard d'une page (C13-238)", () => {
  it("une page ordinaire, même riche, les lit toutes", async () => {
    expect(await polices(300)).toBe(300);
  });

  it("des milliers de polices : la lecture s'arrête, le site ne se fige pas", async () => {
    const lues = await polices(9_000);
    expect(lues).toBeGreaterThan(5_000);
    expect(lues).toBeLessThan(7_000);
  });
});
