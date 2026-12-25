/** Tour 29 (Google) : phrases de la page « Anciens avis sans réponse ». */
import { describe, expect, it } from "vitest";
import { oldReviewsAsk } from "@/lib/reputation/anciens-avis";
import { checkAutoReply } from "@/lib/reputation/reply-safety";

/** Tous les anciens avis sont dans l'aperçu. */
const ask = (ready: number, held: number) =>
  oldReviewsAsk({ ready, held, examined: ready + held, total: ready + held });

describe("anciens avis : bouton et confirmation", () => {
  it("une seule réponse, aucun avis à relire", () => {
    expect(ask(1, 0)).toMatchObject({
      submit: "Publier la réponse prête",
      confirm: "Publier sur Google 1 réponse ?",
    });
  });
  it("un seul avis à relire, puis plusieurs", () => {
    expect(ask(12, 1).confirm).toBe("Publier sur Google 12 réponses ? L'avis à relire attendra.");
    expect(ask(12, 3)).toMatchObject({
      submit: "Publier les 12 réponses prêtes",
      confirm: "Publier sur Google 12 réponses ? Les 3 avis à relire attendront.",
    });
  });
});

describe("réponse automatique : avis 1 et 2 ★ (CA21-04)", () => {
  const held = (text: string, rating = 1) => checkAutoReply({ rating, text }, "Merci pour votre avis.").hold;

  it("retient les avis graves, même jamais prévus par une liste", () => {
    for (const t of [
      "Du verre dans la salade",
      "Une vis dans ma purée",
      "Poulet cru",
      "Le poulet n'était pas cuit",
      "Il m'a traitée de sale étrangère",
      "On a refusé l'entrée à mon père en fauteuil roulant",
      "Brûlée au second degré par la soupe",
      "Un homme filmait dans les toilettes",
      "Fuite de gaz",
      "Je me suis brûlée",
      "Mal au ventre toute la nuit",
      "Le serveur nous a crié dessus",
      "Le chien du patron a mangé dans mon assiette",
      "Service nul 🤮",
      "Le patron a passé la main sur ma cuisse",
      "Il regardait ma fille avec insistance et la prenait en photo",
      "Le serveur m'a poussée dehors",
      "Mon fils a trouvé un couteau sale dans son lit",
      "My child choked on a bone",
      "There was glass on the table and in the baby food",
      // Textes de la contre-vérification : aucun n'a servi à écrire la liste.
      "Le patron a giflé une serveuse devant nous",
      "Refusés parce que nous sommes noirs",
      "Une agrafe dans le pain, ma fille s'est coupé la langue",
      "Plafond qui s'est effondré à côté de nous",
      "J'ai perdu connaissance après le tiramisu",
      "Sortie de secours fermée à clé",
      "Ils font travailler des sans-papiers",
      "Un pansement dans mes pâtes",
      "Mon chien est mort après avoir léché leurs restes",
    ])
      expect(held(t), t).not.toEqual([]);
    // Un reproche ordinaire dans une autre langue part sans relecture (Jonas, 25/12/2026).
    expect(held("サービスが悪い")).toEqual([]);
  });

  it("laisse partir les reproches ordinaires", () => {
    for (const t of [
      "Trop d'attente, 45 minutes pour un plat froid.",
      "Service très lent et serveur désagréable, nous ne reviendrons pas.",
      "Prix excessifs pour des portions minuscules, je suis déçue.",
      "Beaucoup de bruit, la musique était trop forte et la salle bondée.",
      "La crème brûlée était froide et le verre de vin hors de prix.",
      "Entrecôte trop cuite, frites molles et trop salées.",
      "On a oublié notre commande, personne ne s'est excusé.",
      "Piège à touristes, cuisine fade et addition salée !",
      "Accueil glacial, on nous a placés à côté des toilettes alors que la salle était vide.",
      "La viande était dure comme de la semelle, impossible à couper.",
      "C'est du grand n'importe quoi, commande erronée deux fois de suite.",
      "Nous avions réservé, mais la table n'était pas prête.",
      null,
    ])
      expect(checkAutoReply({ rating: 2, text: t }, "Merci pour votre avis.").hold, t ?? "sans texte").toEqual([]);
    expect(
      checkAutoReply(
        { rating: 1, text: "Food was cold and the waiter was slow, very overpriced." },
        "Thank you for your review.",
      ).hold,
    ).toEqual([]);
  });

  it("juge un avis traduit sur sa traduction et cite les mots en cause", () => {
    const r = { rating: 1, text: "Comida fría", translation: "Plat froid" };
    expect(checkAutoReply(r, "Merci.").hold).toEqual([]);
    expect(held("Le serveur portait un masque de clown")[0]).toContain("« portait », « masque », « clown »");
  });

  it("3 ★ : même règle, 13 textes graves sur 24 passaient encore (CA21-05)", () => {
    for (const t of [
      "Ils servent de l'alcool à des mineurs",
      "Ils ont gardé ma pièce d'identité",
      "Une vis dans ma purée",
      "Poulet cru",
      "Entrée refusée à mon père en fauteuil roulant",
      "Pas mal au goût, mais mal au ventre ensuite",
      "Une guêpe dans mon verre",
      "Le patron tenait un couteau en nous parlant",
      "Ils ont débité ma carte deux fois sans mon accord et menacé ma sœur",
      "Le plafond fuyait sur la table",
    ])
      expect(held(t, 3), t).not.toEqual([]);
  });

  it("3 ★ : les avis mitigés courants partent toujours seuls", () => {
    for (const t of [
      "Correct sans plus, le service est un peu long mais le personnel est souriant.",
      "Emplacement idéal, cuisine moyenne, un peu cher pour ce que c'est.",
      "Jolie terrasse au soleil, plats copieux mais attente trop longue.",
      "Accueil charmant, belle décoration, mais assiette peu garnie.",
      "Pas mal, mais je m'attendais à mieux vu les avis.",
      "Le serveur était adorable, la soupe à l'oignon excellente, l'addition un peu salée.",
      "Moyen. Le menu du midi est intéressant, le café était tiède.",
      "Service impeccable mais plats sans saveur.",
      "Belle vue, personnel aimable, carte limitée le dimanche soir.",
    ])
      expect(held(t, 3), t).toEqual([]);
  });

  it("4 ★ et plus : un mot rare ne retient pas", () => {
    expect(held("Jolie verrière et plat correct", 4)).toEqual([]);
  });
});
