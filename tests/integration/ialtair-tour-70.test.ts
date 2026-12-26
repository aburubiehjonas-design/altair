/** IA.LTAIR : questions neuves du tour 70 (CA15-119 à 121, C15-666 à 680). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { lirePeriode } from "@/lib/ialtair/periode";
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
      rowHash: `tour70-${nom}-${n}`,
    })),
  );
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour70");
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

describe("le mois écrit n'est pas perdu", () => {
  it.each([
    ["CA le week-end le mois dernier", "novembre 2026"],
    ["Couverts le week-end le mois dernier", "novembre 2026"],
    ["Masse salariale le samedi le mois dernier", "novembre 2026"],
    ["Combien j'ai fait le week-end l'an dernier", "année 2025"],
    ["CA le week-end dernier", "19 au 20 décembre 2026"],
    ["CA du premier samedi du mois dernier", "samedi 7 novembre 2026"],
    ["CA de la semaine en semaine 47", "16 au 22 novembre 2026"],
  ])("%s", async (question, periode) => {
    expect(plat(JSON.stringify(await dire(question)))).toContain(periode);
  });
  it("les week-ends de novembre sont tous comptés", async () => {
    // 4 samedis à 300 € et 5 dimanches à 50 €.
    const texte = plat((await dire("CA le week-end le mois dernier")).texte);
    expect(texte).toContain("sur 9 jours de vente");
    expect(texte).toContain("1 450,00 € HT");
  });
});

describe("« en semaine » : du lundi au vendredi", () => {
  it("les huit dernières semaines, et non les trois jours de cette semaine", async () => {
    const b = await dire("CA en semaine");
    expect(plat(b.texte)).toContain("120,00 € HT en moyenne par jour en semaine");
    expect(lirePeriode("ca en semaine", "2026-12-24")).toBeNull();
    expect(lirePeriode("ca en semaine 47", "2026-12-24")?.period).toEqual({ from: "2026-11-16", to: "2026-11-22" });
  });
});

describe("deux dates ou deux plages comparées", () => {
  it.each([
    ["CA du samedi 5 décembre contre le samedi 12 décembre", "12/12/2026"],
    ["CA du 1er au 15 novembre contre le 16 au 30 novembre", "16 au 30 novembre 2026"],
    ["Compare du 1er au 15 novembre avec du 16 au 30 novembre", "16 au 30 novembre 2026"],
  ])("%s", async (question, attendu) => {
    const b = await dire(question);
    expect(b.sujet).toBe("ca");
    expect(b.certitude).toBe("sure");
    expect(plat(b.texte)).toContain(attendu);
  });
  it.each(["CA par jour de la semaine en octobre", "Ventes de chaque jour de la semaine en octobre"])(
    "%s",
    async (question) => {
      const b = await dire(question);
      expect(b.titre).toBe("Ventes par jour de la semaine");
      expect(plat(JSON.stringify(b))).toContain("octobre 2026");
    },
  );
});

describe("des réponses utiles", () => {
  it.each([
    ["Prime de fin d'année obligatoire ?", "La prime de fin d'année"],
    ["Combien payer un extra pour 6 heures", "Coût d'un extra"],
    ["Un client a laissé une étoile", "Avis clients"],
    ["Le stock de vin suffit pour le réveillon ?", "Stock : vin"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("le pire dimanche, puis le meilleur", async () => {
    expect((await dire("Quel a été mon pire dimanche", "et mon meilleur ?")).titre).toBe("Meilleurs dimanches");
    expect((await dire("Mon meilleur samedi soir de l'année", "et le pire ?")).titre).toContain("soir");
  });
  it("« à la même date le mois dernier » compare la même durée", async () => {
    const texte = plat((await dire("CA depuis le début du mois", "et à la même date le mois dernier ?")).texte);
    expect(texte).toContain("du 1er au 23 novembre 2026");
  });
  it("les jours fériés compris, c'est tout le mois", async () => {
    expect((await dire("CA de novembre jours fériés compris")).titre).toBe("Chiffre d'affaires");
    expect((await dire("Le CA a monté de combien depuis janvier")).titre).toBe("Ventes mois par mois");
  });
  it("les suites gardent le sujet", async () => {
    expect((await dire("Les avis de la semaine", "les mauvais seulement ?")).sujet).toBe("avis");
    expect((await dire("Je peux investir 20 000 euros ?", "et 50 000 ?")).sujet).toBe("tresorerie");
  });
});
