/** C02-155 : un renouvellement d'essai signé repousse la fin d'essai partout ; en attente ou signé trop tard, rien ne change. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { repondre } from "@/lib/services/steering/ialtair";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { endContract } from "@/lib/services/team/team-contrats";
import { availableDocuments, generateHrDocument, updateEmployer } from "@/lib/services/team/hr-documents";
import { myProfile } from "@/lib/services/team/employee-space";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { afterMonths } from "@/lib/team/contract-checks";
import { renewedTrialEnd } from "@/lib/team/templates";
import { addDays } from "@/lib/team/planning";
import { jourParis } from "@/lib/format/date-heure";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string;
const today = jourParis();
const start = addDays(today, -75);
const trialEnd = addDays(afterMonths(start, 2), -1);
const renewedEnd = renewedTrialEnd(start, trialEnd);
const fr = (d: string) => d.split("-").reverse().join("/");
const sign = (status: string, signedOn: string | null) =>
  db
    .update(schema.signatureRequests)
    .set({ status, signedAt: signedOn ? new Date(`${signedOn}T10:00:00Z`) : null })
    .where(eq(schema.signatureRequests.employeeId, emp));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Essai");
  const co = await createCompany(A.ctx, { legalName: "Essai SAS", legalForm: "SAS", siren: "123456782" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Essai Paris" })).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    representativeTitle: "Gérant",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
  });
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      gender: "F",
      firstName: "Léa",
      birthName: "Fictive",
      birthDate: "1995-03-01",
      addressLine: "2 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      contract: {
        kind: "cdi",
        startDate: start,
        trialEndDate: trialEnd,
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    })
  ).id;
  await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, emp));
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp));
  contractId = c!.id;
  await db.insert(schema.signatureRequests).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId: emp,
    kind: "renouvellement_essai",
    contractId,
    title: "Renouvellement",
    fileName: "renouvellement.pdf",
    documentPdf: Buffer.from("fictif"),
    documentSha256: "0".repeat(64),
    signerEmail: "lea@test.local",
    employerName: "Essai Paris",
    tokenHash: "essai",
    expiresAt: new Date(`${addDays(today, 5)}T10:00:00Z`),
    createdBy: A.ctx.userId,
  });
}, 60_000);
afterAll(async () => {
  await pool.end();
});

const docs = async () => (await availableDocuments(A.ctx, emp)).filter((d) => d.kind.endsWith("_essai"));
const breakOff = () => generateHrDocument(A.ctx, emp, "fin_essai", contractId, undefined, { endDate: today });
const certificate = async () => {
  const { getDocumentProxy, extractText } = await import("../aides/texte-pdf");
  const { bytes } = await generateHrDocument(A.ctx, emp, "attestation", null);
  return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
};

it("en attente ou signé après la fin de l'essai : l'essai est terminé", async () => {
  for (const [status, on] of [
    ["en_attente", null],
    ["refuse", null],
    ["signe", addDays(trialEnd, 1)],
  ] as const) {
    await sign(status, on);
    expect(await docs()).toEqual([]);
    await expect(breakOff()).rejects.toThrow(/déjà terminée/);
    expect((await myProfile(A.ctx))!.trialEndDate).toBe(trialEnd);
  }
});

it("IA.LTAIR donne la date du renouvellement signé, et celle d'origine sinon", async () => {
  const dire = async () => {
    const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
    return (await repondre(A.ctx, "Quand finit la période d'essai de Léa ?", vue, null, new Date())).blocs[0]!.texte;
  };
  await sign("signe", addDays(trialEnd, -3));
  expect(await dire()).toBe(`La période d'essai renouvelée de Léa Fictive se termine le ${fr(renewedEnd)}.`);
  await sign("refuse", null);
  expect(await dire()).toBe(`La période d'essai de Léa Fictive s'est terminée le ${fr(trialEnd)}.`);
});

it("signé à temps : rupture possible, second renouvellement refusé, rappel et fiche à la nouvelle date", async () => {
  await sign("signe", addDays(trialEnd, -3));
  const [renew, end] = await docs();
  expect(renew!.blocked).toMatch(/qu'une fois/);
  expect(end!.detail).toContain(fr(renewedEnd));
  expect(end!.detail).toContain("2 semaines");
  await expect(generateHrDocument(A.ctx, emp, "renouvellement_essai", contractId)).rejects.toThrow(/qu'une fois/);
  expect((await breakOff()).bytes.length).toBeGreaterThan(1000);
  expect((await myProfile(A.ctx))!.trialEndDate).toBe(renewedEnd);
  // C12-207 : l'attestation remise à une banque ou un bailleur ne dit pas l'essai validé tant qu'il court.
  const text = await certificate();
  expect(text).toMatch(/toujours\s+en\s+période\s+d.essai/);
  expect(text).not.toMatch(/validée\s+à\s+son\s+terme/);
  const watch = (await rhWatch(A.ctx, est, addDays(renewedEnd, -5))).items.find((i) => i.key === `essai-${emp}`);
  expect(watch?.date).toBe(renewedEnd);
});

it("absences pendant l'essai : fin repoussée d'autant, rupture possible jusque-là (C02-239)", async () => {
  await sign("annule", null);
  const P = schema.planningAbsences;
  const post = (dates: string[], kind: "maladie" | "accident_travail") =>
    db
      .insert(P)
      .values(
        dates.map((date) => ({ organizationId: A.org.id, employeeId: emp, date, kind, createdBy: A.ctx.userId })),
      );
  expect(await docs()).toEqual([]);
  const late = Math.round((Date.parse(today) - Date.parse(trialEnd)) / 86_400_000);
  await post(
    Array.from({ length: late + 3 }, (_, i) => addDays(start, 10 + i)),
    "maladie",
  );
  const longer = addDays(trialEnd, late + 3);
  const found = await docs();
  expect(found.map((d) => d.kind)).toEqual(["fin_essai"]);
  expect(found[0]!.detail).toContain(`fin repoussée au ${fr(longer)} par ${late + 3} jours d'absence`);
  expect((await myProfile(A.ctx))!.trialEndDate).toBe(longer);
  const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
  expect(
    (await repondre(A.ctx, "Quand finit la période d'essai de Léa ?", vue, null, new Date())).blocs[0]!.texte,
  ).toBe(
    `La période d'essai de Léa Fictive, prévue jusqu'au ${fr(trialEnd)}, est repoussée au ${fr(longer)} par ${late + 3} jours d'absence.`,
  );
  expect((await breakOff()).bytes.length).toBeGreaterThan(1000);
  await expect(generateHrDocument(A.ctx, emp, "renouvellement_essai", contractId)).rejects.toThrow(/déjà terminée/);
  // L'essai court encore : l'attestation ne le dit pas validé (C12-207).
  expect(await certificate()).toMatch(/toujours\s+en\s+période\s+d.essai/);
  const item = async (on: string) => (await rhWatch(A.ctx, est, on)).items.find((i) => i.key === `essai-${emp}`);
  expect((await item(addDays(trialEnd, -2)))?.date).toBe(trialEnd);
  expect((await item(today))?.date).toBe(longer);
  // Accident du travail aujourd'hui : pas de rupture pendant l'arrêt (C02-240).
  await post([today], "accident_travail");
  expect((await docs())[0]!.blocked).toMatch(/accident du travail/);
  await expect(breakOff()).rejects.toThrow(/sauf faute grave/);
  await db.delete(P).where(eq(P.employeeId, emp));
  await sign("signe", addDays(trialEnd, -3));
});

it("lettre de rupture envoyée sans date de fin au contrat : rappel, jusqu'à la fin saisie ou l'annulation (C02-158)", async () => {
  await db
    .update(schema.signatureRequests)
    .set({ kind: "fin_essai", status: "refuse", signedAt: null })
    .where(eq(schema.signatureRequests.employeeId, emp));
  const key = `rupture-essai-${emp}`;
  const flagged = async (role = A.ctx.role) =>
    (await rhWatch({ ...A.ctx, role }, est, today)).items.some((i) => i.key === key);
  expect(await flagged()).toBe(true);
  expect(await flagged("chef")).toBe(false);
  await sign("annule", null);
  expect(await flagged()).toBe(false);
  await sign("en_attente", null);
  await db
    .update(schema.employeeContracts)
    .set({ trialEndDate: renewedEnd })
    .where(eq(schema.employeeContracts.id, contractId));
  await endContract(A.ctx, contractId, { endDate: today, endReason: "fin_periode_essai" });
  expect(await flagged()).toBe(false);
});
