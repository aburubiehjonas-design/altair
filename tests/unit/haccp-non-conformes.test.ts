import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";
import { nonConformLink } from "@/lib/haccp/non-conform";

const est = "e1";
const page = (f: string) => readFileSync(`src/app/(app)/haccp/${f}`, "utf8");

describe("non-conformités des 7 derniers jours (C01-132)", () => {
  it("rien de non conforme : aucun lien", () => {
    expect(nonConformLink({}, est, "2026-12-24")).toBeNull();
    expect(nonConformLink({ temperatures: 0, huiles: 0 }, est, "2026-12-24")).toBeNull();
  });
  it("relevés seuls : l'historique des températures filtré, sur ces 7 jours même si le mois vient de changer", () => {
    expect(nonConformLink({ temperatures: 2, receptions: 0 }, est, "2027-01-02")).toEqual({
      total: 2,
      hint: "Relevés 2",
      href: "/haccp/temperatures?e=e1&from=2026-12-27&to=2027-01-02&nc=1",
    });
  });
  it("une livraison ou une huile ouvre son registre, pas les températures", () => {
    expect(nonConformLink({ receptions: 1 }, est, "2026-12-24")!.href).toContain("/haccp/historique?");
    expect(nonConformLink({ receptions: 1 }, est, "2026-12-24")!.href).toContain("m=receptions");
    expect(nonConformLink({ huiles: 1 }, est, "2026-12-24")!.href).toContain("m=huiles");
  });
  it("plusieurs registres : chacun est nommé avec son compte", () => {
    const l = nonConformLink({ temperatures: 1, huiles: 2, produit: 1 }, est, "2026-12-24")!;
    expect(l).toMatchObject({ total: 4, hint: "Relevés 1 · Huiles 2 · T° plats 1" });
    expect(l.href).toContain("m=temperatures");
  });
});

describe("écrans HACCP (tour 15)", () => {
  it("la date de l'étiquette est calculée sur le jour choisi, pas sur aujourd'hui (C01-137)", () => {
    const src = lirePage("src/app/(app)/haccp/etiquettes/label-form.tsx");
    expect(src).toContain("day: day || today");
    expect(src).not.toMatch(/name="day"[^>]*defaultValue/);
  });
  it("les listes de contrôle suivent la journée de 4 h à 4 h (C01-136)", () => {
    expect(page("checklists/page.tsx")).toContain("haccpNow(s.ctx, est.id)");
  });
  it("la tablette montre les produits à DLC (C01-134)", () => {
    expect(page("tablet-home.tsx")).toContain("<OpenedCard opened={opened} query={q} canRecord=");
  });
});
