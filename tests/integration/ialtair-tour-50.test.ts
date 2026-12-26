/** IA.LTAIR : numéro de semaine au milieu de la phrase, suites après une réponse sans chiffre (audit 360°, tour 50, C15-447 à 453). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { motsOublies } from "@/lib/ialtair/mots-oublies";
import { lirePeriode } from "@/lib/ialtair/periode";
import { demandeHeures, ventesParServeur } from "@/lib/ialtair/precision";
import type { Bloc, Contexte } from "@/lib/ialtair/reponse";
import { calculer } from "@/lib/ialtair/savoir";
import { normaliser } from "@/lib/ialtair/texte";
import { urgenceDemandee } from "@/lib/ialtair/urgences";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const AUJOURDHUI = "2026-12-24";
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
/** Pose les questions l'une après l'autre dans la même conversation ; rend la dernière réponse. */
const dire = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(A.ctx, q, vue, avant, new Date(`${AUJOURDHUI}T11:00:00Z`));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour50");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour50 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("le numéro de semaine, où qu'il soit dans la phrase (C15-447)", () => {
  it.each([
    ["en semaine 47 on a fait combien", "2026-11-16", "2026-11-22"],
    ["semaine 47 combien de couverts", "2026-11-16", "2026-11-22"],
    ["la semaine 47 a rapporte combien", "2026-11-16", "2026-11-22"],
    ["le ca de la semaine 50 de l an dernier", "2025-12-08", "2025-12-14"],
    ["semaine 12 de l annee derniere", "2025-03-17", "2025-03-23"],
    ["semaine 50 cette annee", "2026-12-07", "2026-12-13"],
    ["ca semaine 48", "2026-11-23", "2026-11-29"],
    ["entre les semaines 40 et 42 on a fait combien", "2026-09-28", "2026-10-18"],
  ])("%s", (q, from, to) => expect(lirePeriode(q, AUJOURDHUI)?.entiere).toEqual({ from, to }));
  it.each(["cette semaine 2 cuisiniers sont malades", "par semaine 4 services", "une semaine 3 jours"])(
    "« %s » : ce n'est pas un numéro",
    (q) => expect(lirePeriode(q, AUJOURDHUI)?.dit ?? "").not.toMatch(/la semaine \d/),
  );
  it("une fermeture en semaine 8 se compare à la semaine 8, et non à la semaine en cours", async () => {
    const b = await dire("Si je ferme deux jours en semaine 8, je perds combien ?");
    expect(b.portee).toContain("février");
  });
});

describe("la marge d'un produit au prix et au coût écrits (C15-448)", () => {
  it.each([
    ["combien je gagne sur un cafe a 2,50 qui coute 0,35", "1,92"],
    ["je gagne combien sur une pizza a 13 euros si elle me revient a 3,10", "8,72"],
    ["quelle marge sur un burger a 15 avec un cout de 4,20", "9,44"],
  ])("%s", (q, marge) => {
    const c = calculer(q);
    expect(c?.titre).toBe("Marge d'un plat");
    expect(c?.texte).toContain(marge);
  });
});

