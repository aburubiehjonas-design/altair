import { describe, expect, it } from "vitest";
import { createPrintToken, readPrintToken, PRINT_LINK_TTL_MS } from "@/lib/haccp/print-link";
import { brotherPaperId, smoothPrintUrl } from "@/lib/haccp/brother";

const env = { ALTAIR_ENCRYPTION_KEY: "ab".repeat(32) };
const ID = "11111111-2222-4333-8444-555555555555";

describe("lien d'impression signé (Smooth Print)", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  it("aller-retour, puis refus après 10 minutes", () => {
    const t = createPrintToken({ org: "org-1", ids: [ID], copies: 2 }, now, env);
    expect(readPrintToken(t, now, env)).toMatchObject({ org: "org-1", ids: [ID], copies: 2 });
    expect(readPrintToken(t, new Date(now.getTime() + PRINT_LINK_TTL_MS - 1), env)).not.toBeNull();
    expect(readPrintToken(t, new Date(now.getTime() + PRINT_LINK_TTL_MS + 1), env)).toBeNull();
  });
  it("C01-103 : 100 étiquettes tiennent dans le lien", () => {
    const ids = Array.from({ length: 120 }, (_, i) => ID.slice(0, -3) + String(i).padStart(3, "0"));
    const t = createPrintToken({ org: ID, ids, copies: 2 }, now, env);
    expect(readPrintToken(t, now, env)?.ids).toEqual(ids.slice(0, 100));
  });
  it("une organisation ou une signature modifiée est refusée", () => {
    const t = createPrintToken({ org: "org-1", ids: [ID] }, now, env);
    const [body, sig] = t.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), org: "org-2" }),
    ).toString("base64url");
    expect(readPrintToken(`${forged}.${sig}`, now, env)).toBeNull();
    expect(readPrintToken(t, now, { ALTAIR_ENCRYPTION_KEY: "cd".repeat(32) })).toBeNull();
    expect(readPrintToken("n'importe quoi", now, env)).toBeNull();
  });
});

describe("lien Brother Smooth Print", () => {
  it("rouleau QL selon le format et le type de rouleau", () => {
    expect(brotherPaperId("62x29", "continu")).toBe("DieCutW62H29");
    expect(brotherPaperId("62x100", "prdecoupe")).toBe("DieCutW62H100");
    expect(brotherPaperId("62x100", "continu")).toBe("RollW62");
    expect(brotherPaperId("102x152", "prdecoupe")).toBe("DieCutW102H152");
    expect(brotherPaperId("102x152", "continu")).toBe("RollW102");
  });
  it("URL encodée (deux-points et barres obliques compris), une copie : les exemplaires sont des pages du PDF", () => {
    const u = smoothPrintUrl(
      "https://altair.example/api/haccp/etiquettes/brother/abc.def/etiquette.pdf",
      "62x100",
      "prdecoupe",
    );
    expect(u.startsWith("brotherwebprint://print?filename=https%3A%2F%2Faltair.example%2Fapi%2F")).toBe(true);
    const q = new URLSearchParams(u.split("?")[1]);
    expect(q.get("filename")).toBe("https://altair.example/api/haccp/etiquettes/brother/abc.def/etiquette.pdf");
    expect(q.get("size")).toBe("DieCutW62H100");
    expect(q.get("copies")).toBe("1");
  });
});
