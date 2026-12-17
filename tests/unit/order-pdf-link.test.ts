import { describe, expect, it } from "vitest";
import {
  browserOrigin,
  contentDisposition,
  createOrderPdfToken,
  orderPdfFileName,
  readOrderPdfToken,
} from "@/lib/purchasing/order-pdf-link";

const env = { ALTAIR_ENCRYPTION_KEY: "ab".repeat(32) };
const ids = {
  org: "11111111-1111-4111-8111-111111111111",
  user: "22222222-2222-4222-8222-222222222222",
  order: "33333333-3333-4333-8333-333333333333",
};

describe("Nom du bon de commande téléchargé (v0.441)", () => {
  it("numéro + fournisseur + date, sans doubler « BC- », caractères interdits retirés", () => {
    expect(orderPdfFileName({ number: "BC-2026-0012", supplier: "Metro", orderedOn: "2026-12-14" })).toBe(
      "BC-2026-0012-Metro-2026-12-14.pdf",
    );
    expect(
      orderPdfFileName({ number: "BC-2026-0013", supplier: "  Crèmerie / Martin & Fils ", orderedOn: "2026-12-14" }),
    ).toBe("BC-2026-0013-Crèmerie-Martin-&-Fils-2026-12-14.pdf");
    expect(orderPdfFileName({ number: null, supplier: "Metro", orderedOn: "pas une date" })).toBe(
      "BC-brouillon-Metro.pdf",
    );
  });
  it("en-tête : nom ASCII de secours et nom exact en UTF-8", () => {
    expect(contentDisposition("attachment", "BC-1-Crèmerie-Œuf-2026-12-14.pdf")).toBe(
      `attachment; filename="BC-1-Cremerie-OEuf-2026-12-14.pdf"; filename*=UTF-8''BC-1-Cr%C3%A8merie-%C5%92uf-2026-12-14.pdf`,
    );
    expect(
      () => new Headers({ "Content-Disposition": contentDisposition("inline", "BC-1-Pâtes d'Italie-2026-12-14.pdf") }),
    ).not.toThrow();
  });
});

describe("Lien signé pour le navigateur du téléphone", () => {
  it("valide 10 minutes, signature vérifiée", () => {
    const now = new Date("2026-12-14T10:00:00Z");
    const t = createOrderPdfToken({ ...ids, est: null }, now, env);
    expect(readOrderPdfToken(t, new Date("2026-12-14T10:09:00Z"), env)).toMatchObject({ ...ids, est: null });
    expect(readOrderPdfToken(t, new Date("2026-12-14T10:11:00Z"), env)).toBeNull();
    expect(readOrderPdfToken(t, now, { ALTAIR_ENCRYPTION_KEY: "cd".repeat(32) })).toBeNull();
    const [body, sig] = t.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), est: null, exp: Date.now() + 1e9 }),
    ).toString("base64url");
    expect(readOrderPdfToken(`${forged}.${sig}`, now, env)).toBeNull();
  });
  it("sort de l'application par www (renvoyé vers l'adresse principale)", () => {
    expect(browserOrigin("https://altair.paris")).toBe("https://www.altair.paris");
    expect(browserOrigin("https://www.altair.paris")).toBe("https://www.altair.paris");
    expect(browserOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  });
});
