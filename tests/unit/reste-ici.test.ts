import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resteIci } from "@/lib/web/establishment-choice";

const R = "1bdc9e2c-9a2a-405e-aa8a-10178280f295";
const AUTRE = "4d470396-a1c6-4d78-be4b-defc73012c3e";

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
});
