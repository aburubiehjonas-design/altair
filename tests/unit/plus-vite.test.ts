import { describe, expect, it } from "vitest";
import type { NavCategory } from "@/lib/shell/categories";
import {
  flattenPages,
  fold,
  goTarget,
  matchPages,
  NEW_LABEL,
  pageForPath,
  pushRecent,
  recentPages,
} from "@/lib/shell/quick";
import { openSearchGroups } from "@/lib/search/visible";
import { viewFor } from "@/lib/modules/packs";

const cat = (code: NavCategory["code"], label: string, entries: NavCategory["entries"]): NavCategory => ({
  code,
  label,
  icon: "x",
  href: entries[0]!.href,
  entries,
});
const e = (href: string, label: string, children?: NavCategory["entries"][number]["children"]) => ({
  href,
  label,
  icon: "x",
  also: [],
  children,
});
const categories = [
  cat("rh", "RH & Planning", [e("/planning", "Planning"), e("/equipe", "Équipe")]),
  cat("achats", "Achats", [e("/achats/accueil", "Accueil Achats"), e("/achats/commander", "Commander")]),
  cat("marketing", "Marketing", [
    e("/referencement/google", "Google", [
      { href: "/referencement/google", label: "Google" },
      { href: "/referencement", label: "Référencement" },
    ]),
  ]),
];
const pages = flattenPages(categories);

describe("recherche Ctrl K : pages du menu (UX-05)", () => {
  it("met à plat le menu, sans doublon, avec les pages regroupées", () => {
    expect(pages.map((p) => p.href)).toEqual([
      "/planning",
      "/equipe",
      "/achats/accueil",
      "/achats/commander",
      "/referencement/google",
      "/referencement",
    ]);
    expect(pages.find((p) => p.href === "/referencement")!.group).toBe("Marketing › Google");
  });

  it("trouve sans accents ni majuscules, nom qui commence par le mot d'abord", () => {
    expect(fold("  Équipe  RH ")).toBe("equipe rh");
    expect(matchPages(pages, "equipe").map((p) => p.href)).toEqual(["/equipe"]);
    expect(matchPages(pages, "achats").map((p) => p.href)).toEqual(["/achats/accueil", "/achats/commander"]);
    expect(matchPages(pages, "rh equ").map((p) => p.href)).toEqual(["/equipe"]);
    expect(matchPages(pages, "plan").map((p) => p.href)).toEqual(["/planning", "/equipe"]);
    expect(matchPages(pages, "  ")).toEqual([]);
    // Un morceau au milieu d'un mot ne passe plus à côté de la vraie page ; il sert seulement sans rien de mieux.
    const two = [
      { href: "/stocks/pertes", label: "Déclarations", group: "Achats" },
      { href: "/stocks/ratio-matiere", label: "Ratio matière", group: "Achats" },
    ];
    expect(matchPages(two, "ratio").map((p) => p.href)).toEqual(["/stocks/ratio-matiere"]);
    expect(matchPages(two, "claration").map((p) => p.href)).toEqual(["/stocks/pertes"]);
  });

  it("ne renvoie jamais un lien vers une page masquée ni, pour un restaurant, vers la centrale d'achat", () => {
    const groups = [
      { key: "equipe", label: "Équipe", items: [{ id: "1", title: "Camille", detail: "", href: "/equipe/1" }] },
      { key: "clients", label: "Clients", items: [{ id: "2", title: "Dupont", detail: "", href: "/clients/2" }] },
      {
        key: "factures",
        label: "Factures",
        items: [{ id: "3", title: "Facture", detail: "", href: "/achats/factures/3" }],
      },
    ];
    const view = viewFor(["haccp", "rh", "achats"]);
    const resto = openSearchGroups(groups, view, false).map((g) => g.key);
    expect(resto).toContain("equipe");
    expect(resto).not.toContain("clients");
    expect(resto).not.toContain("factures");
    expect(openSearchGroups(groups, view, true).map((g) => g.key)).toContain("factures");
  });
});

describe("« Vos pages » (UX-34)", () => {
  it("relie une adresse à sa page du menu (préfixe le plus long), jamais l'accueil", () => {
    expect(pageForPath(pages, "/equipe/abc?x=1")!.href).toBe("/equipe");
    expect(pageForPath(pages, "/referencement/google/avis")!.href).toBe("/referencement/google");
    expect(pageForPath(pages, "/")).toBeNull();
    expect(pageForPath(pages, "/profil")).toBeNull();
  });

  it("garde les dernières pages sans doublon, et seulement celles encore dans le menu", () => {
    let list: string[] = [];
    for (const h of ["/planning", "/equipe", "/planning", "/achats/commander", "/ancienne-page"])
      list = pushRecent(list, h, 4);
    expect(list).toEqual(["/ancienne-page", "/achats/commander", "/planning", "/equipe"]);
    expect(recentPages(list, pages).map((p) => p.href)).toEqual(["/achats/commander", "/planning", "/equipe"]);
  });
});

describe("raccourcis clavier (UX-33)", () => {
  it("G puis une lettre ouvre le module s'il est au menu", () => {
    expect(goTarget(categories, "g")).toBe("/");
    expect(goTarget(categories, "R")).toBe("/planning");
    expect(goTarget(categories, "a")).toBe("/achats/accueil");
    expect(goTarget(categories, "f")).toBeNull();
    expect(goTarget(categories, "z")).toBeNull();
  });

  it("N reconnaît les boutons « Nouveau … » et « Ajouter … »", () => {
    for (const t of ["Nouveau salarié", "+ Nouvelle commande", "Ajouter un produit", "Nouvel inventaire"])
      expect(NEW_LABEL.test(t)).toBe(true);
    for (const t of ["Nouveautés", "Voir", "Renouveler"]) expect(NEW_LABEL.test(t)).toBe(false);
  });
});
