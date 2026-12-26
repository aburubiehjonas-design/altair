/** IA.LTAIR : questions neuves du tour 69 (CA15-114, CA15-116 à 118, C15-653 à 665). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { lirePeriode } from "@/lib/ialtair/periode";
import { deuxSortesDeJours } from "@/lib/ialtair/sortes-de-jours";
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
      rowHash: `tour69-${nom}-${n}`,
    })),
  );
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour69");
  // Du 1er janvier 2025 au 23 décembre 2026 : 100 € par jour, 200 € le vendredi, 300 € le samedi, 50 € le dimanche.
  const ht = ["50.00", "100.00", "100.00", "100.00", "100.00", "200.00", "300.00"];
  const jours = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n));
  await adresse(
    A,
    "Brasserie Essai",
    jours.map((d) => [d, ht[new Date(`${d}T12:00:00Z`).getUTCDay()]!] as const),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("des jours de la semaine comparés sur une même période", () => {
  it.each([
    [
      "CA samedi contre dimanche en novembre",
      "Le samedi et le dimanche",
      "300,00 € HT par jour en moyenne, contre 50,00 € HT",
    ],
    [
      "Ventes du vendredi contre le jeudi en octobre",
      "Le vendredi et le jeudi",
      "200,00 € HT par jour en moyenne, contre 100,00 € HT",
    ],
    [
      "CA du lundi, du mardi et du samedi en novembre",
      "Le lundi, le mardi et le samedi",
      "Le samedi fait le plus : 300,00 € HT",
    ],
    ["CA le samedi contre le dimanche", "Le samedi et le dimanche", "300,00 € HT"],
  ])("%s", async (question, titre, attendu) => {
    const b = await dire(question);
    expect(b.titre).toBe(titre);
    expect(plat(b.texte)).toContain(attendu);
  });
  it("la période est celle qui est écrite", async () => {
    expect(plat(JSON.stringify(await dire("CA samedi contre dimanche en novembre")))).toContain("novembre 2026");
    expect(plat(JSON.stringify(await dire("CA samedi contre dimanche")))).toContain("19 décembre 2026");
  });
  it("la part de ces jours, et non lequel des deux gagne", async () => {
    // Novembre 2026 : 4 vendredis et 4 samedis, soit 2 000 € ; 17 autres jours à 100 € et 5 dimanches à 50 €.
    const texte = plat((await dire("Le vendredi et le samedi représentent quelle part du CA en novembre")).texte);
    expect(texte).toContain("Le vendredi et le samedi : 2 000,00 € HT");
    expect(texte).toContain("du total (3 950,00 € HT)");
  });
  it("un service qui n'est pas séparé est signalé", async () => {
    const b = await dire("CA du midi le samedi contre le dimanche en novembre");
    // Ces ventes n'ont ni service ni heure : pas de chiffre du midi, et surtout pas celui de la journée à la place (tour 71).
    expect(b.certitude).toBe("absente");
    expect(b.texte).toContain("le samedi midi ni le dimanche midi");
  });
  it("un jour précis, une plage ou un départ n'en sont pas", () => {
    for (const q of [
      "ca samedi dernier contre dimanche dernier en novembre",
      "ca du lundi au mercredi en novembre",
      "ca samedi 14 et dimanche 15 novembre",
      "ca depuis lundi et mardi en novembre",
      "ca de vendredi et de samedi",
    ])
      expect(deuxSortesDeJours(q)).toBeNull();
    expect(deuxSortesDeJours("week end ou semaine quand je vends le plus")?.sortes).toHaveLength(2);
  });
});

describe("un jour comme les autres, et la suite de la conversation", () => {
  it("« combien rapporte un samedi », puis « et un mardi »", async () => {
    expect(plat((await dire("Combien rapporte un samedi ?")).texte)).toContain("300,00 € HT en moyenne le samedi");
    expect(plat((await dire("Combien rapporte un samedi ?", "et un mardi ?")).texte)).toContain("100,00 € HT");
  });
  it("le mois reste le même", async () => {
    const b = await dire("CA de novembre", "et les samedis ?", "et le week-end ?");
    expect(plat(JSON.stringify(b))).toContain("novembre 2026");
    expect(plat(b.texte)).toContain("sur 9 jours de vente");
  });
  it("« contre le dimanche ? » compare les deux jours", async () => {
    const b = await dire("CA de novembre", "et les samedis ?", "contre le dimanche ?");
    expect(b.titre).toBe("Le samedi et le dimanche");
  });
  it("un calcul en cours n'est pas remplacé par une moyenne", async () => {
    const b = await dire("Combien de jours à plus de 150 euros en novembre", "et les samedis ?");
    expect(b.titre).toContain("Samedis au-dessus");
  });
  it("une fermeture à venir dit quelles ventes servent de repère", async () => {
    expect(plat((await dire("Si je ferme demain je perds combien")).texte)).toContain(
      "D'après les ventes du 25/12/2025",
    );
  });
});

describe("la période écrite est la bonne", () => {
  it.each([
    ["ca du deuxieme au troisieme trimestre", "2026-04-01", "2026-09-30"],
    ["ca du premier au troisieme trimestre", "2026-01-01", "2026-09-30"],
    ["ca du premier au quinze novembre", "2026-11-01", "2026-11-15"],
    ["ca du quinze novembre", "2026-11-15", "2026-11-15"],
    ["ca entre le cinq et le dix decembre", "2026-12-05", "2026-12-10"],
    ["ca du vingt et un novembre", "2026-11-21", "2026-11-21"],
  ])("%s", (question, from, to) => {
    expect(lirePeriode(question, "2026-12-24")?.period).toEqual({ from, to });
  });
  it("les jours de semaine d'une semaine passée", async () => {
    expect(plat((await dire("CA en semaine il y a deux semaines")).texte)).toContain("sur 5 jours de vente");
  });
  it("« quel jour de semaine » ne se lit pas sur la semaine en cours", async () => {
    expect(plat(JSON.stringify(await dire("Quel jour de semaine marche le mieux ?")))).toContain("26 octobre");
  });
});

describe("des réponses utiles", () => {
  it.each([
    ["Un client trouve que c'est trop cher", "Un client trouve que c'est cher"],
    ["Le stagiaire a droit à un repas ?", "Le repas d'un stagiaire"],
    ["La hotte fait du bruit", "La hotte fait du bruit ou aspire mal"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("« qui travaille ce mois-ci » dit qu'un seul jour est montré", async () => {
    const b = await dire("Qui travaille ce mois-ci ?");
    expect(b.certitude).toBe("partielle");
    expect(b.texte).toContain("un seul jour à la fois");
  });
});
