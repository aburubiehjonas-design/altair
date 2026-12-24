import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lienOuvrable, PAGES_RESERVEES } from "@/lib/auth/lien-ouvrable";

describe("liens vers une page réservée", () => {
  it.each(PAGES_RESERVEES.map((r) => [r.page, r.droit] as const))("%s exige bien %s", (page, droit) => {
    const f = join(process.cwd(), "src/app/(app)", page, "page.tsx");
    expect(existsSync(f)).toBe(true);
    expect(readFileSync(f, "utf8")).toContain(`requirePage("${droit}")`);
  });
  it("garde l'adresse quand le compte ouvre la page", () => {
    expect(lienOuvrable("owner", "/pointeuse/emargement?e=1&d=2026-12-24")).toBe(
      "/pointeuse/emargement?e=1&d=2026-12-24",
    );
    expect(lienOuvrable("viewer", "/achats/commandes?e=1")).toBe("/achats/commandes?e=1");
  });
  it("passe à la page de lecture, avec le même établissement", () => {
    expect(lienOuvrable("accountant", "/pointeuse/emargement?e=1")).toBe("/rh/presence?e=1");
    expect(lienOuvrable("viewer", "/haccp/releves?e=1")).toBe("/haccp/temperatures?e=1");
  });
  it("ne propose rien quand aucune page ne s'ouvre", () => {
    expect(lienOuvrable({ role: "viewer", permissions: new Set() }, "/pointeuse/emargement?e=1")).toBeNull();
    expect(lienOuvrable("accountant", "/pointeuse/borne?e=1")).toBeNull();
  });
});
