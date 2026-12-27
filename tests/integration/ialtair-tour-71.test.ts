/** IA.LTAIR : questions neuves du tour 71 (CA15-123, C15-681 à 692). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { simulationDemandee } from "@/lib/ialtair/precision";
import { servicesDesJours } from "@/lib/ialtair/services-des-jours";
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
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let A: Locataire, B: Locataire;
const poserA = async (t: Locataire, ...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(t.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poserA(A, ...questions))[0]!;
const plat = (x: string) => x.replace(/[\u00a0\u202f]/g, " ");

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number, string])[],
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
      rowHash: `tour71-${nom}-${n}`,
    })),
  );
}

/** Du lundi au samedi : 100 € et 4 couverts le midi, 200 € et 5 couverts le soir. Le dimanche, le midi seul. */
function ventes(sansService: boolean) {
  return Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n)).flatMap((d) => {
    const j = new Date(`${d}T12:00:00Z`).getUTCDay();
    // Le samedi soir est passé de 600 € en octobre à 450 € en novembre.
    const soir = j === 5 ? "400.00" : j === 6 ? (d < "2026-11-01" ? "600.00" : "450.00") : "200.00";
    return [
      [d, "100.00", "Midi", 4, "Formule midi"] as const,
      ...(j ? [[d, soir, "Soir", 5, "Plat du soir"] as const] : []),
      ...(sansService ? [[d, "50.00", null, 2, "Café"] as const] : []),
    ];
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour71");
  B = await makeTenant("Tour71b");
  await adresse(A, "Brasserie Essai", ventes(false));
  await adresse(B, "Bistrot Essai", ventes(true));
});
afterAll(async () => {
  await pool.end();
});

describe("un service, certains jours seulement", () => {
  it.each([
    ["CA du vendredi soir en novembre", "400,00 € HT en moyenne le vendredi soir, sur 4 jours de vente"],
    ["Les vendredis soir de novembre", "400,00 € HT en moyenne le vendredi soir, sur 4 jours de vente"],
    ["CA du midi en semaine en novembre", "100,00 € HT en moyenne le midi du lundi au vendredi, sur 21 jours"],
    ["Combien de couverts le soir en semaine ?", "5 couverts en moyenne le soir du lundi au vendredi, sur 40 jours"],
    ["Mon ticket moyen le vendredi soir", "80,00 € TTC par couvert en moyenne le vendredi soir"],
    ["Je fais combien le midi du lundi au vendredi ?", "100,00 € HT en moyenne le midi du lundi au vendredi"],
  ])("%s", async (question, attendu) => {
    const b = await dire(question);
    expect(plat(b.texte)).toContain(attendu);
    expect(b.certitude).toBe("sure");
  });
  it("deux jours ou deux services : le plus fort, et l'écart", async () => {
    expect(plat((await dire("Le jeudi soir est-il meilleur que le vendredi soir ?")).texte)).toContain(
      "Le vendredi soir fait plus : 400,00 € HT en moyenne, contre 200,00 € HT le jeudi soir, soit +100 %",
    );
    expect(
      plat((await dire("Est-ce que je fais plus de monde le vendredi midi ou le vendredi soir ?")).texte),
    ).toContain("Le vendredi soir fait plus : 5 couverts en moyenne, contre 4 couverts le vendredi midi");
  });
  it("un des deux n'a pas vendu : le chiffre connu est donné, sans comparaison", async () => {
    const b = await dire("CA du soir le samedi contre le dimanche en novembre");
    expect(plat(b.texte)).toContain(
      "Le samedi soir : 450,00 € HT en moyenne. Je n'ai pas de chiffre pour le dimanche soir",
    );
    expect(b.certitude).toBe("partielle");
  });
  it("« a baissé ? » : par rapport à la période d'avant", async () => {
    expect(plat((await dire("Le samedi soir a baissé en novembre ?")).texte)).toContain("25 % de moins qu'avant");
  });
  it("les ventes sans service ni heure sont dites, et la réponse n'est plus sûre", async () => {
    const b = (await poserA(B, "CA du vendredi soir en novembre"))[0]!;
    expect(plat(b.texte)).toContain("Au moins 400,00 € HT");
    expect(plat(JSON.stringify(b.points))).toContain("50,00 € HT par jour en plus, sans service ni heure");
    expect(b.certitude).toBe("partielle");
    expect(plat((await poserA(B, "Le vendredi soir contre le samedi soir en novembre"))[0]!.texte)).toContain(
      "Sur les seules ventes rangées par service",
    );
  });
  it("un endroit demandé en plus est signalé", async () => {
    const b = await dire("Terrasse le samedi soir en novembre");
    expect(b.texte).toContain("terrasse");
    expect(b.certitude).toBe("partielle");
  });
  it("samedi soir dernier reste un seul soir", async () => {
    expect(plat((await dire("Combien j'ai fait samedi soir ?")).texte)).toContain("450,00 € HT le soir");
    expect(servicesDesJours("combien j ai fait samedi soir", false)).toBeNull();
    expect(servicesDesJours("couverts prevus le samedi soir", false)).toBeNull();
    expect(servicesDesJours("ca du samedi 12 decembre au soir", false)).toBeNull();
  });
});

