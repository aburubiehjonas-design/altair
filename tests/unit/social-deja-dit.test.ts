import { describe, expect, it } from "vitest";
import { seasonalMoments } from "@/lib/google-posts/rules";
import { announcesClosure, mentionsMoment, quotesReview, tellsPhoto, toldByHand } from "@/lib/social/deja-dit";

const moment = (day: string, code: string) => seasonalMoments(day).find((m) => m.code.startsWith(code))!.code;

describe("sujets déjà publiés à la main (C04-365, C04-366)", () => {
  it("reconnaît un moment de l'année, quelle que soit sa façon d'être écrit", () => {
    expect(mentionsMoment("Menu spécial St-Valentin, réservez !", moment("2027-02-10", "saint-valentin"))).toBe(true);
    expect(mentionsMoment("Notre menu du Nouvel An est prêt", moment("2026-12-28", "nouvel-an"))).toBe(true);
    expect(mentionsMoment("Pour la Chandeleur, on vous attend", moment("2027-01-30", "chandeleur"))).toBe(true);
    expect(mentionsMoment("Fermé pour Pâques", moment("2027-03-25", "paques"))).toBe(true);
    expect(mentionsMoment("Belle Saint-Valentin", moment("2027-01-30", "chandeleur"))).toBe(false);
  });
  it("« a été » n'est pas l'été", () => {
    const ete = moment("2027-06-22", "ete");
    expect(mentionsMoment("La terrasse a été refaite", ete)).toBe(false);
    expect(mentionsMoment("La carte de l'été est là", ete)).toBe(true);
  });
  it("reconnaît un avis cité, coupé ou non, mais pas trois mots communs", () => {
    const long = "Une très belle adresse, accueil chaleureux et assiettes généreuses du début à la fin.";
    expect(quotesReview(`« ${long} »\nMerci !`, "Une très belle adresse, accueil chaleureux et assiettes…")).toBe(true);
    expect(quotesReview("Une très belle adresse à découvrir", long)).toBe(false);
    expect(quotesReview("Très bon", "Très bon")).toBe(false);
  });
  it("un plat se répète, une photo de la salle non", () => {
    expect(tellsPhoto(["Notre crème brulée du jour"], "Crème brûlée")).toBe(true);
    expect(tellsPhoto(["On ouvre la terrasse"], "Terrasse")).toBe(false);
    expect(tellsPhoto(["Bonjour"], null)).toBe(false);
  });
  it("une fermeture s'annonce toujours", () => {
    expect(toldByHand(["Fermé le 12 mai"], { source: "horaires", key: "k", day: "2027-05-12", closed: true })).toBe(
      false,
    );
  });
});

describe("un texte qui annonce une fermeture (C04-370)", () => {
  it.each([
    "Nous serons fermés lundi",
    "Congés d'été",
    "On ferme une semaine",
    "Réouverture mardi",
    "FERMÉ lundi",
    "Fermeture annuelle",
    "Pas fermés lundi, mais fermés mardi",
    "Nous serons fermés, pas de service le soir",
    "On ne sera pas là : fermé tout le week-end",
  ])("%s", (t) => expect(announcesClosure(t)).toBe(true));
  it.each([
    "On n’est pas fermés le 1er mai, venez !",
    "Nous ne serons pas fermés à Noël",
    "Jamais fermé, même en août",
    "Nous ne fermons pas cet été",
    "On ne ferme pas ce lundi",
    "Pas de fermeture en août",
    "Ouvert tout l'été, sans congés",
    "Le 14 juillet, pas de congés pour la cuisine",
  ])("le contraire d'une fermeture (CA04-15) : %s", (t) => expect(announcesClosure(t)).toBe(false));
  it.each(["Poulet fermier rôti", "Œufs de la ferme", "Venez goûter la tarte"])("%s : non", (t) =>
    expect(announcesClosure(t)).toBe(false),
  );
});
