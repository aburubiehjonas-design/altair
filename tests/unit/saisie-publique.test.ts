import { describe, expect, it } from "vitest";
import { contientUnLien, surUneLigne } from "@/lib/format/saisie-publique";

/** C13-029 : un formulaire public ne glisse pas de lien dans un e-mail envoyé au nom du restaurant. */
describe("saisie publique reprise dans un e-mail", () => {
  it.each([
    "https://piege.example/x",
    "Gagnez sur www.piege.test",
    "Votre compte : piege-banque.com",
    "PIEGE.FR",
    "bit.ly/abc",
    "piege.zone/abc",
    "lea@exemple.test puis piege.com",
  ])("lien reconnu : %s", (v) => expect(contientUnLien(v)).toBe(true));
  it.each([
    "Dupont / Martin",
    "J.-M. O'Connor",
    "Jean.de La Tour",
    "Mme. Le Goff",
    "St.Martin",
    "Anniversaire, 2 chaises hautes. Merci !",
    "Écrivez-moi à lea@exemple.fr",
    "Arrivée vers 20h30...merci",
  ])("saisie normale : %s", (v) => expect(contientUnLien(v)).toBe(false));
  it("un nom tient sur une ligne", () => {
    expect(surUneLigne("Léa\n\nVotre compte est bloqué")).toBe("Léa Votre compte est bloqué");
  });
});
