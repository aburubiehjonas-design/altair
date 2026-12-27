import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";
import { scoreSupplier } from "@/lib/finance/supplier-score";

// Audit 360° Achats, tour 40 : fiche fournisseur, fiche prix et accueil Stocks. Rien n'est retiré, l'utile passe devant.
const read = (p: string) => readFileSync(`src/app/(app)/${p}`, "utf8");

describe("Achats : fiches plus lisibles", () => {
  it("fiche fournisseur : la mercuriale avant les numéros client et la fiche à modifier (C03-253)", () => {
    const s = read("fournisseurs/[id]/page.tsx");
    const at = ["data-supplier-rating", "<MercurialeFournisseur", "<NumerosClient", "<ModifierFournisseur"].map((x) =>
      s.indexOf(x),
    );
    expect(at.every((x) => x > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(lirePage("src/app/(app)/fournisseurs/[id]/page.tsx")).toContain("?modifier=1#modifier");
  });
  it("note du fournisseur : jamais « 0 produit sur 0 » (C03-253)", () => {
    const s = scoreSupplier({
      orders: [],
      lines: [],
      prices: [],
      disputes: 0,
      today: "2026-12-25",
      tolerancePct: "0",
      riseThresholdPct: "5",
    });
    expect(s.criteria.prices.rate).toBeNull();
    expect(s.criteria.prices.detail).toBe("Aucun produit acheté au moins deux fois : rien à comparer");
  });
  it("stocks : « Minimum / cible » seulement quand un seuil existe, titre et cases ensemble (C03-254)", () => {
    const s = lirePage("src/app/(app)/stocks/page.tsx");
    expect(s.match(/\{withLevels && /g)).toHaveLength(2);
    expect(s).toContain("all.some((r) => r.minStock || r.targetStock)");
  });
  it("mercuriale : le titre du tableau va jusqu'au bout, la colonne « Actions » reste une vraie colonne (C03-253)", () => {
    expect(read("fournisseurs/[id]/offer-table.tsx")).not.toContain('<th className="sr-only">');
  });
  it("fiche prix : la colonne « Actions » suit le même droit que ses boutons (C03-255)", () => {
    expect(read("achats/prix/[itemId]/offres.tsx").match(/\{canDelete && \(\s*<t[hd]\b/g)).toHaveLength(2);
    expect(read("achats/prix/[itemId]/page.tsx")).toContain("{pts.length > 0 && (");
  });
});
