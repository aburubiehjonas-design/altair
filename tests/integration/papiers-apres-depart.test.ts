import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { endContract } from "@/lib/services/team/team-contrats";
import { runEmployeeExits } from "@/lib/services/team/employee-exit";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { signatureCandidates } from "@/lib/services/team/planning-signatures";
import { requestSignature } from "@/lib/services/team/signatures";
import { leaverSheets, mailEmployeeFile, mailedFiles, mailsPapers } from "@/lib/services/team/papiers-depart";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { myCounters } from "@/lib/services/team/my-counters";
import { reportHourBank, setHourBank } from "@/lib/services/team/hour-bank";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { canResend, deliverOutbox } from "@/lib/services/core/mail-envoi";
import { saveMailSettings } from "@/lib/services/core/mail";
import { loadAccessContext } from "@/lib/services/core/access";
import { openFileData } from "@/lib/team/file-crypt";
import { addDays, mondayOf } from "@/lib/team/planning";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Appli Planning, tours 189 à 191 : signer et recevoir ses papiers après un départ, changer d'année.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, gone: string, here: { id: string; userId: string };
const at = (iso: string) => vi.setSystemTime(new Date(iso));

async function person(firstName: string) {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName,
    birthName: "Exemple",
    email: `${firstName.toLowerCase()}@test.local`,
    contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
  });
  await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  await db.update(schema.users).set({ passwordMustChange: false }).where(eq(schema.users.id, e!.userId!));
  return { id, userId: e!.userId! };
}
const pdf = (n: string) => new TextEncoder().encode(`%PDF-1.4 essai ${n}`);
const mails = (kind: string) =>
  db
    .select()
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, kind)));

beforeAll(async () => {
  vi.useFakeTimers({ now: new Date("2026-11-20T12:00:00Z"), toFake: ["Date"] });
  await resetTestDatabase();
  A = await makeTenant("Papiers");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Papiers SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Papiers Paris" })).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    representativeTitle: "Gérant",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
    urssaf: "URSSAF Île-de-France",
  });
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Papiers", appPassword: "abcd efgh ijkl mnop" },
    "https://altair.test",
  );
  gone = (await person("Paul")).id;
  here = await person("Rose");
  // Dernier jour le mardi 1er décembre : sa dernière semaine est à cheval sur deux mois.
  for (const id of [gone, here.id])
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: id,
      date: "2026-12-01",
      startTime: "18:00",
      endTime: "23:00",
    });
  await setWeekPublished(A.ctx, est, "2026-11-30", true);
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, gone));
  await endContract(A.ctx, c!.id, { endDate: "2026-12-01", endReason: "demission" });
  at("2026-12-02T12:00:00Z");
  await runEmployeeExits("2026-12-02");
});
afterAll(async () => {
  vi.useRealTimers();
  await pool.end();
});

it("personne partie : son relevé du dernier mois s'envoie à signer par e-mail (tour 189)", async () => {
  const sheet = async () => {
    const { end, candidates } = await signatureCandidates(A.ctx, est, "semaine", "2026-11-30");
    const left = candidates.filter((c) => c.left);
    expect(left).toMatchObject([{ id: gone, canSign: false }]);
    return (await leaverSheets(A.ctx, left, end))[0]!;
  };
  expect(await sheet()).toMatchObject({ month: "2026-12", email: "paul@test.local", status: "a_envoyer" });
  // Semaine finie un mois où il ne travaillait plus : le mois du dernier jour.
  expect((await leaverSheets(A.ctx, [{ id: gone, name: "Paul" }], "2027-01-31"))[0]!.month).toBe("2026-12");
  const id = await requestSignature(A.ctx, gone, "releve_heures", null, { month: "2026-12" });
  expect(await sheet()).toMatchObject({ status: "envoye" });
  expect((await mails("signature_demande")).at(-1)).toMatchObject({ toEmail: "paul@test.local" });
  // Lien périmé : de nouveau à envoyer.
  const R = schema.signatureRequests;
  await db
    .update(R)
    .set({ expiresAt: new Date("2026-12-02T00:00:00Z") })
    .where(eq(R.employeeId, gone));
  expect((await sheet()).status).toBe("a_envoyer");
  await db.update(R).set({ status: "refuse" }).where(eq(R.employeeId, gone));
  expect((await sheet()).status).toBe("refuse");
  await db.update(R).set({ status: "signe", signedAt: new Date() }).where(eq(R.employeeId, gone));
  expect((await sheet()).status).toBe("signe");
  expect(id).toBeTruthy();
  expect(await leaverSheets(A.ctx, [], "2026-12-31")).toEqual([]);
});