describe("la question suivante garde les jours, le service et la période", () => {
  it.each([
    [["Combien de clients les samedis soir le mois dernier ?", "et le midi ?"], "Le samedi midi"],
    [["CA du midi en semaine en novembre", "et le soir ?"], "Le soir du lundi au vendredi"],
    [["CA du midi en semaine en novembre", "et le vendredi ?"], "Le vendredi midi"],
    [["CA du vendredi soir en novembre", "et combien de couverts ?"], "Le vendredi soir"],
    [["CA du midi en semaine en novembre", "et le ticket moyen ?"], "Le midi du lundi au vendredi"],
  ])("%j", async (questions, titre) => {
    const b = await dire(...questions);
    expect(b.titre).toBe(titre);
    expect(JSON.stringify(b)).toContain("novembre 2026");
  });
});

describe("les mêmes jours de deux périodes (CA15-123)", () => {
  it("les samedis de novembre contre ceux d'octobre : l'écart est dit, sans mot incompris", async () => {
    const b = await dire("CA des samedis de novembre contre ceux d'octobre");
    expect(plat(b.texte)).toContain("Contre 700,00 € HT (octobre 2026, 5 jours de vente), soit −21,4 %");
    expect(b.certitude).toBe("sure");
    expect(plat((await dire("Couverts des samedis de novembre contre ceux d'octobre")).texte)).toContain(
      "Contre 9 (octobre 2026, 5 jours de vente)",
    );
  });
});

describe("changer le prix d'un seul produit", () => {
  it("l'effet sur les quatre dernières semaines, à ventes égales", async () => {
    const b = await dire("Si je monte la formule midi de 25 euros ?");
    // 28 formules à 100 € : 25 € de plus font 700 €, et 20 % de ventes en moins l'annulent.
    expect(plat(b.texte)).toContain("(de 100,00 € à 125,00 € TTC), vous auriez fait 700,00 € HT de plus");
    expect(plat(b.points!.join(" "))).toContain("pas 20,0 % de moins");
    expect(b.certitude).toBe("partielle");
  });
  it.each([
    ["Si je baisse la formule midi de 50 centimes ?", "0,50 € de moins"],
    ["Si je baisse la formule midi de 120 euros ?", "je ne peux pas le baisser de 120,00 €"],
    ["Si je monte le prix de l'entrecôte de 2 euros ?", "Je ne trouve pas « entrecôte »"],
  ])("%s", async (question, attendu) => {
    expect(plat((await dire(question)).texte)).toContain(attendu);
  });
  it("un salaire, une charge ou toute la carte n'est pas un produit", () => {
    for (const q of [
      "si j augmente mes prix de 2 euros",
      "si je baisse mes achats de 500 euros",
      "si j augmente mon cuisinier de 200 euros",
      "si je monte le ticket moyen de 2 euros",
    ])
      expect(simulationDemandee(q)?.genre).not.toBe("prix_plat");
  });
});

describe("autres tournures", () => {
  it.each([
    ["Quels produits arrivent à péremption ?", "Dates limites"],
    ["Si j'augmente mes prix de 2 euros ?", "Changer un prix"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("mon loyer passe à 6 000 euros : le loyer, et non le CA", async () => {
    expect((await dire("Mon loyer passe à 6000 euros, ça change quoi ?")).sujet).not.toBe("ca");
  });
});
