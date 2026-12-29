/** IA.LTAIR : tour 186, la période gardée d'une question à l'autre. */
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
  T = await makeTenant("ialtair-186");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  const est = (await createEstablishment(T.ctx, { companyId, name: "Café Rive" })).id;
  const autre = (await createEstablishment(T.ctx, { companyId, name: "Brasserie Quai" })).id;
  for (const firstName of ["Lou", "Camille"])
    await createEmployee(T.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2025-01-06", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    });
  for (const [n, [site, jours]] of (
    [
      [est, { "2026-12-23": "200.00", "2025-12-31": "640.00" }],
      [autre, { "2026-12-20": "900.00", "2026-12-23": "700.00", "2026-11-20": "1500.00" }],
    ] as [string, Record<string, string>][]
  ).entries()) {
    const [lot] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: T.ctx.organizationId,
        establishmentId: site,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: `tour186-${n}`,
        rowCount: 1,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-11-01",
        periodTo: "2026-12-23",
        status: "completed",
        importedBy: T.ctx.userId,
      })
      .returning();
    await db.insert(schema.salesEntries).values(
      Object.entries(jours).map(([businessDate, amount]) => ({
        organizationId: T.ctx.organizationId,
        establishmentId: site,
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
        rowHash: `t186-${businessDate}`,
      })),
    );
  }
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 186", () => {
  it.each([
    ["Combien on a fait hier ?", "on a eu combien de clients ?", "couverts"],
    ["Combien on a fait hier ?", "combien de couverts ?", "couverts"],
    ["Combien on a fait hier ?", "le ticket moyen du coup ?", "couverts"],
    ["Combien de couverts hier ?", "on a fait combien d'argent ?", "ca"],
    ["Combien on a fait hier ?", "les salaires ?", "personnel"],
    ["Combien on a fait hier ?", "on a gagné combien ?", "resultat"],
    ["Combien on a fait hier ?", "il est resté combien ?", "resultat"],
    ["Combien on a fait hier ?", "qui a travaillé ?", "equipe_jour"],
  ])("garde hier : %s puis %s", async (avant, suite, sujet) => {
    const [b] = await poser(avant, suite);
    expect([b!.sujet, b!.portee?.startsWith("mercredi 23 décembre 2026")]).toEqual([sujet, true]);
  });
  it("écrit que la période d'avant est gardée, et donne ses couverts", async () => {
    const [b] = await poser("Combien on a fait hier ?", "on a eu combien de clients ?");
    expect(b!.texte).toMatch(/^100 couverts/);
    expect(b!.aSavoir?.join(" ")).toContain("J'ai gardé la période de votre question d'avant");
  });
  it.each([
    ["Combien on a fait hier ?", "quel est mon chiffre d'affaires ?"],
    ["Combien on a fait hier ?", "combien de clients par jour ?"],
    ["Combien on a fait hier ?", "on a eu combien de clients ce mois-ci ?"],
  ])("ne garde pas hier : %s puis %s", async (avant, suite) => {
    const [b] = await poser(avant, suite);
    expect(b!.portee).toContain("du 1er au 23 décembre 2026");
    expect(b!.aSavoir?.join(" ") ?? "").not.toContain("gardé la période");
  });
  it("ne garde pas une période à venir pour des chiffres passés", async () => {
    const r = await poser("Combien on fera samedi ?", "on a eu combien de clients ?");
    expect(r[0]!.portee).not.toContain("samedi 26 décembre 2026");
  });
  it("garde le soir demandé, et non la journée entière", async () => {
    const [b] = await poser("CA hier soir", "le ticket moyen ?");
    expect(b!.titre).toContain("soir");
  });
  it("dit que le planning n'est pas fait, et non qu'il n'y a rien à remplacer", async () => {
    const [b] = await poser("Qui peut remplacer Lou en février ?");
    expect([b!.certitude, b!.texte.includes("Aucun horaire n'est encore posé")]).toEqual(["absente", true]);
  });
  it("cherche le remplaçant de la personne dont on parle", async () => {
    const [b] = await poser("Lou travaille quand cette semaine ?", "qui peut la remplacer ?");
    expect(b!.texte).toContain("Lou Fictif");
  });
  it.each([
    ["Lou a pris combien de congés ?", "il lui en reste ?", "Congés payés restants"],
    ["Lou a pris combien de congés ?", "elle peut partir une semaine en février ?", "Une demande de congé"],
    ["On est en retard sur l'objectif ?", "on fait comment ?", "Vendre plus"],
    ["Combien j'ai perdu en gaspillage ce mois-ci ?", "comment on réduit ?", "Réduire le gaspillage"],
    ["Combien j'ai perdu en gaspillage ce mois-ci ?", "ça fait combien par an ?", "Pertes et gaspillage"],
    ["Je réponds quoi à un mauvais avis ?", "ça a monté depuis l'an dernier ?", "Avis clients"],
    ["Je peux lui retirer du salaire ?", "je fais comment pour l'avertir ?", "Donner un avertissement"],
    ["Combien de réservations ce soir ?", "il y a des allergies ?", "Les allergies des tables réservées"],
    ["Quels plats se vendent le moins ?", "et si je le passe à 19 € ?", "Changer le prix d'un plat"],
    ["Quel est mon meilleur jour ?", "je ferme ?", "Fermer un jour calme"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await poser(avant, suite)).map((b) => b.titre)).toEqual([titre]);
  });
  it("dit qu'une personne est introuvable au lieu de compter les absents", async () => {
    expect((await poser("Sophie a pris combien de congés ?"))[0]!.titre).toBe("Personne introuvable");
  });
  it("garde la semaine demandée pour des achats", async () => {
    expect((await poser("On a acheté pour combien la semaine dernière ?"))[0]!.portee).toContain("du 14 au 20");
  });
  it("change d'équipe sans perdre le soir", async () => {
    const debut = ["Combien de réservations ce soir ?", "on est assez en salle ?"];
    const [b] = await poser(...debut, "et en cuisine ?");
    expect(b!.portee).toContain("jeudi 24 décembre 2026");
    expect(b!.texte).not.toContain("salle");
  });
});
