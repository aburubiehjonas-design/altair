/** IA.LTAIR : conversations longues, où la suite dépend du produit, de la personne ou des deux dernières périodes. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { repondre } from "@/lib/services/steering/ialtair";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { addDocument } from "@/lib/services/finance/business-docs";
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
  A = await makeTenant("Suites");
  const companyId = (await createCompany(A.ctx, { legalName: "Suites SAS" })).id;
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
  await addDocument(
    A.ctx,
    { establishmentId: nord, category: "assurance", title: "Assurance fictive", expiresOn: "2027-06-30" },
    null,
  );
  await db.insert(schema.inventories).values({
    organizationId: A.ctx.organizationId,
    establishmentId: nord,
    countDate: "2026-12-08",
    status: "validated",
    createdBy: A.ctx.userId,
    validatedBy: A.ctx.userId,
    validatedAt: NOW,
  });
  // [jour, produit, HT, couverts]
  const ventes = {
    [nord]: [
      ["2025-12-24", "Steak", "500.00", 20],
      ["2026-11-10", "Steak", "400.00", 16],
      ["2026-12-15", "Steak", "300.00", 12],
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
        fileSha256: `suites-${est}`,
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
        rowHash: `suites-${est}-${i}`,
      })),
    );
  }
});
afterAll(async () => {
  await pool.end();
});

describe("les deux dernières périodes", () => {
  it("« lequel est le pire ? » nomme la période la plus basse, même si c'est la première (CA15-11)", async () => {
    const deux = ["CA du 16 décembre", "et hier ?"];
    expect((await suite([...deux, "lequel est le pire ?"])).texte).toMatch(
      /^Le plus bas : le mercredi 16\/12\/2026, 800,00 € HT, contre 2 500,00 € HT pour hier\./,
    );
    expect((await suite([...deux, "lequel est le pire ?", "le meilleur ?"])).texte).toMatch(/^Le plus haut : hier, /);
  });
  it("« la plus mauvaise journée du mois » donne une date, et non un jour de la semaine", async () => {
    for (const q of ["la plus mauvaise journée du mois", "le jour le plus faible de décembre"])
      expect((await suite([q])).texte, q).toBe("Votre journée la plus faible : mardi 15/12/2026, 300,00 € HT.");
  });
  it("« lequel est le meilleur ? » compare les deux jours demandés", async () => {
    const b = await suite(["CA du 23 décembre", "et du 16 décembre", "lequel est le meilleur"]);
    expect(b.texte).toContain("800,00 € HT");
    expect(b.texte).toMatch(/68,0 %/);
  });
  it("« de lundi à mercredi », puis la semaine d'avant : les mêmes jours", async () => {
    expect((await suite(["le CA de lundi à mercredi"])).texte).toContain("2 500,00 € HT");
    const b = await suite(["le CA de lundi à mercredi", "et la semaine d'avant"]);
    expect(b.portee).toContain("du 14 au 16 décembre 2026");
    expect(b.texte).toContain("1 100,00 € HT");
  });
});

describe("la personne et l'équipe", () => {
  it("« ses congés ? » et « son contrat ? » gardent le nom", async () => {
    expect((await suite(["planning de Camille", "ses congés"])).texte).toContain("Camille");
    expect((await suite(["planning de Camille", "son contrat"])).texte).toContain("CDI");
    expect((await suite(["planning de Camille", "son contrat finit quand"])).texte).toContain("Camille");
  });
  it("l'effectif se précise par contrat et par équipe", async () => {
    expect((await suite(["combien de salariés", "en CDI"])).texte).toBe(
      "1 personne en CDI dans votre équipe aujourd'hui.",
    );
    expect((await suite(["combien de salariés", "et en cuisine"])).texte).toBe(
      "Personne n'est noté en cuisine dans votre équipe.",
    );
  });
  it("sans le droit de voir l'équipe, la suite ne donne ni nom ni contrat", async () => {
    const permissions = new Set<Permission>(["dashboard.view", "sales.view"]);
    const b = await suite(["planning de Camille", "son contrat"], { ...A.ctx, role: "staff", permissions });
    expect(JSON.stringify(b)).not.toMatch(/CDI|Serveur|13,00/);
  });
});

describe("un restaurant nommé à moitié", () => {
  it("« et à la … » choisit le restaurant dont un seul nom porte ce mot", async () => {
    const b = await suite(["CA d'hier", "et au sud"]);
    expect(b.portee).toContain("Table Sud");
    expect(b.texte).toContain("1 500,00 € HT");
  });
  it("un mot commun aux deux noms ne choisit rien", async () => {
    expect((await suite(["CA d'hier", "et à la table"])).portee ?? "").not.toMatch(/Table (?:Nord|Sud)/);
  });
});

describe("une suite écrite sans « et » (C15-195, C15-196)", () => {
  it("garde la question d'avant sur un autre restaurant", async () => {
    for (const mot of ["au sud", "sud", "et au sud"]) {
      const b = await suite(["CA d'hier", mot]);
      expect(b.portee, mot).toContain("Table Sud");
      expect(b.texte, mot).toContain("1 500,00 € HT");
    }
  });
  it("garde la question d'avant sur une autre période, sans revenir au chiffre d'affaires", async () => {
    for (const mot of ["le mois dernier", "et en novembre", "en novembre"])
      expect((await suite(["heures sup ce mois-ci", mot])).titre, mot).toBe("Heures supplémentaires");
    expect((await suite(["masse salariale ce mois-ci", "le mois dernier"])).titre).toBe("Masse salariale");
  });
  it("un nom de plat garde le jour, un vrai sujet garde le sien", async () => {
    const b = await suite(["CA d'hier", "la soupe"]);
    expect(b.portee).toContain("23 décembre");
    expect(b.texte).toContain("100,00 € HT");
    expect((await suite(["CA d'hier", "les retards"])).titre).toBe("Retards de l'équipe");
  });
  it("met les deux restaurants côte à côte", async () => {
    for (const q of ["la table nord vend mieux que la table sud", "le nord vend mieux que le sud"]) {
      const b = await suite([`${q} ?`]);
      expect(b.texte, q).toMatch(/Table (?:Nord|Sud) vend le plus/);
    }
  });
});

describe("les contrats de l'équipe", () => {
  it("dit combien de fiches n'ont pas de contrat", async () => {
    const b = await suite(["mes salariés ont tous un contrat ?"]);
    expect(b.titre).toBe("Salariés sans contrat");
    expect(b.texte).toBe("La seule fiche ouverte a un contrat enregistré.");
  });
});

describe("dire plutôt qu'inventer", () => {
  it("compte les jours avec des ventes", async () => {
    expect((await suite(["combien de jours j'ai été ouvert ce mois-ci"])).texte).toBe(
      "3 jours avec des ventes, sur 23 jours.",
    );
  });
  it("ne donne aucune durée de conservation", async () => {
    const b = await suite(["combien de temps je peux garder une sauce ouverte"]);
    expect(b.titre).toBe("Conserver un produit");
    expect(b.texte).not.toMatch(/\d/);
  });
});

describe("questions du quotidien", () => {
  const un = (q: string, ctx?: AccessContext) => suite([q], ctx);
  it("un document nommé donne sa date à lui, même lointaine", async () => {
    expect((await un("mon assurance expire quand")).texte).toBe("Assurance fictive : valable jusqu'au 30/06/2027.");
    const b = await un("quand est la prochaine dératisation");
    expect(b.texte).toContain("« dératisation »");
    expect(b.certitude).toBe("absente");
  });
  it("le dernier inventaire validé, restaurant par restaurant", async () => {
    const b = await un("dernier inventaire quand");
    expect(b.texte).toContain("08/12/2026 (Table Nord)");
    expect(b.tableau?.lignes).toContainEqual(["Table Sud", "Jamais"]);
    const permissions = new Set<Permission>(["dashboard.view", "sales.view"]);
    expect((await un("dernier inventaire quand", { ...A.ctx, role: "staff", permissions })).sujet).toBe("refus");
  });
  it("« cumulé depuis novembre » additionne jusqu'à hier", async () => {
    // 400 en novembre, 1 100 mi-décembre, 2 500 le 23.
    expect((await un("mon CA cumulé depuis novembre")).texte).toContain("4 000,00 € HT");
  });
  it("« mon pire jour ce mois-ci » est une date", async () => {
    const b = await un("quel a été mon pire jour ce mois-ci");
    expect(b.texte).toContain("15/12/2026");
    expect(b.texte).toContain("300,00 € HT");
  });
  it("« par rapport à l'année dernière je suis où » part de cette année", async () => {
    const b = await un("par rapport à l'année dernière je suis où");
    expect(b.portee).toContain("2026");
    expect(b.texte).toContain("4 000,00 € HT");
  });
  it("ne classe pas les personnes par salaire, et dit ce qu'il est", async () => {
    expect((await un("qui coûte le plus cher")).texte).toContain("donnée personnelle");
    expect((await un("t'es une vraie IA ?")).texte).toContain("sans service d'intelligence artificielle");
  });
  it("« qui travaille cette semaine » donne chaque jour, et les jours sans horaire", async () => {
    const b = await un("qui travaille cette semaine");
    expect(b.texte).toBe("1 personne prévue, sur 7 jours. 5 jours sans aucun horaire.");
    expect(b.tableau?.lignes).toHaveLength(7);
    expect(b.tableau?.lignes).toContainEqual(["samedi 26/12/2026", "Camille Fictif"]);
  });
  it("« les mercredis de décembre » : ces jours-là, leur moyenne et leur total", async () => {
    // Mercredi 16 : 800 ; mercredi 23 : 2 500.
    const b = await un("combien j'ai fait les mercredis de décembre");
    expect(b.texte).toContain("1 650,00 € HT en moyenne");
    expect(b.texte).toContain("En tout : 3 300,00 € HT.");
  });
});
