import { describe, expect, it } from "vitest";
import { reviewFeel } from "@/lib/reputation/personal-touch";
import { checkAutoReply } from "@/lib/reputation/reply-safety";
import { themesOf } from "@/lib/reputation/rules";

/** Google, tour 43 (C21-149 à C21-151) : ne remercier que d'un vrai compliment, ne parler que de ce que dit le client. */
const feel = (rating: number, text: string) => reviewFeel(text, rating);
const hold = (rating: number, text: string) => checkAutoReply({ rating, text }, "Merci.").hold;

/** Depuis le tour 49, « on mange bien » est un vrai compliment : le cadre reste regretté, les plats sont remerciés. */
it("un reproche poli suivi d'un vrai compliment garde les deux", () => {
  expect(reviewFeel("Le cadre mériterait un coup de peinture mais on mange bien", 4)).toEqual({
    praised: ["cuisine"],
    regretted: ["ambiance"],
  });
});

describe("un reproche poli n'est jamais remercié", () => {
  it.each([
    ["Le plat du jour était un peu sec", ["cuisine"]],
    ["Les desserts sont en dessous du reste", ["cuisine"]],
    ["Portions un peu justes pour les gros mangeurs", ["quantite"]],
    ["Service un peu trop rapide, on n'a pas le temps de souffler", ["service"]],
    ["Les prix ont augmenté mais la qualité reste", ["prix"]],
    ["J'aurais mis 5 étoiles si le service avait été plus rapide", ["service", "attente"]],
    ["Would have been 5 stars if the service was faster", ["service"]],
    ["L'accueil pourrait être plus souriant", ["service"]],
    ["Le service laisse un peu à désirer", ["service"]],
    ["Petite déception sur le dessert, le reste est excellent", ["cuisine"]],
    ["Nice atmosphere, though the music was too loud", ["ambiance"]],
  ])("4 ★ « %s »", (text, regretted) => {
    expect(feel(4, text)).toEqual({ praised: [], regretted });
  });
  it.each([
    "Bon restaurant, accueil perfectible",
    "L'addition arrive un peu tard",
    "Il manque juste un peu de choix en desserts",
  ])("4 ★ « %s » : aucun remerciement", (text) => {
    expect(feel(4, text).praised).toEqual([]);
  });
  it("à 3 ★, seul ce qui est complimenté est remercié", () => {
    expect(feel(3, "Le cadre est joli, la cuisine correcte sans plus, le service un peu dépassé.").praised).toEqual([
      "ambiance",
    ]);
  });
});

describe("la réponse ne parle que de ce que dit le client", () => {
  it.each([
    [4, "Bon rapport qualité prix, cadre sympa mais un peu bruyant", ["prix"], ["ambiance"]],
    [3, "Bonne ambiance, prix élevés, assiettes peu remplies", ["ambiance"], ["prix"]],
    [4, "Rien à reprocher à la cuisine, l'accueil est à travailler", ["cuisine"], ["service"]],
    [5, "Quartier sympa, restaurant très agréable", [], []],
    [4, "Ambiance top. Musique un peu forte à mon goût.", [], ["ambiance"]],
    [2, "Addition salée pour ce que c'est", [], ["prix"]],
    [2, "Notre réservation avait été perdue, on nous a placés près des toilettes", [], ["reservation"]],
    [4, "Assis à côté de la cuisine, un peu bruyant", [], ["ambiance"]],
    [5, "L'entrée du restaurant est jolie avec toutes ces fleurs", [], []],
    [4, "Le vin est cher par rapport aux plats", [], ["prix"]],
    [4, "Service impeccable, juste un peu long pour le dessert", ["service"], ["attente"]],
  ])("%i ★ « %s »", (rating, text, praised, regretted) => {
    expect(feel(rating, text)).toEqual({ praised, regretted });
  });
  it("les vrais compliments restent remerciés", () => {
    expect(feel(4, "De l'entrée au dessert, un vrai bonheur").praised).toEqual(["cuisine"]);
    expect(feel(5, "Toilettes propres, service aimable").praised).toEqual(["proprete", "service"]);
    expect(feel(4, "Serveuse sympa et plats copieux").praised).toEqual(["service", "cuisine", "quantite"]);
    expect(feel(5, "Moins cher que ce que je pensais et tellement bon").praised).toEqual(["prix"]);
  });
  it("les thèmes des avis suivent la même lecture", () => {
    expect(themesOf("Placés près des toilettes, service lent")).toEqual(["service", "attente"]);
    expect(themesOf("Toilettes sales")).toEqual(["proprete"]);
  });
});

describe("avis sans rien de grave : la réponse part sans relecture", () => {
  it.each([
    [5, "Équipe jeune et dynamique, cocktails originaux"],
    [5, "Rien à redire sur le service, plats généreux"],
    [5, "Réservation facile en ligne, table prête à l'heure"],
    [3, "Moyen. La viande était trop cuite. Serveuse adorable cependant."],
    [2, "Le service était bon avant, plus maintenant"],
  ])("%i ★ « %s »", (rating, text) => expect(hold(rating, text)).toEqual([]));
  it.each([
    [2, "Les jeunes de la table d'à côté ont été insultés par le patron"],
    [3, "Ils ont servi du poulet cru"],
    [4, "Très bon mais ils ont trouvé un cafard"],
    [2, "Un jeune serveur a touché ma fille"],
    [1, "Une ligne de cafards sur le mur"],
    [2, "Courants d'air et odeur de gaz"],
  ])("%i ★ « %s » attend toujours une personne", (rating, text) => expect(hold(rating, text)).not.toEqual([]));
});