/** 3 € TTC font 2,73 € HT ; moins 0,35 €, il reste 2,38 €. */
describe("« et à X » après une marge change le prix, sauf si le coût est nommé (C15-454)", () => {
  const texte = async (...q: string[]) => (await dire(...q)).texte.replace(/[\u202f\u00a0]/g, " ");
  it.each([
    ["Combien je gagne sur un café à 2,50 qui coûte 0,35 ?", "Et à 3 euros ?", "2,38 €"],
    ["Combien je gagne sur un café à 2,50 qui coûte 0,35 ?", "et à trois euros", "2,38 €"],
    ["Combien je gagne sur un café à 2,50 qui coûte 0,35 ?", "et à 3", "2,38 €"],
    ["Combien je gagne sur un café à 2,50 qui me revient à 0,35 ?", "et si je le vends 3 euros", "2,38 €"],
    ["Mon café à 2,50 me coûte 0,35", "et pour 3 euros", "2,38 €"],
    ["Coût 0,35 vendu 2,50, quelle marge", "et à 3 euros", "2,38 €"],
    ["Un produit acheté 0,35 revendu 2,50, quelle marge ?", "et à 3 euros", "2,38 €"],
    // 2,50 € TTC font 2,27 € HT ; moins 0,50 €, il reste 1,77 €.
    ["Combien je gagne sur un café à 2,50 qui coûte 0,35 ?", "et s'il coûte 0,50", "1,77 €"],
    ["Combien je gagne sur un café à 2,50 qui coûte 0,35 ?", "et s'il me revient à 0,50", "1,77 €"],
    ["Un produit acheté 0,35 revendu 2,50, quelle marge ?", "et si je l'achète 0,50", "1,77 €"],
    // Un vin garde sa TVA à 20 % : 36 € TTC font 30 € HT ; moins 8 €, il reste 22 €.
    ["Un vin acheté 8 euros vendu 32, quelle marge ?", "et à 36 euros", "22,00 €"],
    ["Un vin acheté 8 euros vendu 32 euros HT, quelle marge ?", "et à 36", "28,00 €"],
  ])("%s puis %s", async (q, suite, attendu) => expect(await texte(q, suite)).toContain(`Marge : ${attendu}`));
  it("deux changements à la suite se gardent", async () =>
    expect(
      await texte("Combien je gagne sur un café à 2,50 qui coûte 0,35 ?", "et à 3 euros", "et s'il coûte 0,50"),
    ).toContain("Marge : 2,23 €"));
  it("les portions se refont avec un autre poids", async () => {
    expect(await texte("Combien de portions de 180 g dans cinq kilos ?", "et avec 200 g ?")).toContain("25");
    expect(await texte("Combien de portions de 200 g dans 5 kilos ?", "et dans 8 kilos ?")).toContain("40");
  });
});

describe("la suite d'une réponse sans chiffre (C15-449)", () => {
  it.each([
    [["Le four ne chauffe plus", "Qui j'appelle ?"], "Qui appeler pour une panne"],
    [["J'ai une fuite d'eau dans la cuisine", "Et qui j'appelle ?"], "Qui appeler pour une panne"],
    [["Le frigo est monté à 9 degrés cette nuit", "Je jette quoi ?"], "Un appareil froid en panne"],
    [["Le meilleur vendeur du mois", "Et de desserts ?"], "Ventes par serveur"],
    [["C'est quoi le food cost ?", "Et le mien ?"], "Coût matière"],
    [["Mon chef veut partir", "Je le remplace comment ?"], "Embaucher quelqu'un"],
    [["Qui peut remplacer Léa demain ?", "Et si personne ne peut ?"], "Personne pour remplacer"],
  ])("%j", async (questions, titre) => expect((await dire(...questions)).titre).toBe(titre));
  it.each([
    [["Combien de réservations samedi ?", "Dont combien de plus de 6 ?"], "reservations"],
    [["Combien je dois à Metro ?", "Et à Transgourmet ?"], "a_payer"],
  ])("%j", async (questions, sujet) => expect((await dire(...questions)).sujet).toBe(sujet));
  it("une définition au milieu ne fait pas perdre le chiffre d'avant", async () => {
    const b = await dire("CA de novembre", "C'est quoi un couvert ?", "Et en octobre ?");
    expect(b.sujet).toBe("ca");
    expect(b.portee).toContain("octobre 2026");
  });
});

