import { describe, expect, it } from "vitest";
import { themesOf, themeStats, type ReviewTheme } from "@/lib/reputation/rules";

/** Tour 87 (C21-241) : « Ce dont parlent vos clients » oubliait la propreté racontée et les avis étrangers. */
describe("sujets des avis pour l'analyse", () => {
  const TOLD: [ReviewTheme, string[]][] = [
    [
      "proprete",
      [
        "Un cheveu dans mon assiette.",
        "Des cafards dans la salle",
        "Tables collantes",
        "Verres mal lavés",
        "El baño estaba sucio",
        "Dirty glasses",
      ],
    ],
    ["attente", ["1h30 pour avoir nos plats", "Une demi-heure sans voir personne", "Servis en dix minutes chrono"]],
    ["service", ["Commande oubliée", "Serveur au téléphone", "Hôtesse très froide", "Personale scortese"]],
    ["cuisine", ["Excellent brunch !", "Pas de choix végétarien", "Muy rico todo", "Sehr leckeres Essen"]],
    ["prix", ["18 euros le burger, abusé", "Overpriced", "Troppo caro", "Zu teuer"]],
    ["quantite", ["Portions minuscules", "On repart le ventre vide"]],
    ["ambiance", ["Tables trop serrées", "Il fait froid en salle", "Vue sur la Seine", "Brouhaha permanent"]],
    ["reservation", ["Impossible de réserver", "Table donnée à d'autres malgré notre résa"]],
  ];
  it.each(TOLD)("%s : reconnu, en français et en langue étrangère", (theme, texts) => {
    for (const t of texts) expect(themesOf(t), t).toContain(theme);
  });

  it("une tournure qui ressemble à un sujet n'est pas comptée", () => {
    for (const t of [
      "Souris d'agneau fondante",
      "Verre de vin parfait",
      "Chers amis, merci !",
      "Une adresse chère à mon cœur",
      "On a attendu longtemps ce moment !",
      "Ouvert à 20h pour le dîner",
      "Je mets 5 étoiles",
      "Ça fait chaud au cœur",
      "On a plusieurs vies ici",
    ])
      expect(themesOf(t), t).not.toEqual(expect.arrayContaining(["proprete"]));
    expect(themesOf("Chers amis, merci !")).toEqual([]);
    expect(themesOf("On a attendu longtemps ce moment !")).toEqual([]);
    expect(themesOf("Ouvert à 20h pour le dîner")).toEqual([]);
    expect(themesOf("Je mets 5 étoiles")).toEqual([]);
    expect(themesOf("Il fait froid en salle")).not.toContain("cuisine");
  });

  it("le tableau remonte la propreté critiquée", () => {
    const { themes } = themeStats([
      { rating: 1, text: "Des cafards dans la salle" },
      { rating: 2, text: "Un cheveu dans la soupe" },
      { rating: 5, text: "Repas délicieux" },
    ]);
    expect(themes[0]).toMatchObject({ code: "proprete", negative: 2 });
  });
});
