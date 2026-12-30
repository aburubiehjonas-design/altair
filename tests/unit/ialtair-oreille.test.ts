import { describe, expect, it } from "vitest";
import { commeElleSecrit } from "@/lib/ialtair/oreille";
import { memeSon } from "@/lib/ialtair/oreille-sons";

describe("les mots écrits comme ils se prononcent (tour 189)", () => {
  it.each([
    ["loye", "loyer"],
    ["marje", "marge"],
    ["saumont", "saumon"],
    ["caffe", "cafe"],
    ["janvie", "janvier"],
    ["accidan", "accident"],
    ["anulation", "annulation"],
    ["cliens", "clients"],
    ["raporter", "rapporter"],
    ["lursaff", "l'urssaf"],
    ["lalcool", "l'alcool"],
    ["deure", "d'heure"],
    ["dabsence", "d'absence"],
  ])("« %s » est « %s »", (ecrit, juste) => {
    expect(memeSon(ecrit)).toBe(juste);
  });

  it.each(
    "absente absenter absentes absentee absentees alcoolee alcoolees alcooles annuelle annuelles aoute aouter aoutes aoutee aoutees argentes argentee argentees connections derny dernys documente documentes degraisser degreer extrade extrader extrades hachat hachates heur heurs juill lachat lachates mahous manuel manuelle manuelles manuels machat machates rentabilises restaurantes resulta salat salates servisse servisses stocke stockes anes ecarte ecartes pays comment banc plate vend tante derniers ouvertes meilleures calcules vent serveurs clients marges bouche leur meure margent camille karim yanis metro".split(
      " ",
    ),
  )("« %s » reste tel quel", (mot) => {
    expect(memeSon(mot)).toBeNull();
  });
});

describe("la question dite à voix haute, comme elle s'écrit", () => {
  it.each([
    ["Dis donc, le frigo il a eu un souci", "le frigo a eu un souci"],
    ["Lou elle est là demain ou elle est en repos", "Lou est là demain ou elle est en repos"],
    ["Qui c'est qui fait la fermeture ce soir", "qui fait la fermeture ce soir"],
    ["C'est quand que je dois payer la TVA déjà ?", "quand est-ce que je dois payer la TVA?"],
    ["Il finit à quelle heure Lou", "Lou finit à quelle heure"],
    ["J'ai fait combien d heurs", "J'ai fait combien d heures"],
    ["J'aimerais bien savoir ce qui se vend pas", "ce qui se vend pas"],
    ["Combien ma raporter la terasse", "Combien ma rapporter la terrasse"],
  ])("« %s »", (dite, ecrite) => {
    expect(commeElleSecrit(dite)).toBe(ecrite);
  });

  it.each([
    "Le chiffre d'affaires de novembre",
    "Il me reste combien de congés pour Karim",
    "Comment tu calcules le résultat ?",
    "Et hier ?",
    "Le CA de la Brasserie Loyé",
    "Mon patron refuse mes congés",
  ])("« %s » ne change pas", (question) => {
    expect(commeElleSecrit(question)).toBeNull();
  });
});
