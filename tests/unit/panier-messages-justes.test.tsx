import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CartAside, CartBanner } from "@/app/(app)/achats/catalogue/panier-apercu";
import { FicheIncomplete } from "@/app/(app)/achats/catalogue/panier-fournisseur-lignes";
import type { CartGroup } from "@/app/(app)/achats/catalogue/commun";
import { Money } from "@/lib/finance";

const texte = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
const groupe = (s: object) => ({ s: { id: "f", name: "Maraîcher", email: "x@y.fr", ...s }, lines: [] }) as never;

describe("panier sans réseau (CMD-369)", () => {
  // Au retour du réseau, seul le contenu du panier est partagé : aucune commande ne part toute seule.
  const cart = [{ itemId: "a", supplierId: "f", amount: "1" }];
  const commun = { cart, groups: [] as CartGroup[], total: Money.zero(), offline: true, onOpen: () => undefined };
  it("la barre et le panier de droite demandent de valider, sans promettre un envoi", () => {
    const barre = texte(
      renderToStaticMarkup(<CartBanner {...commun} posteGauge={null} poste="food" sharedBy={null} />),
    );
    const cote = texte(renderToStaticMarkup(<CartAside {...commun} fees={Money.zero()} posteBudget={undefined} />));
    expect(barre).toContain("à valider au retour");
    expect(cote).toContain("Validez-le dès que le réseau revient.");
    expect(barre + cote).not.toMatch(/envoi au retour|partira/);
  });
});

describe("numéro client manquant dans le panier (CMD-370)", () => {
  it("exigé par le restaurant : la commande restera en brouillon", () => {
    const t = texte(renderToStaticMarkup(<FicheIncomplete g={groupe({ noCustomerRef: true, refRequired: true })} />));
    expect(t).toContain("restera en brouillon");
    expect(t).not.toContain("À communiquer");
  });
  it("facultatif : le bon part avec « À communiquer »", () => {
    const t = texte(renderToStaticMarkup(<FicheIncomplete g={groupe({ noCustomerRef: true })} />));
    expect(t).toContain("À communiquer");
    expect(t).not.toContain("brouillon");
  });
});
