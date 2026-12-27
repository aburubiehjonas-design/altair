/** Réception d'un produit commandé sans prix (audit 360°, C03-290 et C03-291) : le prix livré n'est pas un écart. */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ReceptionRow } from "@/app/(app)/achats/commandes/reception-lignes";

vi.mock("server-only", () => ({}));

const ligne = (unitPriceHt: string, recu: string) => {
  const l = { id: "l", name: "Beurre", unit: "kg", quantity: "18", unitPriceHt, size: null, base: { quantity: "18" } };
  const r = {
    vals: { l: { q: "18", p: recu } },
    extra: {},
    temps: {},
    done: new Set(),
    tooWarm: () => false,
    sentQ: (_: unknown, v: string) => v,
    sentP: (_: unknown, v: string) => v,
    signedTemp: () => null,
  };
  const props = { r, l, haccp: false } as unknown as Parameters<typeof ReceptionRow>[0];
  const html = renderToStaticMarkup(<ReceptionRow {...props} />);
  return { etat: /data-state="([^"]*)"/.exec(html)![1], texte: html.replace(/<[^>]*>/g, "") };
};

describe("ligne d'une réception", () => {
  it("commandé sans prix, livré à 7,90 € : pas d'écart, « à confirmer » au lieu de 0,00 €", () => {
    const l = ligne("0", "7,90");
    expect(l.etat).toBe("a_valider");
    expect(l.texte).toContain("prix à confirmer");
    expect(l.texte).toContain("7,90");
    expect(l.texte).not.toContain("0,00");
  });
  it("commandé à 7 €, livré à 7,90 € : écart", () => {
    expect(ligne("7", "7,90").etat).toBe("ecart");
  });
});
