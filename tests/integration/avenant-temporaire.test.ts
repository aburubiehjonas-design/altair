/** Avenant temporaire avec retour automatique (tour 167) et départ gardé par un avenant (C02-336). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { addContract, correctContract, deleteContract, endContract } from "@/lib/services/team/team-contrats";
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

const paper = async (id: string, contractId: string) => {
  const loaded = await load(A.ctx, id, db);
  const employer = {
    ...loaded.employer,
    ...{ siret: "12345678200010", city: "Paris", address: "1 rue Fictive, 75001 Paris" },
    ...{ representativeName: "Ada Fictive", representativeTitle: "Gérante" },
  };
  const person = {
    ...loaded.person,
    ...{ birthDate: "1999-01-01", birthPlace: "Paris", address: "2 rue Fictive, 75001 Paris" },
  };
  const now = new Date("2026-12-30T10:00:00Z");
  const doc = { ctx: A.ctx, dbx: db, loaded: { ...loaded, employer }, person, kind: "avenant", contractId };
  return JSON.stringify(await contractDocument({ ...doc, options: {}, today: "2026-12-30", now } as never));
};
const labels = async (id: string) =>
  (await availableDocuments(A.ctx, id)).filter((d) => d.kind === "avenant").map((d) => `${d.label} · ${d.detail}`);
const state = async (id: string) =>
  (await versions(id)).map((c) => [c.startDate, c.endDate, Number(c.weeklyHours), Number(c.hourlyRateGross)]);
const sign = (employeeId: string, contractId: string, status: string) =>
  db.insert(schema.signatureRequests).values({
    ...{ organizationId: A.ctx.organizationId, establishmentId: est, employeeId, contractId, kind: "avenant" },
    ...{
      status,
      title: "Avenant",
      fileName: "avenant.pdf",
      documentPdf: Buffer.from("fictif"),
      signerEmail: "x@example.test",
      employerName: "Fictif",
      createdBy: A.ctx.userId,
      tokenHash: `fictif-${contractId}-${status}`,
    },
    ...{ documentSha256: "0".repeat(64), expiresAt: new Date("2027-12-31") },
  } as never);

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
    const text = await paper(id, v[1]!.id);
    expect(text).toContain("il s'applique du 1er février 2027 au 31 mars 2027 inclus");
    expect(text).toContain("en vigueur avant le 1er février 2027 s'appliquent de nouveau");
  });

  it("retour supprimé : l'avenant devient sans fin", async () => {
    const id = await hire("Sacha");
    await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
    const v = await versions(id);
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

  it("hausse pendant le provisoire : elle s'arrête avec lui et le retour garde les conditions d'avant (C02-338)", async () => {
    const id = await hire("Lina");
    await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
    const temp = (await versions(id))[1]!;
    const raise = { ...up, hourlyRateGross: "15", startDate: "2027-03-01", amendsId: temp.id };
    await expect(addContract(A.ctx, id, { ...raise, temporaryUntil: "2027-04-30" })).rejects.toThrow(
      /déjà en cours jusqu'au 31\/03\/2027/,
    );
    await addContract(A.ctx, id, raise);
    expect(await state(id)).toEqual([
      ["2026-01-05", "2027-01-31", 35, 13],
      ["2027-02-01", "2027-02-28", 39, 13],
      ["2027-03-01", "2027-03-31", 39, 15],
      ["2027-04-01", null, 35, 13],
    ]);
    const v = await versions(id);
    expect(await labels(id)).toEqual([
      "Avenant au contrat n° 1 · effet au 01/02/2027, jusqu'au 31/03/2027",
      "Avenant au contrat n° 2 · effet au 01/03/2027, jusqu'au 31/03/2027",
    ]);
    // Le retour dit clairement quelles conditions reviennent : celles d'avant le provisoire, pas celles de février.
    expect(await paper(id, v[2]!.id)).toContain("en vigueur avant le 1er février 2027");
    // La hausse supprimée seule : le provisoire reprend jusqu'à sa fin, le retour ne bouge pas.
    await deleteContract(A.ctx, v[2]!.id, "erreur de saisie");
    expect(await state(id)).toEqual([
      ["2026-01-05", "2027-01-31", 35, 13],
      ["2027-02-01", "2027-03-31", 39, 13],
      ["2027-04-01", null, 35, 13],
    ]);
    expect(await labels(id)).toEqual(["Avenant au contrat n° 1 · effet au 01/02/2027, jusqu'au 31/03/2027"]);
  });

  it("contrat d'origine corrigé : le retour suit ; retour changé : il devient un avenant à signer (C02-339, C02-340)", async () => {
    const id = await hire("Aya");
    await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
    const fix = { ...terms, startDate: "2026-01-05", hourlyRateGross: "14", reason: "mauvais taux" };
    await correctContract(A.ctx, await first(id), fix);
    expect((await state(id)).map((x) => x[3])).toEqual([14, 13, 14]);
    const v = await versions(id);
    await correctContract(A.ctx, v[2]!.id, {
      ...{ ...terms, startDate: "2027-04-01", hourlyRateGross: "14", weeklyHours: "30" },
      ...{ partTimeSchedule: "lundi au vendredi, 6 h par jour", reason: "30 h au retour" },
    });
    expect(await labels(id)).toHaveLength(2);
    expect((await labels(id))[1]).toBe("Avenant au contrat n° 2 · effet au 01/04/2027");
    // Changé à part, il ne suit plus le contrat d'origine.
    await correctContract(A.ctx, await first(id), { ...fix, hourlyRateGross: "14.5" });
    expect((await state(id)).map((x) => x[3])).toEqual([14.5, 13, 14]);
  });

  it("avenant temporaire signé : le retour garde sa date et ne se supprime pas ; en attente, la demande est annulée (C02-341)", async () => {
    const id = await hire("Noé");
    await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
    const [, temp, back] = await versions(id);
    await sign(id, temp!.id, "en_attente");
    const later = { ...terms, startDate: "2027-04-15", reason: "retour plus tard" };
    await correctContract(A.ctx, back!.id, later);
    const S = schema.signatureRequests;
    expect((await db.select().from(S).where(eq(S.contractId, temp!.id))).map((x) => x.status)).toEqual(["annule"]);
    expect(await labels(id)).toEqual(["Avenant au contrat n° 1 · effet au 01/02/2027, jusqu'au 14/04/2027"]);
    await sign(id, temp!.id, "signe");
    const before = await state(id);
    await expect(correctContract(A.ctx, back!.id, { ...later, startDate: "2027-04-20" })).rejects.toThrow(
      /signé prévoit ce retour le 15\/04\/2027/,
    );
    await expect(deleteContract(A.ctx, back!.id, "changement définitif")).rejects.toThrow(/signé prévoit ce retour/);
    expect(await state(id)).toEqual(before);
  });

  it("CDD prolongé et provisoire du même geste : refusé, rien n'est écrit (C02-342)", async () => {
    const cdd = { kind: "cdd", cddReason: "accroissement", endDate: "2027-06-30" };
    const id = await hire("Eli", cdd);
    const both = { ...up, ...cdd, endDate: "2027-09-30", amendsId: await first(id), temporaryUntil: "2027-03-31" };
    await expect(addContract(A.ctx, id, both as never)).rejects.toThrow(/ne change pas la fin du contrat/);
    expect(await versions(id)).toHaveLength(1);
    await addContract(A.ctx, id, { ...both, endDate: "2027-06-30" } as never);
    const back = (await versions(id))[2]!;
    const longer = { ...terms, ...cdd, startDate: "2027-04-01", endDate: "2027-09-30", reason: "prolongé" };
    await expect(correctContract(A.ctx, back.id, longer as never)).rejects.toThrow(/se change par un avenant/);
  });

  it("avenant temporaire tout entier passé : l'effet se compte jusqu'à sa fin, pas jusqu'à hier (C02-343)", async () => {
    const id = await hire("Ravi");
    const r = await addContract(A.ctx, id, {
      ...{ ...up, startDate: "2026-02-02", amendsId: await first(id), temporaryUntil: "2026-03-22" },
      retroReason: "oubli de saisie",
    });
    expect(r.retroImpact).toMatchObject({ from: "2026-02-02", to: "2026-03-22", weeks: 7 });
  });

  it("deux personnes au même instant : hausse et retour supprimé, jamais deux contrats qui se recouvrent (C02-344)", async () => {
    for (let n = 0; n < 6; n++) {
      const id = await hire(`Duo${n}`);
      await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
      const [origin, temp, back] = await versions(id);
      const raise = { ...up, hourlyRateGross: "15", startDate: "2027-03-01", amendsId: temp!.id };
      const fix = { ...terms, startDate: "2026-01-05", hourlyRateGross: "14", reason: "mauvais taux" };
      const done = await Promise.allSettled([
        addContract(A.ctx, id, raise),
        n % 2 ? correctContract(A.ctx, origin!.id, fix) : deleteContract(A.ctx, back!.id, "définitif"),
      ]);
      expect(done.some((r) => r.status === "fulfilled")).toBe(true);
      const v = await versions(id);
      v.slice(1).forEach((c, i) => expect((v[i]!.endDate ?? "9999") < c.startDate, JSON.stringify(v)).toBe(true));
    }
  });

  it("départ pendant l'avenant temporaire signé : enregistré, le retour est retiré (C02-345)", async () => {
    const id = await hire("Jade");
    await addContract(A.ctx, id, { ...up, amendsId: await first(id), temporaryUntil: "2027-03-31" });
    const [, temp, back] = await versions(id);
    await sign(id, temp!.id, "signe");
    const r = await endContract(A.ctx, temp!.id, { endDate: "2027-03-15", endReason: "demission" });
    expect(r.removed).toEqual(["2027-04-01"]);
    expect((await versions(id)).map((c) => [c.startDate, c.endDate, c.endReason])).toEqual([
      ["2026-01-05", "2027-01-31", "avenant"],
      ["2027-02-01", "2027-03-15", "demission"],
    ]);
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, back!.id)).limit(5);
    expect(log).toBeTruthy();

    // Avant même le provisoire, déjà signé : le départ s'enregistre aussi, il était bloqué des deux côtés.
    const id2 = await hire("Léon");
    await addContract(A.ctx, id2, { ...up, amendsId: await first(id2), temporaryUntil: "2027-03-31" });
    await sign(id2, (await versions(id2))[1]!.id, "signe");
    await endContract(A.ctx, await first(id2), { endDate: "2027-01-15", endReason: "demission" });
    expect((await versions(id2)).map((c) => [c.startDate, c.endDate])).toEqual([["2026-01-05", "2027-01-15"]]);

    // Après le retour, depuis la version du jour : le départ va au contrat qui court ce jour-là.
    const id3 = await hire("Mila");
    await addContract(A.ctx, id3, { ...up, amendsId: await first(id3), temporaryUntil: "2027-03-31" });
    await endContract(A.ctx, await first(id3), { endDate: "2027-05-15", endReason: "demission" });
    expect((await versions(id3)).map((c) => c.endDate)).toEqual(["2027-01-31", "2027-03-31", "2027-05-15"]);
  });

  it("avenant et départ enregistrés au même instant : jamais un contrat qui reprend après le départ (C02-347)", async () => {
    for (let n = 0; n < 8; n++) {
      const id = await hire(`Croise${n}`);
      const root = await first(id);
      await Promise.allSettled([
        addContract(A.ctx, id, { ...up, startDate: "2027-05-01", amendsId: root }),
        endContract(A.ctx, root, { endDate: "2027-04-20", endReason: "demission" }),
      ]);
      const v = await versions(id);
      if (v.some((c) => c.endReason === "demission")) expect(v).toHaveLength(1);
      else expect(v.map((c) => c.endDate)).toEqual(["2027-04-30", null]);
    }
  });
});
