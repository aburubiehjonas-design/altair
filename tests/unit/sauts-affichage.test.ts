import { describe, expect, it } from "vitest";
import { crumbTrail } from "@/components/shell/crumb-trail";
import type { SubPage } from "@/components/shell/sub-pages";
import type { NavCategory } from "@/lib/shell/categories";
import { expectedBriefLines } from "@/lib/home/figures";

/** Chantier 10, tour 13 : la place des blocs est connue dès le rendu serveur, rien ne descend après l'affichage. */
const categories = [
  {
    code: "haccp",
    label: "HACCP",
    href: "/haccp",
    entries: [{ href: "/haccp", label: "Aujourd'hui", also: ["/haccp"], match: ["/haccp"] }],
  },
] as unknown as NavCategory[];
const pages: SubPage[] = [
  { href: "/haccp", label: "Aujourd'hui", exact: true },
  { href: "/haccp/receptions", label: "Réceptions" },
];

describe("fil d'Ariane : le choix de page montre-t-il déjà la page parente ?", () => {
  it("oui sur une page de détail rangée sous une entrée du choix de page", () => {
    const t = crumbTrail("/haccp/receptions/nouvelle", categories, [pages]);
    expect(t?.crumbs.at(-1)).toEqual({ href: "/haccp/receptions", label: "Réceptions" });
    expect(t?.fromPicker).toBe(true);
  });
  it("non quand aucune entrée ne correspond : le lien de retour reste affiché", () => {
    expect(crumbTrail("/haccp/inconnue/1", categories, [pages])?.fromPicker).toBe(false);
    expect(crumbTrail("/haccp/receptions/nouvelle", categories, [])?.fromPicker).toBe(false);
  });
  it("aucun fil d'Ariane sur l'accueil ni sur une page de la navigation", () => {
    expect(crumbTrail("/", categories, [pages])).toBeNull();
    expect(crumbTrail("/haccp/receptions", categories, [pages])).toBeNull();
  });
});

describe("accueil : lignes de « En bref » réservées pendant le calcul", () => {
  const calm = { urgent: { count: 0, first: null }, openShifts: 0, away: 0, lateDeliveries: 0 };
  it("deux lignes de chiffres attendues en plus de celles connues, trois au plus", () => {
    expect(expectedBriefLines(calm)).toBe(2);
    expect(expectedBriefLines({ ...calm, openShifts: 1 })).toBe(3);
    expect(expectedBriefLines({ ...calm, openShifts: 1, away: 1, lateDeliveries: 2 })).toBe(3);
  });
});
