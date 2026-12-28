/** Audit 360 chantier 11, tour 118 : les messages d'AltairPDF ne nomment ni les programmes du serveur ni une marque mal écrite. */
import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { engineFailed, PdfEngineError } from "@/lib/pdf-engine/exec";

const DOSSIER = "src/lib/pdf-engine/";
const sources = readdirSync(DOSSIER)
  .filter((f) => f.endsWith(".ts"))
  .map((f) => [f, readFileSync(DOSSIER + f, "utf8").replace(/^\s*(?:\/\/|\/?\*).*$/gm, "")] as const);

it("la marque s'écrit ALTAIR dans tous les textes", () => {
  for (const [f, s] of sources) expect(s, f).not.toContain("ALTAÏR");
});

it("un échec du moteur se lit sans nom de programme ni code", () => {
  for (const [f, s] of sources)
    for (const m of s.matchAll(/new PdfEngineError\(\s*(["'`])([\s\S]*?)\1/g))
      expect(m[2], f).not.toMatch(/Ghostscript|Poppler|qpdf|Tesseract|LibreOffice n'a|\(code /);
  const journal = vi.spyOn(console, "error").mockImplementation(() => {});
  const e = engineFailed("Ghostscript", 3, "La compression a échoué.");
  expect(e).toBeInstanceOf(PdfEngineError);
  expect(e.message).not.toContain("Ghostscript");
  expect(journal).toHaveBeenCalledWith("[altair-pdf] Ghostscript : code 3");
  journal.mockRestore();
});
