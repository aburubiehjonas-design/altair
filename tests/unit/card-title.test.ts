import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardTitle } from "@/components/ui/primitives";

/** C14-166 : au téléphone, une explication ne se serre plus dans une colonne étroite à côté du badge ou du bouton. */
const html = (props: object) =>
  renderToStaticMarkup(
    createElement(CardTitle, { hint: "Aide", ...props } as Parameters<typeof CardTitle>[0], "Titre"),
  );

describe("titre de carte", () => {
  it("passe l'explication sous le titre et l'action au téléphone", () => {
    expect(html({ action: "Badge" })).toContain("max-sm:col-span-2");
    expect(html({ action: "Badge" })).toContain("max-sm:contents");
  });
  it("ne change rien sans action, ou quand l'action passe déjà dessous", () => {
    expect(html({})).not.toContain("max-sm:col-span-2");
    expect(html({ action: "Badge", wrap: true })).not.toContain("max-sm:col-span-2");
  });
});
