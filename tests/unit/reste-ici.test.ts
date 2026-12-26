import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { resteIci } from "@/lib/web/establishment-choice";

const R = "1bdc9e2c-9a2a-405e-aa8a-10178280f295";
const AUTRE = "4d470396-a1c6-4d78-be4b-defc73012c3e";

let demandee = "/finance";
vi.mock("@/lib/auth/session", () => ({ requestPathAndSearch: async () => demandee }));

describe("page ouverte sur un restaurant précis : les liens y restent (C11-099)", () => {
  it("ajoute le restaurant, garde les filtres et l'ancre", () => {
    expect(resteIci("/pointeuse/semaine", R)).toBe(`/pointeuse/semaine?e=${R}`);
    expect(resteIci("/pointeuse?d=2026-12-26", R)).toBe(`/pointeuse?d=2026-12-26&e=${R}`);
    expect(resteIci("/haccp/pms#reglages", R)).toBe(`/haccp/pms?e=${R}#reglages`);
  });
  it("ne touche ni un lien qui dit déjà son restaurant, ni une page sans restaurant ou « Tous », ni un lien extérieur", () => {
    expect(resteIci(`/rh?e=${AUTRE}`, R)).toBe(`/rh?e=${AUTRE}`);
    for (const e of [null, "", "all", "n'importe quoi"]) expect(resteIci("/rh", e)).toBe("/rh");
    expect(resteIci("https://exemple.fr/", R)).toBe("https://exemple.fr/");
    expect(resteIci("#contrat", R)).toBe("#contrat");
  });
  it("onglets, sous-pages et fil d'Ariane passent par là", () => {
    for (const f of ["sub-nav", "sub-pages", "breadcrumbs"]) {
      const s = readFileSync(`src/components/shell/${f}.tsx`, "utf8");
      expect(s).toContain("<LienIci");
      expect(s).not.toMatch(/<Link\b/);
    }
  });
  it("une redirection garde le restaurant de la page demandée (Finance, pages réservées des stocks)", async () => {
    const { suiteIci } = await import("@/lib/web/suite-ici");
    expect(await suiteIci("/finance/mon-argent")).toBe("/finance/mon-argent");
    demandee = `/stocks?e=${R}&q=riz`;
    expect(await suiteIci("/stocks/inventaires?reservee=1")).toBe(`/stocks/inventaires?reservee=1&e=${R}`);
  });
  it("« Relier Pennylane » et « WhatsApp » ouvrent le restaurant de la page, jamais le premier de la liste", () => {
    for (const f of [
      "src/app/(app)/finance/charges-fixes/page.tsx",
      "src/app/(app)/finance/comptable/page.tsx",
      "src/app/(app)/finance/factures/page.tsx",
      "src/app/(app)/finance/factures/deposer/page.tsx",
      "src/app/(app)/finance/factures/clients/nouvelle/page.tsx",
      "src/components/finance/first-figures.tsx",
      "src/components/finance/never-read.tsx",
      "src/app/(app)/reservations-google/page.tsx",
    ])
      expect(readFileSync(f, "utf8"), f).not.toMatch(/<(Link|a)\b[^>]*href="\/(banque\/pennylane|whatsapp)"/);
  });
});