it("un document du dossier part en pièce jointe, une fois, à l'adresse confirmée (tour 190)", async () => {
  const file = (employeeId: string, category: string, title: string) =>
    uploadEmployeeFile(A.ctx, employeeId, {
      category,
      title,
      period: category === "bulletin" ? "2026-12" : null,
      fileName: `${category}.pdf`,
      bytes: pdf(title),
    });
  const slip = await file(gone, "bulletin", "Bulletin de décembre");
  expect(await mailsPapers(A.ctx, { id: gone, email: "Paul@test.local" })).toBe("paul@test.local");
  expect(await mailsPapers(A.ctx, { id: here.id, email: "rose@test.local" })).toBeNull();
  expect(await mailsPapers(A.ctx, { id: gone, email: null })).toBeNull();

  expect(await mailEmployeeFile(A.ctx, slip, "paul@test.local")).toEqual({ to: "paul@test.local" });
  await mailEmployeeFile(A.ctx, slip, "paul@test.local");
  const sent = await mails("document_dossier");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ toEmail: "paul@test.local", subject: "Votre document : Bulletin de décembre" });
  const [att] = await db
    .select()
    .from(schema.emailAttachments)
    .where(eq(schema.emailAttachments.id, sent[0]!.attachmentId!));
  expect(att).toMatchObject({
    fileName: "bulletin.pdf",
    mime: "application/pdf",
    size: pdf("Bulletin de décembre").length,
  });
  expect(openFileData(att!.content!).toString()).toBe("%PDF-1.4 essai Bulletin de décembre");
  expect([...(await mailedFiles(A.ctx, gone)).keys()]).toEqual([slip]);
  await deliverOutbox(A.org.id);
  expect((await mails("document_dossier"))[0]!.status).toBe("envoye");
  // Sans sa pièce jointe, purgée, le renvoyer à la main n'a pas de sens.
  expect(canResend({ status: "echec", kind: "document_dossier", createdAt: new Date(), sentAt: null })).toBe(false);

  // Adresse changée depuis l'affichage, santé, entretien, personne qui a son espace, autre société : refusés.
  await expect(mailEmployeeFile(A.ctx, slip, "autre@test.local")).rejects.toThrow(/adresse de la fiche a changé/);
  for (const c of ["sante", "entretien"])
    await expect(mailEmployeeFile(A.ctx, await file(gone, c, c), "paul@test.local")).rejects.toThrow(/main propre/);
  const own = await file(here.id, "attestation", "Attestation");
  await expect(mailEmployeeFile(A.ctx, own, "rose@test.local")).rejects.toThrow(/accès à Mon planning/);
  await expect(mailEmployeeFile(B.ctx, slip, "paul@test.local")).rejects.toThrow(/introuvable/);
  await expect(mailEmployeeFile(A.ctx, "nimporte", "paul@test.local")).rejects.toThrow(/introuvable/);
  await expect(mailEmployeeFile({ ...A.ctx, role: "accountant" }, slip, "paul@test.local")).rejects.toThrow();
  await db.update(schema.employees).set({ email: null }).where(eq(schema.employees.id, gone));
  await expect(mailEmployeeFile(A.ctx, slip, "paul@test.local")).rejects.toThrow(/Renseignez/);
  expect(await mails("document_dossier")).toHaveLength(1);
});

it("bande d'heures en janvier : ce qui restait de l'an passé reste lisible jusqu'en mars (tour 191)", async () => {
  await setHourBank(A.ctx, est, true, undefined, { today: "2026-11-01" });
  for (const d of [0, 1, 2, 3, 4])
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: here.id,
      date: addDays("2026-12-14", d),
      startTime: "10:00",
      endTime: "18:00",
    });
  for (const m of ["2026-12-14", "2026-12-28", "2027-01-04"]) await setWeekPublished(A.ctx, est, mondayOf(m), true);
  const ctx = (await loadAccessContext(here.userId, A.org.id))!;
  const bank = async (today: string) => (await myCounters(ctx, { today }))!.bank!;
  // La semaine du Nouvel An appartient encore à 2026.
  const eve = await bank("2027-01-02");
  expect(eve).toMatchObject({ year: 2026, previous: null });
  const january = await bank("2027-01-06");
  expect(january).toMatchObject({ year: 2027, opening: 0, previous: { balance: eve.balance, reported: 0 } });
  expect(eve.balance).not.toBe(0);
  await reportHourBank(A.ctx, {
    establishmentId: est,
    employeeId: here.id,
    year: 2026,
    minutes: 120,
    reason: "Accord",
  });
  expect((await bank("2027-01-06")).previous).toEqual({ balance: eve.balance, reported: 120 });
  expect((await bank("2027-04-07")).previous).toBeNull();
});
