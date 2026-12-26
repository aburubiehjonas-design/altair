/** IA.LTAIR : questions neuves du tour 68 (CA15-113 à 115, C15-643 à 652). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { lirePeriode } from "@/lib/ialtair/periode";
import { deuxSortesDeJours } from "@/lib/ialtair/sortes-de-jours";
import { relireApresUneRegle, relireSuite } from "@/lib/ialtair/suites";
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
      rowHash: `tour68-${nom}-${n}`,
    })),
  );
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour68");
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

describe("la semaine face au week-end", () => {
  it.each([
    ["CA le week-end contre la semaine en novembre", "ca", "novembre 2026"],
    ["Couverts en semaine contre le week-end en novembre", "couverts", "novembre 2026"],
    ["On fait plus en semaine ou le week-end ?", "ca", "26 octobre au 20 décembre 2026"],
  ])("%s", async (question, sujet, periode) => {
    const b = await dire(question);
    expect(b.sujet).toBe(sujet);
    expect(b.titre).toBe("La semaine et le week-end");
    expect(plat(JSON.stringify(b))).toContain(periode);
  });
  it("les moyennes par jour sont celles de ces jours-là", async () => {
    // Novembre 2026 : 111 € par jour, tous les jours.
    const texte = plat((await dire("CA le week-end contre la semaine en novembre")).texte);
    expect(texte.match(/111,00 € HT/g)).toHaveLength(2);
  });
  it("une semaine ou un week-end précis reste une période", () => {
    expect(deuxSortesDeJours("ca cette semaine contre le week end dernier")).toBeNull();
    expect(deuxSortesDeJours("ca de la semaine derniere et du week end")).toBeNull();
    expect(deuxSortesDeJours("couverts en semaine contre le week end en novembre")?.reste).toContain("en novembre");
  });
});

describe("la période écrite est la bonne", () => {
  it.each([
    ["ca de la semaine avant le 7 decembre", "2026-11-30", "2026-12-06"],
    ["ca de la semaine apres le 7 decembre", "2026-12-08", "2026-12-14"],
    ["ca du mois avant le 15 octobre", "2026-09-15", "2026-10-14"],
    ["ca du premier trimestre au deuxieme trimestre", "2026-01-01", "2026-06-30"],
    ["ca debut de l ete", "2026-06-21", "2026-07-20"],
    ["ca fin de l ete", "2026-08-23", "2026-09-21"],
    ["ticket moyen ete", "2026-06-21", "2026-09-21"],
  ])("%s", (question, from, to) => {
    expect(lirePeriode(question, "2026-12-24")?.period).toEqual({ from, to });
  });
  it.each([
    ["CA les jours de semaine de novembre", "sur 21 jours de vente"],
    ["CA en semaine la semaine dernière", "sur 5 jours de vente"],
    ["Compare la première quinzaine de décembre à la deuxième quinzaine de novembre", "16 au 30 novembre 2026"],
  ])("%s", async (question, attendu) => {
    expect(plat((await dire(question)).texte)).toContain(attendu);
  });
});

describe("des réponses utiles", () => {
  it.each([
    ["Le client dit que sa carte a été débitée deux fois", "Un client débité deux fois"],
    ["Je peux offrir le café à un client régulier ?", "Offrir un café à un client"],
    ["Le lave-verres laisse des traces", "Des verres ou de la vaisselle avec des traces"],
    ["Mon chef veut une augmentation de 200 euros net", "Un salarié demande une augmentation"],
    ["Le dimanche est payé double ?", "Travail le dimanche"],
    ["Quelles réservations sont de plus de 8 personnes cette semaine ?", "Tables de 9 couverts et plus"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("la question suivante garde le sujet", async () => {
    expect((await dire("Combien de temps garder les tickets de caisse ?", "Et les fiches de paie ?")).titre).toBe(
      "Garder les papiers de l'équipe",
    );
    expect(relireApresUneRegle("et combien de personnes", "combien de tables j ai ce soir")).toBe(
      "combien de personnes ont reserve ce soir",
    );
    expect(relireApresUneRegle("je le paie combien", "un salarie veut travailler le dimanche en plus")).toBe(
      "le dimanche est paye double",
    );
    expect(
      relireSuite("pourquoi ca a augmente", {
        sujets: ["charges"],
        quand: "novembre 2026",
        unAnAvant: null,
        contre: null,
        derniere: "",
        question: "charges",
        produit: null,
        nommeUnJour: false,
      }),
    ).toBe("quelles charges ont augmente novembre 2026");
  });
});
