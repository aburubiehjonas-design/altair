import { describe, expect, it } from "vitest";
import { securiteDite } from "@/lib/ialtair/securite-dites";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { normaliser } from "@/lib/ialtair/texte";
import { urgenceDemandee } from "@/lib/ialtair/urgences";

const titre = (q: string) => regleSecurite(normaliser(q))?.titre ?? null;
const urgence = (q: string) => urgenceDemandee(normaliser(q))?.titre ?? null;

describe("questions de sécurité dites en cuisine (C06-449 à C06-456)", () => {
  it.each([
    ["Quand changer un extincteur ?", "Quand changer un extincteur"],
    ["Il faut remplacer les extincteurs ?", "Quand changer un extincteur"],
    ["Une ampoule est grillée", "Une lumière qui ne marche plus"],
    ["La lumière du couloir ne marche plus", "Une lumière qui ne marche plus"],
    ["Qui doit signer le registre ?", "Qui signe le registre de sécurité"],
    ["Comment noter un contrôle ?", "Noter un contrôle dans le registre"],
    ["Qui a accès au registre de sécurité ?", "Qui peut ouvrir le registre de sécurité"],
    ["Imprime le registre de sécurité", "Le registre de sécurité en PDF"],
    ["Comment noter un accident ?", "Noter un accident"],
    ["Que faire si le contrôle est non conforme ?", "Un contrôle non conforme"],
    ["Les chaussures de sécurité, qui les paie ?", "Chaussures de sécurité et protections"],
  ])("%s", (q, attendu) => expect(titre(q)).toBe(attendu));

  it.each([
    "Comment noter un contrôle de température ?",
    "Qui doit signer le registre du personnel ?",
    "La lampe chauffante est cassée",
    "La lumière du frigo est grillée",
    "Combien coûte un extincteur à changer ?",
    "Qui signe les contrats ?",
    "Comment noter une livraison non conforme ?",
    "Comment ajouter un salarié ?",
  ])("laisse à une autre réponse : %s", (q) =>
    expect([
      "Quand changer un extincteur",
      "Une lumière qui ne marche plus",
      "Qui signe le registre de sécurité",
      "Noter un contrôle dans le registre",
      "Un contrôle non conforme",
      "Noter un accident",
    ]).not.toContain(titre(q)),
  );

  it("un feu passé reçoit la suite, un feu possible garde l'urgence", () => {
    expect(urgence("On a eu un départ de feu hier")).toBe("Après un départ de feu");
    expect(urgence("Il y a eu un incendie la semaine dernière")).toBe("Après un départ de feu");
    expect(urgence("On a eu un départ de feu")).toBe("Un feu en cuisine");
    expect(urgence("On a un départ de feu dans la cuisine")).toBe("Un feu en cuisine");
    expect(urgence("On a eu un feu hier et ça fume encore")).toBe("Un feu qui ne s'éteint pas");
    expect(urgence("Il y a eu un incendie hier et le feu a repris")).toBe("Un feu qui ne s'éteint pas");
  });

  it("le médecin du travail mène aux visites médicales, la hotte « aux normes » à ses dates", () => {
    expect(securiteDite(normaliser("Le médecin du travail doit passer quand ?"))).toBe("visites medicales a prevoir");
    expect(securiteDite(normaliser("Quand appeler le médecin du travail ?"))).toBeNull();
    expect(securiteDite(normaliser("La hotte est aux normes ?"))).toBe("la hotte est a jour");
  });
});

describe("suite des questions dites en cuisine (C06-462 à C06-465)", () => {
  it.each([
    ["On peut stocker des cartons dans le couloir ?", "Ranger dans un couloir ou un escalier"],
    ["Le monte-charge est bloqué", "Un monte-charge ou un ascenseur bloqué"],
    ["Qui doit vérifier les extincteurs ?", "Qui vérifie les extincteurs"],
    ["J'ai déjà déclaré l'accident", "Un accident déjà déclaré"],
    ["Mon extincteur a 12 ans", "Quand changer un extincteur"],
    ["Est-ce que je dois avoir une couverture anti-feu ?", "Détecteur, couverture anti-feu, extinction automatique"],
  ])("%s", (q, attendu) => expect(titre(q)).toBe(attendu));

  it("des coups de feu ne sont pas un incendie ; un rush non plus", () => {
    for (const q of ["J'ai entendu des coups de feu dans la rue", "Des coups de feu dehors", "On nous tire dessus"])
      expect(urgence(q), q).toBe("Une menace grave");
    expect(urgence("On a eu un gros coup de feu hier")).toBeNull();
    expect(urgence("La hotte tire mal")).not.toBe("Une menace grave");
    expect(urgence("Le feu a pris dans la friteuse pendant le coup de feu")).toBe("Un feu en cuisine");
  });

  it("un feu d'hier encore chaud garde l'urgence", () => {
    for (const reste of ["et il refume", "il reste de la braise", "et ça couve", "et le mur est chaud"])
      expect(urgence(`On a eu un feu hier ${reste}`), reste).toBe("Un feu qui ne s'éteint pas");
  });

  it("un tirage ou un rush devant le four n'est pas une menace ; un mur brûlant et un bidon goûté sont compris (C06-466)", () => {
    for (const q of ["On a un coup de feu devant le four", "La cheminée ça tire", "La hotte, ça tire"])
      expect(urgence(q), q).not.toBe("Une menace grave");
    for (const q of ["Un coup de feu devant le restaurant", "Un coup de feu devant", "Dehors ça tire"])
      expect(urgence(q), q).toBe("Une menace grave");
    expect(urgence("Le mur est brûlant derrière le four")).toBe("Un mur brûlant");
    expect(urgence("La cloison derrière le piano est très chaude")).toBe("Un mur brûlant");
    expect(urgence("Le mur est brûlant au soleil")).toBeNull();
    expect(urgence("Un client a goûté le liquide du bidon")).toBe("Un produit chimique avalé, respiré ou reçu");
  });

  it("une personne bloquée dans le monte-charge passe avant la panne", () => {
    expect(urgence("Un salarié est bloqué dans le monte-charge")).toBe("Une personne enfermée");
  });
});
