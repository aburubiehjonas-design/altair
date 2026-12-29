import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { suivisOublies } from "@/lib/haccp/cooling";
import { lirePage } from "../lire-page";

describe("refroidissement jamais terminé", () => {
  const now = new Date("2026-12-25T12:00:00Z");
  const item = (id: string, startAt: string) => ({ row: { id, startAt: new Date(startAt) } });
  const page = (f: string) => readFileSync(`src/app/(app)/haccp/${f}/page.tsx`, "utf8");

  it("C01-241 : ouvert depuis plus d'un jour, il est à part ; aucun ne disparaît", () => {
    const { encours, oublies } = suivisOublies(
      [
        item("frais", "2026-12-25T11:00:00Z"),
        item("pile un jour", "2026-12-24T12:00:00Z"),
        item("oublié", "2026-12-24T11:59:00Z"),
      ],
      now,
    );
    expect(encours.map((r) => r.row.id)).toEqual(["frais", "pile un jour"]);
    expect(oublies.map((r) => r.row.id)).toEqual(["oublié"]);
  });
  it("C01-241 : les oublis viennent après le formulaire du jour", () => {
    const src = page("refroidissement");
    expect(src.indexOf("{encours.map(suivi)}")).toBeLessThan(src.indexOf("<StartCoolingForm"));
    expect(src.indexOf("<StartCoolingForm")).toBeLessThan(src.indexOf("{oublies.map(suivi)}"));
  });
  it("C01-240 : la consigne des rappels est écrite une seule fois, avant la liste", () => {
    const src = page("rappels");
    expect(src.split("Chercher le produit et le lot.")).toHaveLength(2);
    expect(src.indexOf("data-recall-steps")).toBeLessThan(src.indexOf("open.slice("));
  });
  it("C01-242 : un libellé sur deux lignes ne recouvre pas la ligne suivante de la fiche", () => {
    const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
    const rules = [...css.matchAll(/td\[data-label\](::before)? \{([^}]*)\}/g)];
    const cells = rules.filter((r) => !r[1] && r[2]!.includes("padding-left"));
    const labels = rules.filter((r) => r[1]);
    expect(cells).toHaveLength(2);
    for (const r of cells) expect(r[2]).toContain("display: flow-root");
    expect(labels).toHaveLength(2);
    for (const r of labels) {
      expect(r[2]).toContain("float: left");
      expect(r[2]).not.toContain("position: absolute");
    }
  });
  it("C01-244 : un écart n'est raccourci que replié, jamais à l'impression", () => {
    const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
    expect(css).toMatch(
      /@media screen and \(max-width: 639\.98px\) \{\s*:has\(> details\[data-corrective-fold\]:not\(\[open\]\)\) > \[data-ecart-detail\] > \.ecart-intro/,
    );
    expect(lirePage("src/app/(app)/haccp/actions-correctives/page.tsx")).toContain("data-ecart-detail");
  });
});
