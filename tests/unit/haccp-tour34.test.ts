import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { regrouperEntames } from "@/lib/haccp/entames";
import { regrouperRappels } from "@/lib/haccp/rappels-bandeau";

const page = (p: string) => readFileSync(`src/app/(app)/haccp/${p}`, "utf8");

/** Audit HACCP, tour 34 : pages encore sous 90 au visuel. */
describe("HACCP, tour 34", () => {
  it("C01-252 : au téléphone, les boutons d'une zone passent toujours sous son nom", () => {
    expect(page("nettoyage/plan/boutons.tsx")).toMatch(/kind === "zone" \? "max-sm:w-full"/);
  });
  it("C01-253 : au téléphone, la plage et le nombre de relevés tiennent sur une ligne, sans doublon", () => {
    const src = page("equipements/page.tsx");
    expect(src).toMatch(/sm:hidden">[\s\S]{0,120}pluriel\(e\.readingsPerDay, "relevé"\)/);
    expect(src).toMatch(/data-label="Relevés \/ jour" data-vide/);
  });
  it("C01-254 : une mesure sans fin ne montre pas deux lignes « — » au téléphone, et garde qui l'a faite", () => {
    const src = page("temperatures-produit/page.tsx");
    expect(src).toMatch(/data-label="Fin"\s[^>]*?data-vide=\{p\.endTemp \? undefined : ""\}/);
    expect(src).toMatch(/data-label="Durée"\s[^>]*?data-vide=\{p\.endAt \? undefined : ""\}/);
    expect(src).toMatch(/par \{by\}/);
  });
  it("C01-257 : le motif d'annulation ne s'ouvre plus sous la barre du haut", () => {
    expect(page("cancel-form.tsx")).toMatch(/scroll-mt-24/);
  });
});

describe("HACCP, tour 35 : bandeau des produits rappelés (C01-258)", () => {
  const r = (label: string, strength: string, jour: string, brand: string | null = null) => ({
    label,
    strength,
    brand,
    publishedAt: new Date(`${jour}T08:00:00Z`),
  });
  it("le même produit rappelé plusieurs fois compte une fois, au plus grave et au plus récent", () => {
    const p = regrouperRappels([
      r("Saumon", "a_verifier", "2026-12-24"),
      r("Crème", "a_verifier", "2026-12-20", "Laiterie"),
      r("crème", "certain", "2026-12-18", "laiterie"),
      r("Crème", "probable", "2026-12-19", "Laiterie"),
    ]);
    expect(p).toHaveLength(2);
    expect(p[0]).toMatchObject({ label: "crème", strength: "certain", rappels: 3 });
    expect(p[0]!.publishedAt.toISOString()).toBe("2026-12-20T08:00:00.000Z");
  });
  it("deux marques différentes restent deux produits, les plus graves devant", () => {
    const p = regrouperRappels([r("Brie", "a_verifier", "2026-12-24", "A"), r("Brie", "probable", "2026-12-01", "B")]);
    expect(p.map((x) => x.brand)).toEqual(["B", "A"]);
  });
  it("une vérification incertaine n'allège jamais un rappel certain", () => {
    expect(
      regrouperRappels([r("Brie", "exact", "2026-12-01"), r("Brie", "a_verifier", "2026-12-24")])[0]!.strength,
    ).toBe("exact");
  });
});

describe("HACCP, tour 35 : entamés réunis par produit et par date (C01-259)", () => {
  const e = (id: string, productLabel: string, dlc: string, lotNumber: string | null, usage = "ouverture") => ({
    id,
    productLabel,
    productionName: null,
    usage,
    dlc,
    lotNumber,
    status: "depassee" as const,
  });
  it("une ligne par produit et par date, sans perdre une étiquette ni un lot", () => {
    const g = regrouperEntames([
      e("1", "Bœuf haché", "2026-12-24", "L1"),
      e("2", "Bœuf haché", "2026-12-24", "L2"),
      e("3", "bœuf haché ", "2026-12-24", "L1"),
      e("4", "Bœuf haché", "2026-12-25", "L1"),
      e("5", "Bœuf haché", "2026-12-24", null, "decongelation"),
    ]);
    expect(g.map((x) => [x.id, x.nombre, x.lots])).toEqual([
      ["1", 3, ["L1", "L2"]],
      ["4", 1, ["L1"]],
      ["5", 1, []],
    ]);
    expect(g.reduce((n, x) => n + x.nombre, 0)).toBe(5);
  });
  it("la ligne ouvre les étiquettes du produit", () => {
    expect(page("opened-card.tsx")).toMatch(/\/haccp\/tracabilite\$\{query\}&q=/);
  });
});
