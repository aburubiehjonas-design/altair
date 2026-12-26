/** IA.LTAIR : une conversation qui se suit (« pourquoi ? », « c'est trop ? », « dans quel restaurant ? », « et que l'an dernier ? »). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;

const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
/** Pose les questions à la suite et rend la réponse de la dernière. */
const suite = async (questions: string[], ctx: AccessContext = A.ctx): Promise<Bloc> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(ctx, q, vue, r?.contexte ?? null, NOW);
  const b = r!.blocs[0]!;
  return { ...b, texte: plat(b.texte), points: b.points?.map(plat) };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Conversation");
  const companyId = (await createCompany(A.ctx, { legalName: "Conversation SAS" })).id;
  const nord = (await createEstablishment(A.ctx, { companyId, name: "Table Nord" })).id,
    sud = (await createEstablishment(A.ctx, { companyId, name: "Table Sud" })).id;
  const camille = (
    await createEmployee(A.ctx, {
      establishmentId: nord,
      team: "Salle",
      firstName: "Camille",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2025-11-03", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
  for (const date of ["2026-12-23", "2026-12-26"])
    await createShift(A.ctx, {
      establishmentId: nord,
      employeeId: camille,
      date,
      startTime: "10:00",
      endTime: "15:00",
    });
  // [jour, produit, HT, couverts]
  const ventes = {
    [nord]: [
      ["2025-12-24", "Steak", "500.00", 20],
      ["2026-11-10", "Steak", "400.00", 16],
      ["2026-12-16", "Steak", "800.00", 30],
      ["2026-12-23", "Steak", "900.00", 40],
      ["2026-12-23", "Soupe", "100.00", 10],
    ],
    [sud]: [["2026-12-23", "Steak", "1500.00", 25]],
  } satisfies Record<string, [string, string, string, number][]>;
  for (const [est, lignes] of Object.entries(ventes)) {
    const [batch] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: `conversation-${est}`,
        rowCount: lignes.length,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2025-12-23",
        periodTo: "2026-12-23",
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    await db.insert(schema.salesEntries).values(
      lignes.map(([businessDate, product, amountHt, covers], i) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        batchId: batch!.id,
        businessDate: businessDate as string,
        ticketRef: `T${i}`,
        formatVersion: 2,
        product: product as string,
        quantity: "10",
        amountHt: amountHt as string,
        vatRate: "0.1000",
        vatAmount: "0.00",
        amountTtc: amountHt as string,
        covers: covers as number,
        rowHash: `conversation-${est}-${i}`,
      })),
    );
  }
});
afterAll(async () => {
  await pool.end();
});

describe("la relance porte sur la réponse d'avant", () => {
  it("« pourquoi ? » garde le chiffre et le jour, et dit ce qui n'est pas connu", async () => {
    const b = await suite(["combien on a fait hier", "pourquoi"]);
    expect(b.sujet).toBe("ca");
    expect(b.portee).toContain("23 décembre 2026");
    expect(b.texte).toContain("2 500,00 €");
    expect(b.texte).toContain("Je ne vois pas les autres causes");
    expect(b.points![0]).toContain("D'où vient l'écart");
  });
  it("« c'est bien ou pas ? » laisse juger avec des repères, sans avis inventé", async () => {
    const b = await suite(["combien on a fait hier", "c'est bien ou pas ?"]);
    expect(b.texte).toMatch(/^Jugez avec ces repères\. 2 500,00 €/);
  });
  it("« d'où vient ce chiffre ? » donne le calcul et les sources", async () => {
    const b = await suite(["quel est mon ticket moyen hier", "d'où vient ce chiffre ?"]);
    expect(b.titre).toContain("D'où vient ce chiffre");
    expect([b.texte, ...b.points!].join(" ")).toMatch(/CA TTC des tickets avec couverts ÷ couverts/i);
    expect(b.sources!.length).toBeGreaterThan(0);
  });
  it("une seconde relance garde toujours la première question", async () => {
    const b = await suite(["combien on a fait hier", "pourquoi", "tu es sûr ?", "en détail"]);
    expect(b.sujet).toBe("ca");
    expect(b.portee).toContain("23 décembre 2026");
    expect(b.texte).toContain("2 500,00 €");
  });
  it("sans question avant, une relance n'invente pas de sujet", async () => {
    expect((await suite(["d'où vient ce chiffre ?"])).chiffres ?? []).toEqual([]);
  });
});

