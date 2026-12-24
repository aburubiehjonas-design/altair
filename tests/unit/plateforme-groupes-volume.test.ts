import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GroupEstablishments } from "@/app/(app)/plateforme/groupes/group-establishments";
import { groupMatches } from "@/lib/platform/group-search";

const clients = Array.from({ length: 300 }, (_, i) => ({
  id: `c${i}`,
  name: `Client ${i}`,
  establishments: [{ id: `e${i}`, name: `Restaurant ${i}` }],
}));

describe("groupes avec beaucoup de clients (C14-042)", () => {
  it("la fiche n'affiche que les établissements du groupe et quelques clients", () => {
    const html = renderToStaticMarkup(
      createElement(GroupEstablishments, { clients, selected: ["e250", "e299"], elsewhere: {} }),
    );
    expect(html.match(/<fieldset/g)).toHaveLength(10);
    expect(html.match(/checked=""/g)).toHaveLength(2);
    expect(html).toContain("Montrer 50 clients de plus (290 autres)");
  });

  it("un restaurant dans plusieurs groupes : leur nombre, pas une étiquette qui sort de l'écran", () => {
    const html = renderToStaticMarkup(
      createElement(GroupEstablishments, {
        clients: clients.slice(0, 2),
        selected: [],
        elsewhere: { e0: ["Groupe du Marais", "Groupe de Lyon"], e1: ["Groupe seul"] },
      }),
    );
    expect(html).toContain("2 autres groupes");
    expect(html).toContain('title="Aussi dans : Groupe du Marais, Groupe de Lyon"');
    expect(html).toContain(">Groupe seul<");
  });

  it("un groupe se trouve par son nom, un client, un restaurant ou un gérant", () => {
    const g = {
      name: "Groupe du Marais",
      establishments: [{ name: "Café Crème", organizationName: "Société Rive Gauche" }],
      managers: [{ displayName: "Zoé Essai", email: "zoe@example.test" }],
    };
    for (const q of ["marais", "cafe creme", "rive", "zoe essai", "zoe@example"]) expect(groupMatches(g, q)).toBe(true);
    expect(groupMatches(g, "lyon")).toBe(false);
  });
});
