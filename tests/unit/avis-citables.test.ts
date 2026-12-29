import { describe, expect, it } from "vitest";
import { checkAutoReply } from "@/lib/reputation/reply-safety";
import { anonymizeReviewExcerpt, isShowableReview } from "@/lib/google-posts/rules";

/** Tour 120 : avis 5 étoiles recopiés tout seuls dans une actualité publique (C21-283). Avis fictifs. */
const montre = (text: string) => isShowableReview({ rating: 5, text });

describe("avis à ne pas recopier dans une publication", () => {
  it.each([
    ["On nous a offert un café pour laisser cet avis, très bon restaurant."],
    ["Free dessert if you leave a review, and the food is great!"],
    ["We got a 20% discount for this review, lovely dinner."],
    ["J'ai eu 50 % de réduction avec l'application, c'était délicieux."],
    ["Très bon menu à 15 euros le midi, avec entrée, plat et dessert."],
    ["Très bon rapport qualité prix, le plat du jour à 12,90 € est copieux."],
    ["Ouvert le dimanche soir, ce qui est rare dans le quartier, et très bon !"],
    ["Délicieux ! Suivez mes aventures gourmandes sur @lili_fictive"],
    ["Délicieux ! Mon compte Instagram : lili.fictive, venez voir les photos."],
    ["Très bon restaurant, contactez-moi au +32 475 00 00 00 pour des photos."],
    ["Je travaille ici et je peux vous dire que tout est frais et fait maison."],
    ["Je suis la cousine du chef, tout est délicieux et fait maison."],
    ["Ancien propriétaire du lieu, je suis ravi de voir une si belle reprise."],
    ["Bien meilleur depuis le changement de propriétaire, bravo !"],
    ["La serveuse blonde est magnifique, et la cuisine est excellente !"],
    ["Quel plaisir de voir de si jolies serveuses, repas très bon."],
    ["Le cuisinier est sorti de prison et il cuisine divinement bien."],
    ["Enfin un vrai restaurant français, tenu par des Français, excellent."],
    ["Bonne cuisine, pour des Chinois c'est très propre et rapide."],
    ["Délicieux, le personnel est adorable, vive la grève et à bas Macron !"],
    ["Mieux que le restaurant italien d'à côté, vraiment excellent."],
    ["On va au Bistrot-Fictif d'habitude, mais ici c'est vraiment autre chose, délicieux."],
    ["Best restaurant in Paris, better than all the others around."],
    ["Très bon, même si le quartier craint un peu le soir."],
    ["Le chef a perdu son étoile mais la cuisine reste excellente !"],
    ["Putain que c'est bon ! Allez-y les yeux fermés."],
    ["Nous avons fêté les 80 ans de ma mère, Mme Durand, un régal."],
    ["Repas d'anniversaire de Léo, 7 ans, école Jules Ferry, super accueil."],
    ["Test test test, avis de test pour voir si cela marche bien."],
  ])("%s", (t) => expect(montre(t)).toBe(false));
});

describe("avis ordinaires, toujours cités", () => {
  it.each([
    ["Excellent repas, service attentionné et rapide, nous reviendrons !"],
    ["Très bonne table, merci à toute l'équipe pour sa gentillesse."],
    ["La blanquette est un régal et la salle est magnifique."],
    ["Le serveur est très gentil, la carte est belle et variée."],
    ["Cuisine chinoise raffinée, les raviolis sont délicieux."],
    ["De vrais plats français comme chez ma grand-mère, un délice."],
    ["Nous étions 12 personnes, tout est arrivé en même temps, bravo !"],
    ["La meilleure pizza que j'ai mangée depuis longtemps."],
    ["Nous avons fêté nos 10 ans de mariage ici, une soirée parfaite."],
    ["Nouveau restaurant préféré, l'ambiance est chaleureuse."],
    ["Les noix de Saint-Jacques étaient parfaitement cuites."],
    ["Une terrasse au calme, dans une belle rue du quartier."],
    ["Un café gourmand à tester, le dessert maison est superbe."],
    ["Lovely place, the staff is so friendly and the food is great."],
    ["We came for my birthday and had a wonderful evening."],
    ["Great pasta, beautiful terrace and very kind waiters."],
    ["Le chef est venu nous saluer, un beau moment à table."],
    ["Le steak était cuit à la perfection, les frites maison aussi."],
  ])("%s", (t) => expect(montre(t)).toBe(true));
});

it("le prénom d'un salarié n'est pas recopié, la phrase reste", () => {
  const extrait = (t: string) => anonymizeReviewExcerpt(t, "Zoé Fictive");
  expect(extrait("Excellent repas, notre serveur Julien était au top du début à la fin !")).toBe(
    "Excellent repas, notre serveur était au top du début à la fin !",
  );
  expect(extrait("Great food, our waiter John was amazing and very funny.")).toBe(
    "Great food, our waiter was amazing and very funny.",
  );
  expect(extrait("Les serveuses Anna et Lina sont adorables, quel accueil.")).toBe(
    "Les serveuses sont adorables, quel accueil.",
  );
});

/** « Un délice » était un mot inconnu : la réponse à un compliment attendait une personne pour rien (C21-284). */
it.each([
  ["La tarte est un délice."],
  ["Un pur délice !"],
  ["Le burger est une tuerie."],
  ["Un bijou, cette adresse."],
  ["Les papilles en émoi."],
])("compliment courant, réponse sans relecture : %s", (text) =>
  expect(checkAutoReply({ rating: 5, text, translation: null }, "").hold).toEqual([]),
);
