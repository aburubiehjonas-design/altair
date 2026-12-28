import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { suiteVue } from "@/lib/team/vue-planning";

describe("filtre du planning : la vue et le jour affichés restent (C11-193)", () => {
  it("garde le jour en vue Jour, rien à ajouter en vue Semaine", () => {
    expect(suiteVue("jour", "2026-12-31")).toBe("&vue=jour&jour=2026-12-31");
    expect(suiteVue("heures", "2026-12-31")).toBe("&vue=heures");
    expect(suiteVue("semaine", "2026-12-31")).toBe("");
  });
  it("la barre d'outils passe toujours par là", () => {
    const barre = readFileSync("src/app/(app)/planning/planning-toolbar.tsx", "utf8");
    expect(barre).not.toContain("&vue=${vue}");
    expect(barre.match(/\$\{memeVue\}/g)?.length).toBeGreaterThanOrEqual(4);
  });
});
