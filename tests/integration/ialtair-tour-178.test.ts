/** IA.LTAIR : tours 178 et 179, l'équipe, ses heures et les achats. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-178");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  const est = (await createEstablishment(T.ctx, { companyId, name: "Café Rive" })).id;
  const o = T.ctx.organizationId;
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: o,
      establishmentId: est,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "tour178",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-10-01",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: T.ctx.userId,
    })
    .returning();
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2026-10-10", "1000.10"],
        ["2026-11-10", "2000.20"],
        ["2026-12-22", "300.00"],
      ] as const
    ).map(([businessDate, amount]) => ({
      organizationId: o,
      establishmentId: est,
      batchId: lot!.id,
      businessDate,
      ticketRef: `T${businessDate}`,
      formatVersion: 2,
      product: "Plat du jour",
      category: "Cuisine",
      quantity: "10",
      amountHt: amount,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: amount,
      covers: 50,
      rowHash: `abreges-${businessDate}`,
    })),
  );
  const gens: Record<string, string> = {};
  for (const [firstName, team, weeklyHours] of [
    ["Lou", "Salle", "24"],
    ["Yanis", "Cuisine", "39"],
  ] as const)
    gens[firstName] = (
      await createEmployee(T.ctx, {
        establishmentId: est,
        team,
        firstName,
        birthName: "Fictif",
        contract: { kind: "cdi", startDate: "2026-01-05", position: team, weeklyHours, hourlyRateGross: "13" },
      })
    ).id;
  // Yanis : sept jours d'affilée la semaine dernière ; Lou : deux jours, et demain.
  const horaire = (qui: string, date: string) => ({
    organizationId: o,
    establishmentId: est,
    employeeId: gens[qui]!,
    team: qui === "Lou" ? "Salle" : "Cuisine",
    date,
    startTime: "10:00",
    endTime: "16:00",
    createdBy: T.ctx.userId,
  });
  await db
    .insert(schema.shifts)
    .values([
      ...["14", "15", "16", "17", "18", "19", "20"].map((j) => horaire("Yanis", `2026-12-${j}`)),
      ...["14", "15", "25"].map((j) => horaire("Lou", `2026-12-${j}`)),
    ]);
});
afterAll(() => pool.end());

describe("IA.LTAIR, tours 178 et 179", () => {
  it("additionne deux périodes au lieu de les comparer", async () => {
    const [b, ...reste] = await poser("CA de novembre", "et en octobre ?", "et les deux ensemble ?");
    expect(reste).toHaveLength(0);
    expect(plat(b!.texte)).toMatch(/^3 000,30 € HT pour les deux ensemble\. Octobre 2026 : 1 000,10 €\. Novembre 2026/);
    const [c] = await poser("total du CA d'octobre et novembre");
    expect(plat(c!.texte)).toContain("3 000,30 € HT");
  });
  it("n'additionne ni des jours en commun, ni un mois sans vente", async () => {
    const [b] = await poser("CA de cette semaine", "et ce mois-ci ?", "les deux ensemble ?");
    expect([b!.certitude, b!.texte]).toEqual(["absente", expect.stringContaining("jours en commun")]);
    const [c] = await poser("total du CA de juin et novembre");
    expect([c!.certitude, c!.texte]).toEqual(["absente", expect.stringContaining("aucune vente trouvée pour juin")]);
  });
  it("donne les heures par personne, et qui dépasse un nombre d'heures", async () => {
    const [b] = await poser(
      "Combien d'heures l'équipe a faites la semaine dernière ?",
      "ça fait combien par personne ?",
    );
    expect(plat(b!.texte)).toBe("27 h en moyenne par personne. 54 h en tout pour 2 personnes.");
    const [c] = await poser("Qui a dépassé 39 heures la semaine dernière ?");
    expect(plat(c!.texte)).toMatch(/^1 personne avec plus de 39 h : Yanis Fictif/);
  });
  it("contrôle le repos de la semaine, et seulement lui", async () => {
    const [b] = await poser("qui n'a pas assez de repos la semaine dernière");
    expect(b!.titre).toBe("Alertes du planning");
    expect(b!.texte).toContain("repos de la semaine trop court");
    expect(JSON.stringify(b!.tableau)).toContain("Yanis");
    expect(JSON.stringify(b!.tableau)).not.toContain("Lou");
  });
  it.each([
    "j'ai avalé du liquide lave verre",
    "le serveur a bu du liquide lave verres",
    "un client a avalé une pastille lave-vaisselle",
    "la serveuse a goûté du produit lave-verres",
    "on a servi du produit lave-verre à un client",
    "un client a bu un verre avec du produit dedans",
  ])("lit l'urgence : %s", async (q) => {
    expect((await poser(q))[0]!.titre).toBe("Un produit chimique avalé, respiré ou reçu");
  });
  it("donne les deux mois quand la somme n'est pas calculée", async () => {
    const blocs = await poser("combien de couverts en octobre et novembre ensemble");
    expect(blocs.map((b) => b.portee)).toEqual([
      expect.stringContaining("octobre"),
      expect.stringContaining("novembre"),
    ]);
  });
  it("garde le produit quand on demande son ancien prix", async () => {
    const [b] = await poser("Le prix du beurre a bougé ?", "il était à combien avant ?");
    expect(b!.texte).toContain("« beurre »");
  });
  it.each([
    [["Lou est malade demain"], "Remplacer Lou Fictif"],
    [["Est-ce que Lou est malade demain ?"], "Absences : Lou Fictif"],
    [["Combien de personnes à temps partiel ?"], "Effectif"],
    [["Combien de CDI ?", "et de CDD ?"], "Effectif"],
    [["Combien de serveurs j'ai ?", "et de cuisiniers ?"], "Effectif"],
    [["Le planning de la semaine prochaine est prêt ?", "il est publié ?"], "Avancement du planning"],
    [["Qui n'a pas pointé hier ?", "il devait venir à quelle heure ?"], "Qui travaille"],
    [["Combien de jours d'arrêt maladie ce mois-ci ?", "c'est qui ?"], "Absences : maladie"],
    [["l'équipe est en feu, record battu"], "Meilleures journées"],
    [["Combien d'achats par rapport au CA ?"], "Coût matière"],
    [["Quel plat me coûte le plus cher à faire ?", "et le moins cher ?"], "Coût des plats"],
    [["Je peux négocier avec qui ?"], "Achats"],
    [["Quelle est la part des boissons dans mes achats ?"], "Achats « boissons »"],
    [["la part des boissons dans mes achats ?"], "Achats « boissons »"],
    [["quel CA en septembre et octobre ensemble"], "Chiffre d'affaires : deux périodes ensemble"],
    [["combien j'ai fait en octobre et novembre réunis"], "Chiffre d'affaires : deux périodes ensemble"],
    [["le serveur a bu un verre"], "Un salarié ivre ou drogué au travail"],
  ] as [string[], string][])("%j", async (questions, titre) => {
    expect((await poser(...questions))[0]!.titre).toBe(titre);
  });
});
