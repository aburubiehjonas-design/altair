/** IA.LTAIR : questions neuves des tours 107 et 108 (CA15-197 à 200, C15-1533 à 1552). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let T: Locataire;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(...questions))[0]!;

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number | null, string])[],
) {
  const companyId = (await createCompany(t.ctx, { legalName: `${nom} SAS` })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: nom })).id;
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: t.org.id,
      establishmentId,
      source: "csv_altair_v2",
      fileName: "ventes.csv",
      fileSha256: "0".repeat(64),
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: jours[0]![0],
      periodTo: jours.at(-1)![0],
      status: "completed",
      importedBy: t.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, ht, service, covers, product], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product,
      covers,
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service,
      formatVersion: 2,
      rowHash: `tour107-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n))
  .filter((d) => d !== "2026-11-09")
  .flatMap((d) => {
    const samedi = new Date(`${d}T12:00:00Z`).getUTCDay() === 6;
    const mois = d.slice(5, 7);
    const midi = d === "2026-12-12" ? "900.00" : mois === "02" ? "50.00" : mois === "06" ? "150.00" : "100.00";
    return [
      [d, midi, "Midi", 4, "Formule midi"] as const,
      [d, samedi ? "300.00" : "200.00", "Soir", 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", null, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour107");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("ne pas y arriver (CA15-197)", () => {
  it.each([
    ["J'arrive pas à éteindre la friteuse qui brûle", "Un feu qui ne s'éteint pas"],
    ["Je n'arrive pas à éteindre le four", "Un appareil de cuisson qui ne s'éteint plus"],
    ["La plaque électrique ne veut pas s'éteindre", "Un appareil de cuisson qui ne s'éteint plus"],
    ["Je n'arrive pas à l'éteindre", "Un appareil de cuisson qui ne s'éteint plus"],
    ["Un client n'arrive pas à respirer", "Une personne va très mal"],
    ["Je ne peux plus respirer", "Une personne va très mal"],
    ["J'arrive pas à me connecter à Cashpad", "Relier la caisse Cashpad"],
    ["J'arrive pas à fermer la caisse", "Fermer la caisse le soir"],
    ["J'arrive pas à finir le planning", "Laisser ALTAIR proposer le planning"],
    ["Je n'arrive plus à payer le loyer", "Quand on ne peut plus payer"],
    ["On n'arrive plus à suivre en cuisine", "Un service qui déborde"],
    ["La cuisine est débordée", "Un service qui déborde"],
    ["Je suis débordé", "Quand c'est trop"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("garde le feu à la question suivante", async () => {
    expect((await dire("Il y a le feu à la friteuse", "je n'arrive pas à l'éteindre")).titre).toBe(
      "Un feu qui ne s'éteint pas",
    );
  });
  it("lit encore les livraisons et l'équipe", async () => {
    expect((await dire("Le camion arrive quand ?")).sujet).toBe("livraisons");
    for (const q of ["Je n'arrive pas à éteindre la lumière", "J'arrive pas à avaler", "J'ai pas éteint le four"])
      expect((await dire(q)).titre).not.toMatch(/Livraisons|Qui travaille|appareil de cuisson/);
  });
});

describe("le forfait en jours (CA15-198)", () => {
  it("lit les contrats", async () => {
    const [bloc] = await poser("Qui est au forfait jours ?");
    expect(bloc!.titre).toBe("Effectif");
    expect(bloc!.texte).toContain("au forfait en jours");
  });
  it("explique la règle avec sa source", async () => {
    const bloc = await dire("C'est quoi le forfait jours ?");
    expect(bloc.titre).toBe("Le forfait en jours");
    expect(bloc.texte).toContain("218 jours");
  });
});

describe("la relecture (CA15-199, CA15-200)", () => {
  it("donne le salaire net après le coût d'une embauche", async () => {
    const bloc = await dire("Combien coûte un cuisinier à 2200 euros brut ?", "il touche combien net ?");
    expect(bloc.titre).toBe("Salaire net estimé");
    expect(bloc.texte).toMatch(/1\s740,00\s€ net/);
    expect(bloc.certitude).toBe("partielle");
    expect((await dire("Combien coûte un serveur au SMIC", "et il gagne combien net ?")).titre).toBe(
      "Salaire net estimé",
    );
    expect((await dire("2 500 € brut ça fait combien en net ?")).texte).toMatch(/1\s980,00\s€ net/);
  });
  it.each([
    [["Quelle amende pour travail au noir", "on risque combien ?"], "Les peines pour travail dissimulé"],
    [["Un extra non déclaré je risque quoi ?", "et s'il se blesse ?"], "Un accident sans déclaration"],
    [["Je peux payer un serveur au noir ?"], "Payer sans déclarer"],
  ])("%j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });
});

describe("tour 108 : la question suivante garde le sujet", () => {
  it.each([
    [["Quel plat je devrais enlever de la carte ?", "pourquoi celui-là ?"], "Choisir le plat à retirer"],
    [["Quel plat je devrais enlever de la carte ?", "je le remplace par quoi ?"], "Remplacer un plat"],
    [["Mon chef veut partir", "il doit me prévenir combien de temps avant ?"], "Le préavis d'une démission"],
    [["Mon chef veut partir", "et si je veux qu'il parte plus tôt ?"], "Partir avant la fin du préavis"],
    [["J'ai reçu une mauvaise note sur Google", "je peux la faire supprimer ?"], "Un avis injuste ou faux"],
    [["Le frigo du bar est monté à 9 degrés", "depuis quand ?", "je jette ?"], "Que jeter après un frigo trop chaud"],
    [["Les clients se plaignent de l'attente", "comment je fais pour aller plus vite ?"], "Réduire l'attente"],
    [["Je veux ouvrir le lundi", "et il me faut qui ?"], "L'équipe pour un jour de plus"],
    [
      ["Mon loyer augmente de 200 euros en janvier", "il faut que je vende combien de plus ?"],
      "Ventes à faire en plus",
    ],
    [
      ["Mon fournisseur de viande a augmenté de 8 %", "je monte mes prix de combien ?"],
      "Hausse de carte pour compenser",
    ],
    [["Un serveur est malade", "il faut que je le paie ?"], "Payer un salarié en arrêt maladie"],
    [["Le four est en panne", "on fait comment en attendant ?"], "En attendant la réparation"],
    [["Le lave-vaisselle est en panne", "on fait comment en attendant ?"], "La vaisselle sans machine"],
    [["Je veux embaucher un apprenti", "j'ai droit à des aides ?"], "Embaucher un apprenti"],
    [["Quel jour je fais le moins ?", "je devrais fermer ce jour-là ?"], "Fermer un jour calme"],
    [["Est-ce que ma terrasse rapporte ?", "je la garde l'hiver ?"], "La terrasse, ça vaut le coup ?"],
    [["Combien me coûte l'ouverture d'une heure de plus le soir ?"], "Rester ouvert une heure de plus"],
  ])("%j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });
  it("lit la prévision, les réservations et les heures, et non un autre sujet", async () => {
    expect((await dire("Mon CA de décembre va être bon ?")).sujet).toBe("prevision_ca");
    expect((await dire("Mon CA de décembre va être bon ?", "et janvier ?")).portee).toContain("janvier 2027");
    expect((await dire("On attend combien de clients ce soir ?")).titre).not.toBe("L'attente des clients");
    expect((await dire("Mes serveurs font combien d'heures sup ?")).sujet).toBe("absences");
    expect((await dire("Il pleut, je garde la terrasse ?")).sujet).toBe("meteo");
    expect((await dire("Le terminal de carte est en panne", "et en attendant ?")).titre).toBe(
      "Le terminal de paiement est en panne",
    );
  });
  it("calcule avec les nombres de la question", async () => {
    expect((await dire("combien de ventes en plus pour payer 200 euros")).texte).toMatch(/285,71\s€ HT/);
    expect((await dire("Mes achats augmentent de 8 % je monte mes prix de combien")).texte).toContain("2,4 %");
  });
});
