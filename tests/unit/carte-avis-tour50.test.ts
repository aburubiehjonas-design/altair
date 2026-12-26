import { describe, expect, it } from "vitest";
import { applyCardMessage, defaultCard, type CardDefaults } from "@/lib/reputation/review-card";

/** Tour 50 : consignes courantes mal comprises par la carte d'avis (certaines s'imprimaient de travers). Données inventées. */
const D: CardDefaults = {
  name: "Le Lion d'Or",
  brand: null,
  adresse: "1 rue des Exemples",
  telephone: "01 23 45 67 89",
  site: "exemple.fr",
};
const say = (message: string) => applyCardMessage(defaultCard(D), message, D);

describe("rien d'absurde n'est imprimé", () => {
  it("« Ajoute le numéro de téléphone » reprend le vrai numéro", () => {
    expect(say("Ajoute le numéro de téléphone").card.infos.telephone).toBe("01 23 45 67 89");
  });
  it.each(["Ajoute l'adresse du restaurant", "Mets l'adresse complète"])("%s", (m) => {
    expect(say(m).card.infos.adresse).toBe("1 rue des Exemples");
  });
  it("« Ajoute les horaires du restaurant » demande les horaires", () => {
    const r = say("Ajoute les horaires du restaurant");
    expect(r.card.infos.horaires).toBe("");
    expect(r.replies[0]).toContain("Donnez la valeur");
  });
  it("les horaires en deux services restent entiers", () => {
    const r = say("Ajoute les horaires : 12h-14h30 et 19h-22h30");
    expect(r.card.infos.horaires).toBe("12h-14h30 et 19h-22h30");
  });
  it.each(["Mets la phrase en anglais", "Traduis en anglais"])("%s : rien ne change, ALTAIR le dit", (m) => {
    const r = say(m);
    expect(r.card).toEqual(defaultCard(D));
    expect(r.replies.join()).toContain("Je ne traduis pas");
  });
});

describe("consignes de tous les jours", () => {
  it("les nuances dites sont respectées", () => {
    const fond = (m: string) => say(m).card.colors.fond;
    expect(fond("Fond vert foncé")).not.toBe(fond("Fond vert"));
    expect(fond("Fond bleu clair")).not.toBe(fond("Fond bleu"));
    expect(fond("Fond bleu turquoise")).toBe(fond("Fond turquoise"));
    expect(say("Fond vert foncé").replies).toEqual(["Fond : vert foncé."]);
  });
  it("un fond gris clair garde un texte lisible", () => {
    expect(say("Fond gris clair").card.colors.texte).toBe("#1f2633");
    expect(say("Fond gris clair").replies.join()).not.toContain("Attention");
  });
  it("le verbe vaut pour tous les éléments cités", () => {
    const r = say("Retire l'adresse et le téléphone");
    expect(r.card.infos).toMatchObject({ adresse: "", telephone: "", site: "exemple.fr" });
    expect(r.replies.join()).not.toContain("pas compris");
  });
  it("écris une phrase sans les deux-points", () => {
    expect(say("Écris Merci et à bientôt").card.phrase).toBe("Merci et à bientôt");
    expect(say("Écris « Laissez-nous un avis »").card.phrase).toBe("Laissez-nous un avis");
    expect(say("Écris le nom en doré").card.colors.texte).toBe("#e8b931");
  });
  it("« Fond noir sans logo » fait les deux", () => {
    const { card } = say("Fond noir sans logo");
    expect([card.colors.fond, card.logo]).toEqual(["#111111", false]);
    expect(say("Écris en doré").card.colors).toMatchObject({ texte: "#e8b931", fond: defaultCard(D).colors.fond });
  });
  it("numéro, étoiles, QR et format", () => {
    expect(say("Notre numéro est le 01 44 55 66 77").card.infos.telephone).toBe("01 44 55 66 77");
    expect(say("Pas d'étoiles").card.stars).toBe(false);
    expect(say("Rétrécis le QR").card.qrMm).toBeLessThan(defaultCard(D).qrMm);
    expect(say("Format carré").card.format).toBe("autocollant");
    expect(say("Texte plus grand").replies[0]).toContain("toute la place");
  });
});
