import { describe, expect, it } from "vitest";
import { activeEntry, categoriesFor } from "@/lib/shell/categories";
import { subPageActive } from "@/components/shell/sub-pages";

/** Audit UX lot 2b (UX-01, UX-07) : 7 entrées au plus par module, pages regroupées, aucune adresse perdue. */
describe("Une seule navigation", () => {
  const marketing = [
    "mes-fichiers",
    "reservations-google",
    "clientele",
    "marketing",
    "reputation",
    "instagram",
    "facebook",
    "whatsapp",
    "xiaohongshu",
    "referencement",
  ];
  it("Marketing : 10 pages rangées en 5 entrées, chaque ancienne adresse active toujours une entrée", () => {
    const cat = categoriesFor([], marketing).find((c) => c.code === "marketing")!;
    expect(cat.entries.map((e) => e.label)).toEqual([
      "Mes fichiers",
      "Réservations",
      "Clients",
      "Google",
      "Réseaux sociaux",
    ]);
    const reseaux = cat.entries.find((e) => e.label === "Réseaux sociaux")!;
    expect(reseaux.children?.map((c) => c.href)).toEqual(["/instagram", "/facebook", "/xiaohongshu", "/whatsapp"]);
    for (const [path, href] of [
      ["/facebook/programmer", "/instagram"],
      ["/marketing/nouvelle", "/clients"],
      ["/referencement", "/reputation"],
      ["/reputation/fiche", "/reputation"],
    ] as const)
      expect(activeEntry(path, [cat])?.href, path).toBe(href);
  });
  it("Finance : Pennylane n'a plus sa propre entrée, elle est une page de Trésorerie", () => {
    const cat = categoriesFor(
      [],
      ["mon-argent", "factures-pennylane", "a-payer", "banque", "ventes", "comptabilite"],
    ).find((c) => c.code === "finance")!;
    expect(cat.entries.map((e) => e.label)).toEqual(["Mon argent", "Factures", "À payer", "Trésorerie", "Ventes"]);
    expect(activeEntry("/banque/pennylane", [cat])?.href).toBe("/banque");
  });
  it("chaque module visible a 7 entrées au plus (l'accueil Achats compte comme l'accueil du module)", () => {
    const all = [
      "haccp",
      "planning",
      "rh",
      "pointeuse",
      "rh-suivi",
      "achats",
      "stocks",
      "menus",
      "mon-argent",
      "factures-pennylane",
      "a-payer",
      "banque",
      "ventes",
      "comptabilite",
      ...marketing,
      "administration",
    ];
    for (const c of categoriesFor([], all, () => true, { centralPurchasing: false }))
      expect(c.entries.filter((e) => e.href !== "/achats/accueil").length, c.code).toBeLessThanOrEqual(7);
  });
  it("sous-page active : exacte (adresse sans « ?e= »), par préfixe, exclusions", () => {
    expect(subPageActive("/rh", { href: "/rh?e=1", label: "À faire", exact: true, match: ["/rh"] })).toBe(true);
    expect(subPageActive("/rh/conges", { href: "/rh?e=1", label: "À faire", exact: true, match: ["/rh"] })).toBe(false);
    expect(
      subPageActive("/rh/conges", {
        href: "/rh/fin-de-mois?e=1",
        label: "Congés",
        exact: true,
        match: ["/rh/conges", "/rh/absences"],
      }),
    ).toBe(true);
    expect(subPageActive("/haccp/registres/x", { href: "/haccp/registres", label: "Tout" })).toBe(true);
    expect(subPageActive("/haccp/releves", { href: "/haccp", label: "Aujourd'hui", exact: true })).toBe(false);
    expect(
      subPageActive("/reputation/fiche", { href: "/reputation", label: "Avis", exclude: ["/reputation/fiche"] }),
    ).toBe(false);
  });
});
