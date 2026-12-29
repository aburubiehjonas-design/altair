import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "o-tour-115", userId: "u" };
const euros = (n: number) => `${n},00`;

/** Une facture juste ; `wrong` : son total de la ligne 9 est faux. */
async function invoice(wrong = false) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const put = (cells: string[], y: number) =>
    cells.forEach((c, j) => page.drawText(c, { x: [50, 300, 390, 480][j]!, y, size: 11, font }));
  put(["FACTURE FA-2026-118", "Date : 12/11/2026"], 800);
  put(["Désignation", "Qté", "PU HT", "Total HT"], 760);
  let sum = 0;
  for (let i = 0; i < 22; i++) {
    const total = (i + 2) * (i + 3) * 5;
    sum += total;
    put(
      [`Article ${i + 1}`, String(i + 2), euros((i + 3) * 5), euros(total + (wrong && i === 8 ? 10 : 0))],
      736 - i * 24,
    );
  }
  put(["", "", "Total HT", euros(sum)], 190);
  put(["", "", "TVA 20 %", euros(sum / 5)], 170);
  put(["", "", "Total TTC", euros((sum * 6) / 5)], 150);
  return doc.save();
}
async function stamped(bytes: Uint8Array, texte: string) {
  const r = await runPdfTool(owner, "filigrane", [{ name: "a.pdf", bytes }], { texte });
  return new Uint8Array((await readResult(owner, r.token!, 0))!.data);
}
const check = async (bytes: Uint8Array) =>
  (await runPdfTool(owner, "verifier-facture", [{ name: "a.pdf", bytes }], {})).notes.join(" ");

// Chantier 20, tour 115 : une facture juste, barrée « COPIE », était annoncée mal calculée.
describe("facture barrée d'un filigrane", () => {
  it.each(["CONFIDENTIEL", "COPIE", "BROUILLON NE PAS PAYER", "DUPLICATA"])(
    "%s : juste, elle reste juste",
    async (texte) => {
      expect(await check(await stamped(await invoice(), texte))).toContain("Calculs cohérents");
    },
  );
  it("une vraie erreur reste signalée", async () => {
    expect(await check(await stamped(await invoice(true), "COPIE"))).toContain("ne tombe pas juste");
  });
  it("« Comparer » : le filigrane est une seule ligne ajoutée", async () => {
    const plain = await invoice();
    const files = [plain, await stamped(plain, "CONFIDENTIEL")].map((bytes, i) => ({ name: `${i}.pdf`, bytes }));
    const { data } = await runPdfTool(owner, "comparer", files, {});
    expect(data).toMatchObject({ diff: [{ op: "add", page: 1, text: "CONFIDENTIEL" }], moved: 0, money: [] });
  });
});
