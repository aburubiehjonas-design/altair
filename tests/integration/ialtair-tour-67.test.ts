/** IA.LTAIR : questions neuves du tour 67 (CA15-111, CA15-112, C15-629 à 642). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { lirePeriode } from "@/lib/ialtair/periode";
import { joursHabituels } from "@/lib/ialtair/precision";
import { relireSuite } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(A.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(...questions))[0]!;
const plat = (x: string) => x.replace(/[\u00a0\u202f]/g, " ");

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string?])[],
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
    jours.map(([businessDate, ht, service], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product: "Formule",
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service: service ?? null,
      formatVersion: 2,
      rowHash: `tour67-${nom}-${n}`,
    })),
  );
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour67");
  // Du 1er juin 2025 au 23 décembre 2026 : cent euros par jour, plus un euro par numéro de mois.
  const jours = Array.from({ length: 571 }, (_, n) => addDaysIso("2025-06-01", n));
  await adresse(
    A,
    "Brasserie Essai",
    jours.map((d) => [d, `${100 + Number(d.slice(5, 7))}.00`] as const),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("saisons, quinzaines et semestres comparés", () => {
  it.each([
    ["Été 2026 contre été 2025", "21 juin au 21 septembre 2026", "21 juin au 21 septembre 2025"],
    ["Le printemps contre l'hiver", "20 mars au 20 juin 2026", "21 décembre 2025 au 19 mars 2026"],
    ["La première quinzaine de novembre contre la deuxième", "1er au 15 novembre 2026", "16 au 30 novembre 2026"],
    ["CA du printemps par rapport au printemps dernier", "20 mars au 20 juin 2026", ""],
    // Le second n'est pas fini : il se compare à la même durée du premier, comme deux mois (C19-425).
    ["Le premier semestre contre le second", "1er juillet au 23 décembre 2026", "1er janvier au 25 juin 2026"],
    ["Le premier trimestre 2026 contre le premier trimestre 2025", "1er janvier au 31 mars 2026", ""],
    ["La première semaine de décembre contre la deuxième", "1er au 7 décembre 2026", "8 au 14 décembre 2026"],
  ])("%s", async (question, dite, face) => {
    const b = await dire(question);
    expect(b.sujet).toBe("ca");
    const texte = plat(b.texte);
    expect(texte).toContain(dite);
    expect(texte).toContain(face);
  });
  it.each([
    ["ca de la semaine d avant celle du 7 decembre", "2026-11-30", "2026-12-06"],
    ["ca de la semaine d apres celle du 30 novembre", "2026-12-07", "2026-12-13"],
    ["le ca du mois avant octobre", "2026-09-01", "2026-09-30"],
  ])("%s", (question, from, to) => {
    expect(lirePeriode(question, "2026-12-24")?.period).toEqual({ from, to });
  });
});

describe("la question entière compte", () => {
  it("« en semaine » suivi d'un mois : du lundi au vendredi", () => {
    expect(joursHabituels("ca en semaine en novembre")?.rangs).toEqual([0, 1, 2, 3, 4]);
    expect(joursHabituels("ca de la semaine")).toBeNull();
  });
  it.each([
    ["Quel est le jour où on a le plus vendu en novembre ?", "Meilleures journées"],
    ["Meilleur jour d'octobre", "Meilleures journées"],
    ["Mon pire jour de décembre", "Journées les plus faibles"],
    ["Meilleur jour de la semaine en octobre", "Ventes par jour de la semaine"],
    ["Combien me coûte une heure de fermeture ?", "Coût d'une heure d'ouverture"],
    ["Une heure d'ouverture en plus me coûte combien ?", "Coût d'une heure d'ouverture"],
    ["Mon fournisseur de légumes a livré en retard deux fois", "Un fournisseur souvent en retard"],
    ["La salle est froide, les clients se plaignent", "Pas de chauffage"],
    ["Comment réduire la masse salariale sans licencier ?", "Baisser la masse salariale sans licencier"],
    ["Un extra ce soir, il me faut quoi comme papiers ?", "Les papiers d'un extra"],
    ["Un ami vient aider ce soir", "Un proche qui vient aider au restaurant"],
    ["Le tireur de bière mousse trop", "La bière à la pression se tire mal"],
    ["Le prix du saumon a explosé, je fais quoi ?", "Un produit devient trop cher"],
    ["Il est 19h et j'ai zéro réservation, je fais quoi ?", "Un service qui s'annonce vide"],
    ["Demander un acompte à un groupe", "Demander un acompte à un groupe"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("les jours à perte ne sont pas « Mon planning »", async () => {
    expect((await dire("Combien de jours j'ai travaillé à perte en novembre ?")).sujet).toBe("resultat");
  });
});

describe("la conversation garde son sujet", () => {
  it.each([
    [
      ["Un extra ce soir, il me faut quoi comme papiers ?", "Et si c'est un ami qui aide ?"],
      "Un proche qui vient aider au restaurant",
    ],
    [["Un client veut réserver pour 40 personnes", "Je lui demande un acompte ?"], "Demander un acompte à un groupe"],
    [["Qui n'a pas encore signé son contrat ?", "Je risque quoi ?"], "Un salarié sans contrat ou non déclaré"],
    [["Comment réduire ma masse salariale ?", "Et sans virer personne ?"], "Baisser la masse salariale sans licencier"],
  ])("%s", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });
  it("la moyenne par jour reste une moyenne", async () => {
    expect(plat((await dire("Mon CA moyen par jour ce mois-ci", "Et le mois dernier ?")).texte)).toContain(
      "111,00 € HT en moyenne par jour",
    );
  });
  const lue = (
    texte: string,
    question: string,
    sujet: "personnel" | "ventes_detail" | "planning_propose",
    quand = "",
  ) =>
    relireSuite(texte, {
      sujets: [sujet],
      quand,
      unAnAvant: null,
      contre: null,
      derniere: question,
      question: "",
      produit: null,
      nommeUnJour: false,
    });
  it("les heures, le jour à fermer et l'effectif se comprennent avec la question d'avant", () => {
    expect(
      lue(
        "c est plus que la semaine d avant",
        "combien d heures en tout la semaine derniere",
        "personnel",
        "la semaine derniere",
      ),
    ).toBe("combien d heures en tout la semaine derniere par rapport a la semaine d avant");
    expect(lue("je devrais fermer ce jour la", "est ce que je gagne de l argent le lundi", "ventes_detail")).toBe(
      "est ce que je dois fermer le lundi",
    );
    expect(lue("et dimanche", "est ce que j ai assez de monde pour samedi", "planning_propose")).toBe(
      "est ce que j ai assez de monde pour dimanche",
    );
  });
});
