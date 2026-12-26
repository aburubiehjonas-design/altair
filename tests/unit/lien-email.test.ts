import { describe, expect, it } from "vitest";
import { mailHref, tooLongForMailLink } from "@/lib/purchasing/mail-link";

const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140",
  IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const commande = (n: number) => ({
  to: ["commandes@fournisseur.test"],
  subject: "Commande BC-2026-0001",
  body: Array.from({ length: n }, () => "- Crème liquide (réf. 104587) : 4 colis de 6 L").join("\n"),
});

/** Tour 116 de l'appli Commande : une longue commande ne s'ouvrait pas dans la messagerie d'un ordinateur Windows. */
describe("e-mail prérempli au fournisseur", () => {
  it("commande courte : le lien porte tout le message", () => {
    expect(tooLongForMailLink(commande(3), WINDOWS)).toBe(false);
    expect(decodeURIComponent(mailHref(commande(3)))).toContain("4 colis de 6 L");
  });
  it("commande de 40 produits : à copier sous Windows, entière sur un téléphone", () => {
    expect(tooLongForMailLink(commande(40), WINDOWS)).toBe(true);
    expect(tooLongForMailLink(commande(40), IPHONE)).toBe(false);
    expect(mailHref(commande(40), "")).toBe("mailto:commandes@fournisseur.test?subject=Commande%20BC-2026-0001");
  });
});