describe("le bon sujet (C15-450 à C15-453)", () => {
  it.each([
    ["Personne ne peut remplacer Camille samedi, je fais quoi ?", "Personne pour remplacer"],
    ["Qui appeler pour réparer mon four ?", "Qui appeler pour une panne"],
    ["Le temps de cuisson d'un poulet", "Temps de cuisson"],
    ["J'ai le droit de fermer sans prévenir ?", "Prévenir d'une fermeture"],
    ["Le client veut payer en deux fois", "Un client veut payer plus tard ou en plusieurs fois"],
    ["Un livreur a abîmé ma porte", "Un livreur a abîmé vos locaux"],
    ["Mon chef veut partir", "Un salarié veut partir"],
    ["Mes charges sont trop élevées ?", "Charges"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it.each([
    "Combien coûte la viande par semaine ?",
    "La viande me coûte combien par semaine ?",
    "Achats de viande par mois",
  ])("« %s » : les achats de viande, et non les ventes", async (q) => {
    const b = await dire(q);
    expect(b.sujet).toBe("achats");
    expect(b.titre).toContain("viande");
  });
  it("un aliment absent de la réponse est signalé", () => {
    const b: Bloc = {
      sujet: "ca",
      titre: "Ventes par semaine",
      portee: null,
      texte: "51 923 € HT en moyenne.",
      certitude: "sure",
    };
    expect(motsOublies("combien pour le poisson chaque semaine", [b])).toContain("poisson");
  });
  it("« plein vendredi » regarde les tables réservées du vendredi à venir", async () => {
    const b = await dire("Le resto est plein vendredi ?");
    expect(b.sujet).toBe("reservations");
    expect(b.portee).toContain("25 décembre 2026");
  });
  it("« j'ai facturé » parle des ventes, et non des achats", async () => {
    expect((await dire("Combien j'ai facturé de traiteur en novembre ?")).sujet).toBe("ca");
    expect((await dire("Combien j'ai de factures en retard ?")).sujet).toBe("a_payer");
  });
  it("« on fait combien à Halloween » : la date est comprise", async () => {
    const b = await dire("On fait combien à Halloween ?");
    expect(b.portee).toContain("31 octobre 2026");
    expect(b.texte).not.toContain("pas compris");
  });
  it("les heures d'une période, et non leur coût", () => {
    expect(demandeHeures("les heures de la semaine 49")).toBe(true);
    expect(demandeHeures("heures de novembre")).toBe(true);
    expect(demandeHeures("heures d ouverture")).toBe(false);
  });
  it("qui vend le plus d'un produit : ALTAIR ne le sait pas", () => {
    expect(ventesParServeur("qui vend le plus de desserts")).toBe(true);
    expect(ventesParServeur("qui fait le plus d heures")).toBe(false);
  });
});

describe("des signes sur la peau après un aliment (CA15-80)", () => {
  it.each([
    "le client de la 4 a plein de boutons après les crevettes",
    "la cliente est rouge partout depuis les huîtres",
    "un enfant a des plaques en mangeant le dessert",
    "elle se gratte de partout après le poisson",
    "le monsieur a le visage tout rouge depuis qu'il a goûté la sauce aux noix",
    "des plaques sont apparues après les cacahuètes",
    "une dame a de l'urticaire",
    "la table 6 a des démangeaisons après le plat",
    "le petit est devenu rouge après le lait",
    "mon client a des rougeurs sur le cou",
    "un client a des boutons sur les bras",
    "la serveuse a une éruption de boutons depuis le repas",
    "ça me gratte partout depuis que j'ai mangé des fraises",
    "il est rouge comme une tomate après les moules",
    "mon mari a la peau rouge et ça le pique",
    "la cliente a la peau qui gratte après la sauce soja",
    "un convive a des boutons qui sortent après le curry",
  ])("urgence : %s", (question) => {
    expect(urgenceDemandee(normaliser(question))?.titre).toBe("Une réaction allergique");
  });
  it.each([
    "combien de boutons de chemise",
    "il manque des boutons à la chemise du serveur",
    "le bouton rouge du four ne marche plus",
    "le client veut du vin rouge",
    "les plaques à induction sont sales",
    "elle a nettoyé la plaque",
    "mon compte est dans le rouge",
    "il veut sa viande rouge",
    "quel est le bouton pour ajouter un client",
    "où est le bouton",
    "le client veut son steak rouge",
    "un client a demandé un dessert aux fruits rouges",
    "le cuisinier a cassé la plaque",
    "il y a une plaque allumée",
    "les chiffres sont en rouge",
    "le voyant est rouge après la coupure",
    "la plaque chauffe après le service",
    "le bouton ne marche pas",
    "la sauce est trop rouge",
    "le client a gratté la table",
    "le tapis rouge pour les clients",
    "elle porte une robe rouge",
    "la salle est toute rouge",
    "je ne trouve pas le bouton pour qu'il pointe",
    "un client a perdu un bouton",
    "le serveur a posé les plaques",
    "les plaques du cuisinier",
  ])("pas une urgence : %s", (question) => {
    expect(urgenceDemandee(normaliser(question))).toBeNull();
  });
  it("répond par la consigne, jamais par un chiffre", async () => {
    const b = await dire("Le client de la 4 a plein de boutons après les crevettes");
    expect(b.titre).toBe("Une réaction allergique");
    expect(b.texte).toContain("le 15 ou le 112");
  });
});

describe("un contrôle d'hygiène sans prévenir (CA15-81)", () => {
  it.each([
    "L'hygiène peut débarquer sans rendez-vous ?",
    "Un contrôle d'hygiène peut arriver sans avertir ?",
    "L'hygiène peut passer n'importe quand ?",
  ])("%s", async (question) => {
    expect((await dire(question)).titre).toBe("Un contrôle d'hygiène peut arriver sans prévenir");
  });
});
