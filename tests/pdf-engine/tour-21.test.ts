/** Tour 21 : langue du document gardée par « Fusionner » et « Diviser ». */
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { textPdf } from "./corpus";

const owner = { organizationId: "org-a", userId: "u1" };
async function spoken(name: string, lang: string) {
  const doc = await PDFDocument.load(await textPdf(2));
  doc.catalog.set(PDFName.of("Lang"), PDFString.of(lang));
  return { name, bytes: await doc.save() };
}
async function langOf(token: string | null, i = 0) {
  const doc = await PDFDocument.load(new Uint8Array((await readResult(owner, token!, i))!.data));
  return doc.catalog.lookupMaybe(PDFName.of("Lang"), PDFString)?.decodeText();
}

it("la langue sert à la lecture à voix haute : gardée si tous les documents ont la même", async () => {
  const [a, b, en] = [await spoken("a.pdf", "fr-FR"), await spoken("b.pdf", "fr-FR"), await spoken("c.pdf", "en-GB")];
  expect(await langOf((await runPdfTool(owner, "fusionner", [a, b], {})).token)).toBe("fr-FR");
  expect(await langOf((await runPdfTool(owner, "fusionner", [a, en], {})).token)).toBeUndefined();
  expect(await langOf((await runPdfTool(owner, "diviser", [a], { taille: "1" })).token, 1)).toBe("fr-FR");
});