describe("même jour, même produit, autre restaurant", () => {
  it("« qui travaillait ? » et « quel plat a le mieux marché ? » restent sur le jour d'avant", async () => {
    expect((await suite(["combien on a fait hier", "qui travaillait ?"])).portee).toContain("23 décembre 2026");
    const b = await suite(["combien on a fait hier", "quel plat a le mieux marché ?"]);
    expect(b.portee).toContain("23 décembre 2026");
    expect(b.texte).toContain("Steak");
    expect(
      (await suite(["combien on a fait hier", "quel plat a le mieux marché ?", "et le moins bien ?"])).texte,
    ).toContain("Soupe");
  });
  it("« quel restaurant marche le mieux ? » nomme le premier et l'écart", async () => {
    const b = await suite(["combien on a fait hier", "dans quel restaurant ?"]);
    expect(b.texte).toMatch(
      /^Table Sud vend le plus : 1 500,00 € HT, soit 60 % du total, contre 1 000,00 € HT pour Table Nord/,
    );
    const c = await suite(["combien de couverts hier", "dans quel restaurant ?"]);
    expect(c.texte).toMatch(/^Table Nord reçoit le plus de monde : 50 couverts/);
    expect(c.tableau!.lignes.map((x) => x.slice(0, 2))).toEqual([
      ["Table Nord", "50"],
      ["Table Sud", "25"],
    ]);
  });
  it("« combien ça coûte ? » après un jour à venir reste à venir, et la suite aussi", async () => {
    const samedi = await suite(["qui bosse samedi", "combien ça coûte ?"]);
    expect(samedi.sujet).toBe("personnel");
    expect(samedi.portee).toContain("26 décembre 2026");
    expect((await suite(["qui bosse samedi", "combien ça coûte ?", "et dimanche ?", "c'est trop ?"])).portee).toContain(
      "27 décembre 2026",
    );
  });
});

describe("comparer et corriger", () => {
  it("« et que l'an dernier ? » compare la même période, sans changer de chiffre", async () => {
    const b = await suite(["combien on a fait hier", "et que l'an dernier ?"]);
    expect(b.texte).toContain("2 500,00 €");
    // La comparaison demandée est dans la phrase, et non en dessous.
    expect(b.texte).toContain("un an avant");
  });
  it("« c'est mieux que le mois dernier ? » met la comparaison dans la réponse", async () => {
    const b = await suite(["quel est mon ca ce mois", "c'est mieux que le mois dernier ?"]);
    expect(b.sujet).toBe("ca");
    expect(b.texte).toContain("par rapport au mois dernier");
  });
  it("« non, je voulais dire la semaine dernière » change la période et rien d'autre", async () => {
    const b = await suite(["combien de couverts hier", "non je voulais dire la semaine dernière"]);
    expect(b.sujet).toBe("couverts");
    expect(b.portee).toContain("14 au 20 décembre 2026");
  });
});

describe("suites qui changent de jour ou d'objet", () => {
  it("« et le mercredi d'avant ? » part du jour de la réponse, pas d'aujourd'hui", async () => {
    const b = await suite(["combien on a fait mercredi dernier", "et le mercredi d'avant ?"]);
    expect(b.portee).toContain("16 décembre 2026");
    expect(b.texte).toContain("800,00 €");
  });
  it("« et si je le vends plus cher ? » dit ce qui n'est pas simulé", async () => {
    const b = await suite(["quels plats se vendent le mieux ce mois", "et si je le vends 2€ plus cher"]);
    expect(b.titre).toBe("Simulation sur un seul plat");
    expect(b.chiffres ?? []).toEqual([]);
  });
  it("« combien de personnes dans l'équipe ? » compte l'équipe, et non les clients", async () => {
    const b = await suite(["combien de personnes dans l'équipe"]);
    expect(b.titre).toBe("Effectif");
  });
});

describe("droits", () => {
  const seul = (permissions: Permission[]): AccessContext => ({
    ...A.ctx,
    role: "staff",
    permissions: new Set(permissions),
  });
  it("une relance ne donne pas le coût du personnel à qui ne voit que le planning", async () => {
    const b = await suite(["qui travaille samedi", "combien ça coûte ?"], seul(["team.view"]));
    expect(b.sujet).toBe("refus");
    expect(b.chiffres ?? []).toEqual([]);
  });
  it("une question reprise vérifie de nouveau les droits", async () => {
    const r = await repondre(A.ctx, "combien on a fait hier", vue, null, NOW);
    const b = (await repondre(seul(["team.view"]), "pourquoi", vue, r.contexte, NOW)).blocs[0]!;
    expect(b.sujet).toBe("refus");
    expect(b.texte).not.toContain("€");
  });
});
