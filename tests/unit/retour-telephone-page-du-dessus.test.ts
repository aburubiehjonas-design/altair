import { describe, expect, it } from "vitest";
import { crumbTrail } from "@/components/shell/crumb-trail";
import type { NavCategory } from "@/lib/shell/categories";

/** C03-381 : le lien de retour du téléphone mène à la page juste au-dessus, une seule fois. */
const entry = (href: string, label: string, also: string[] = [], exact = false) => ({ href, label, also, exact });
const categories = [
  {
    code: "achats",
    label: "Achats",
    href: "/achats/accueil",
    entries: [
      entry("/achats", "Factures et avoirs", ["/achats/factures", "/achats/avoirs"], true),
      entry("/achats/mercuriales", "Mercuriales", ["/achats/prix"]),
      entry("/achats/commandes", "Commandes", ["/achats/commandes-groupees"]),
      entry("/fournisseurs", "Fournisseurs"),
      entry("/menus", "Fiches techniques"),
      entry("/stocks", "Produits et stock"),
    ],
  },
] as unknown as NavCategory[];
const ID = "edb9d376-d8c9-4fb6-9e40-1b16eb82ab4c";
const parent = (path: string) => crumbTrail(path, categories, [])?.crumbs.at(-1);

describe("lien de retour du téléphone", () => {
  it.each([
    ["/achats/avoirs/nouvelle", "/achats/avoirs", "Demandes d'avoir"],
    [`/achats/avoirs/${ID}`, "/achats/avoirs", "Demandes d'avoir"],
    ["/achats/prix/pennylane", "/achats/prix", "Historique des prix"],
    [`/achats/commandes/recurrentes/${ID}`, "/achats/commandes/recurrentes", "Commandes récurrentes"],
    [`/achats/commandes-groupees/${ID}`, "/achats/commandes-groupees", "Commandes groupées"],
    [`/fournisseurs/${ID}/tarifs`, `/fournisseurs/${ID}`, "Fiche du fournisseur"],
    [`/menus/${ID}/fabrication`, `/menus/${ID}`, "Fiche technique"],
  ])("%s revient à la page juste au-dessus", (path, href, label) => {
    expect(parent(path)).toEqual({ href, label });
  });

  it("les autres pages gardent leur entrée de menu", () => {
    expect(parent(`/fournisseurs/${ID}`)?.href).toBe("/fournisseurs");
    expect(parent("/achats/commandes/nouvelle")?.href).toBe("/achats/commandes");
    expect(parent(`/achats/factures/${ID}`)?.href).toBe("/achats");
    expect(parent("/fournisseurs/importer")?.href).toBe("/fournisseurs");
  });

  it("une page déjà dans le menu n'est pas répétée", () => {
    const own = [
      {
        code: "achats",
        label: "Achats",
        href: "/achats/accueil",
        entries: [entry("/achats/avoirs", "Demandes d'avoir")],
      },
    ] as unknown as NavCategory[];
    const crumbs = crumbTrail("/achats/avoirs/nouvelle", own, [])!.crumbs;
    expect(crumbs.filter((c) => c.href === "/achats/avoirs")).toHaveLength(1);
  });
});
