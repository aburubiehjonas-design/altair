import { describe, expect, it } from "vitest";
import { applyCardMessage, defaultCard } from "@/lib/reputation/review-card";

const d = { name: "Bistrot Test", adresse: "1 rue Exemple, 75000 Paris", telephone: "0102030405", brand: null };
const dit = (m: string, c = defaultCard(d)) => applyCardMessage(c, m, d);

describe("carte d'avis, modifier par message (appli MARKETING, tour 37)", () => {
  it("un texte trop long n'est jamais coupé en silence : la carte ne change pas, le compte est dit", () => {
    for (const m of [
      `phrase : ${"mot ".repeat(50)}`,
      `titre : ${"a".repeat(61)}`,
      `ajoute adresse ${"a".repeat(121)}`,
    ]) {
      const r = dit(m);
      expect(r.replies.join(" "), m.slice(0, 12)).toMatch(/^Trop long : \d+ caractères, \d+ au plus/);
      expect(r.card).toEqual(defaultCard(d));
    }
    expect(dit("a".repeat(401)).replies).toEqual([
      "Trop long : 401 caractères, 400 au plus. Rien n'est changé, raccourcissez puis renvoyez.",
    ]);
  });
  it("« enlève le téléphone du verso » ne retire que le téléphone", () => {
    const r = dit("Enlève le téléphone du verso").card;
    expect([r.verso, r.infos.telephone, r.infos.adresse]).toEqual([true, "", d.adresse]);
    expect(dit("Supprime le verso").card.verso).toBe(false);
    expect(dit("Ajoute l'adresse au verso", { ...defaultCard(d), verso: false }).card).toMatchObject({
      verso: true,
      infos: { adresse: d.adresse },
    });
  });
  it("les deux-points ne sont plus obligatoires quand la valeur est évidente", () => {
    expect(dit("téléphone 06 12 34 56 78").card.infos.telephone).toBe("06 12 34 56 78");
    expect(dit("horaires 12h-14h et 19h-22h").card.infos.horaires).toBe("12h-14h et 19h-22h");
    expect(dit("Change le titre en « Chez Léa »").card.titre).toBe("Chez Léa");
    // Une couleur ou une taille n'est pas un nouveau nom.
    expect(dit("change le nom en doré").card).toMatchObject({ titre: d.name, colors: { texte: "#e8b931" } });
    expect(dit("mets le titre en plus grand").card.titre).toBe(d.name);
  });
  it("prévient quand le texte se lit mal sur le fond, une fois toutes les consignes lues", () => {
    const mal = /se lisent mal/;
    expect(dit("Texte bleu marine").replies.join(" ")).toMatch(mal);
    expect(dit("Texte noir et fond blanc").replies.join(" ")).not.toMatch(mal);
    expect(dit("Fond bleu marine et texte blanc").replies.join(" ")).not.toMatch(mal);
  });
});
