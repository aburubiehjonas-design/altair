import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DejaConnecte } from "@/app/inscription/deja-connecte";

const pour = { name: "Léa Exemple", email: "lea@exemple.fr" };
const html = (connecte: { name: string; email: string } | null) =>
  renderToStaticMarkup(<DejaConnecte connecte={connecte} pour={pour} />);

describe("lien personnel ouvert par quelqu'un d'autre (C07-176)", () => {
  it("prévient la personne connectée, en nommant les deux comptes", () => {
    const h = html({ name: "Sam Patron", email: "sam@exemple.fr" });
    expect(h).toContain("Léa Exemple");
    expect(h).toContain("le compte de Sam Patron");
    expect(html({ name: "Anne Patron", email: "anne@exemple.fr" })).toContain("le compte d&#x27;Anne Patron");
  });
  it("se tait sans session, ou quand c'est la bonne personne", () => {
    expect(html(null)).toBe("");
    expect(html({ name: "Léa Exemple", email: "LEA@exemple.fr" })).toBe("");
  });
});
