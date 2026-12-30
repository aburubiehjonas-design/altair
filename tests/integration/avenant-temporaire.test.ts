/** Avenant temporaire avec retour automatique (tour 167) et départ gardé par un avenant (C02-336). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addContract, deleteContract, endContract } from "@/lib/services/team/team-contrats";
import { contractDocument } from "@/lib/services/team/hr-documents-contrats";
import { availableDocuments } from "@/lib/services/team/hr-documents-disponibles";
import { load } from "@/lib/services/team/hr-documents-commun";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const C = schema.employeeContracts;
const versions = (id: string) => db.select().from(C).where(eq(C.employeeId, id)).orderBy(asc(C.startDate));
const terms = { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" } as const;
const up = { ...terms, weeklyHours: "39", startDate: "2027-02-01" };
const hire = async (firstName: string, contract: object = {}) =>
  (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: { ...terms, startDate: "2026-01-05", ...contract },
    } as never)
  ).id;
const first = async (id: string) => (await versions(id))[0]!.id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("AvenantTemporaire");
  const co = await createCompany(A.ctx, { legalName: "Avenant temporaire SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Retour" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("avenant temporaire", () => {
  it("39 h pendant deux mois, puis retour seul aux 35 h, sans trou ni chevauchement", async () => {
    const id = await hire("Nour");
    await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
    const v = await versions(id);
    expect(v.map((c) => [c.startDate, c.endDate, c.weeklyHours, c.endReason])).toEqual([
      ["2026-01-05", "2027-01-31", "35.00", "avenant"],
      ["2027-02-01", "2027-03-31", "39.00", "avenant"],
      ["2027-04-01", null, "35.00", null],
    ]);
    expect(v[2]).toMatchObject({ hourlyRateGross: v[0]!.hourlyRateGross, position: "Serveur", amendsId: v[1]!.id });

    // Un seul document à signer, qui dit la fin et le retour ; l'avenant d'après porte le n° 2.
    const docs = async () => (await availableDocuments(A.ctx, id)).filter((d) => d.kind === "avenant");
    expect((await docs()).map((d) => [d.label, d.detail])).toEqual([
      ["Avenant au contrat n° 1", "effet au 01/02/2027, jusqu'au 31/03/2027"],
    ]);
    await addContract(A.ctx, id, { ...up, startDate: "2027-06-01", amendsId: v[2]!.id });
    expect((await docs()).map((d) => d.label)).toEqual(["Avenant au contrat n° 1", "Avenant au contrat n° 2"]);
    const loaded = await load(A.ctx, id, db);
    const text = JSON.stringify(
      await contractDocument({
        ctx: A.ctx,
        dbx: db,
        loaded: {
          ...loaded,
          employer: {
            ...loaded.employer,
            siret: "12345678200010",
            city: "Paris",
            address: "1 rue Fictive, 75001 Paris",
            representativeName: "Ada Fictive",
            representativeTitle: "Gérante",
          },
        },
        person: {
          ...loaded.person,
          birthDate: "1999-01-01",
          birthPlace: "Paris",
          address: "2 rue Fictive, 75001 Paris",
        },
        kind: "avenant",
        contractId: v[1]!.id,
        options: {},
        today: "2026-12-30",
        now: new Date("2026-12-30T10:00:00Z"),
      } as never),
    );
    expect(text).toContain("il s'applique du 1er février 2027 au 31 mars 2027 inclus");
  });

  it("retour supprimé : l'avenant devient sans fin ; un second avenant avant le retour est refusé avec la marche à suivre", async () => {
    const id = await hire("Sacha");
    await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
    const v = await versions(id);
    await expect(addContract(A.ctx, id, { ...up, startDate: "2027-03-01", amendsId: v[1]!.id })).rejects.toThrow(
      /Un avenant suit déjà cette version, le 01\/04\/2027/,
    );
    await deleteContract(A.ctx, v[2]!.id, "changement définitif");
    expect((await versions(id)).map((c) => [c.startDate, c.endDate, c.endReason])).toEqual([
      ["2026-01-05", "2027-01-31", "avenant"],
      ["2027-02-01", null, null],
    ]);
  });

  it("refus : fin avant le début, autre type de contrat, après le terme d'un CDD ; rien n'est écrit", async () => {
    const id = await hire("Lou");
    const amendsId = await first(id);
    const essai = (o: object) =>
      addContract(A.ctx, id, { ...up, amendsId, temporaryUntil: "2027-03-31", ...o } as never);
    await expect(essai({ temporaryUntil: "2027-01-31" })).rejects.toThrow(/avant sa date d'effet/);
    await expect(essai({ temporaryUntil: "2027-02-30" })).rejects.toThrow(/incomplète/);
    await expect(essai({ kind: "cdd", cddReason: "accroissement", endDate: "2027-12-31" })).rejects.toThrow(
      /garde le type de contrat/,
    );
    expect(await versions(id)).toHaveLength(1);

    const cdd = { kind: "cdd", cddReason: "accroissement", endDate: "2027-06-30" };
    const id2 = await hire("Max", cdd);
    const k = await first(id2);
    await expect(
      addContract(A.ctx, id2, { ...up, ...cdd, amendsId: k, temporaryUntil: "2027-06-30" } as never),
    ).rejects.toThrow(/se termine le 30\/06\/2027/);
    await addContract(A.ctx, id2, { ...up, ...cdd, amendsId: k, temporaryUntil: "2027-03-31" } as never);
    expect((await versions(id2)).map((c) => c.endDate)).toEqual(["2027-01-31", "2027-03-31", "2027-06-30"]);
  });

  it("départ déjà saisi : l'avenant ne l'efface pas (C02-336)", async () => {
    const id = await hire("Ines");
    await endContract(A.ctx, await first(id), { endDate: "2027-05-31", endReason: "demission" });
    await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
    expect((await versions(id)).at(-1)).toMatchObject({ endDate: "2027-05-31", endReason: "demission" });
    const id2 = await hire("Zoé");
    await endContract(A.ctx, await first(id2), { endDate: "2027-05-31", endReason: "demission" });
    await addContract(A.ctx, id2, { ...up, amendsId: await first(id2) });
    const [last] = await db
      .select()
      .from(C)
      .where(and(eq(C.employeeId, id2), eq(C.startDate, "2027-02-01")));
    expect(last).toMatchObject({ endDate: "2027-05-31", endReason: "demission" });
    // « Le salarié reste finalement » : le départ est annulé.
    const id3 = await hire("Tom");
    await endContract(A.ctx, await first(id3), { endDate: "2027-05-31", endReason: "demission" });
    await addContract(A.ctx, id3, { ...up, amendsId: await first(id3), cancelExit: true });
    expect((await versions(id3)).at(-1)).toMatchObject({ endDate: null, endReason: null });
  });
});
