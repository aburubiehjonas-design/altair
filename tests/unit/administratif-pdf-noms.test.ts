/** Audit 360°, chantier 05, tour 77 : PDF datés dans leur nom et déclarés en français. Données fictives. */
import { PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { pdfResponse } from "@/app/(app)/administratif/pdf-response";
import { renderPdf } from "@/lib/documents/pdf";

vi.mock("@/lib/auth/session", () => ({ routeSession: vi.fn(async () => ({ ctx: {} })) }));

const get = (make: Parameters<typeof pdfResponse>[2]) =>
  pdfResponse(new Request("http://x/?e=00000000-0000-4000-8000-000000000001"), "bilan-du-mois.pdf", make);

describe("PDF d'Administratif", () => {
  it("le mois ou le jour du document est dans le nom du fichier (C05-139)", async () => {
    const bytes = new Uint8Array([37, 80]);
    const dated = await get(async () => ({ bytes, at: "2026-11" }));
    expect(dated.headers.get("Content-Disposition")).toBe('inline; filename="bilan-du-mois-2026-11.pdf"');
    expect(new Uint8Array(await dated.arrayBuffer())).toEqual(bytes);
    const plain = await get(async () => bytes);
    expect(plain.headers.get("Content-Disposition")).toBe('inline; filename="bilan-du-mois.pdf"');
  });
  it("le PDF se déclare en français : un lecteur d'écran prend la bonne voix (C05-140)", async () => {
    const doc = await PDFDocument.load(await renderPdf([], { title: "Essai", author: "ALTAIR" } as never));
    expect(doc.catalog.get(PDFName.of("Lang"))?.toString()).toContain("fr-FR");
  });
});
