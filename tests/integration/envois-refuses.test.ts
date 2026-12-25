import { afterAll, beforeAll, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { inviteMember } from "@/lib/services/account/members";
import { deliverOutbox, saveMailSettings } from "@/lib/services/core/mail";
import { tellUndelivered } from "@/lib/services/core/mail-retours";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { cancelSignature, requestSignature, resendSignature } from "@/lib/services/team/signatures";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// E-mail refusé tout de suite par Gmail (C16-143). Données fictives ; ALTAIR_MAIL_TRANSPORT=log : aucun envoi réseau.
let A: Awaited<ReturnType<typeof makeTenant>>;
let emp: string, contractId: string;
const N = schema.notifications;
const bell = (kind: string) => db.select().from(N).where(eq(N.kind, kind)).orderBy(desc(N.createdAt));
const unread = async (kind: string) => (await bell(kind)).filter((n) => !n.readAt).length;
const address = (email: string) => db.update(schema.employees).set({ email }).where(eq(schema.employees.id, emp));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Refus");
  const co = await createCompany(A.ctx, { legalName: "Refus SAS", legalForm: "SAS", siren: "123456782" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Refus Paris" })).id;
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Exemple",
    representativeTitle: "Gérant",
    siret: "123 456 789 00007",
    addressLine: "1 rue Exemple",
    postalCode: "75000",
    city: "Paris",
  });
  await saveMailSettings(
    A.ctx,
    { address: "resto@gmail.com", senderName: "Refus", appPassword: "abcdabcdabcdabcd" },
    "https://altair.test",
  );
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Léa",
      birthName: "Fictive",
      lastName: "Fictive",
      email: "lea@test.local",
      birthDate: "1995-03-01",
      addressLine: "2 rue Fictive",
      postalCode: "75000",
      city: "Paris",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12,5",
      },
    })
  ).id;
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp));
  contractId = c!.id;
});
afterAll(async () => {
  await pool.end();
});

it("document à signer : celui qui l'a envoyé est prévenu, jusqu'à un renvoi qui part", async () => {
  await address("lea@refus-definitif.invalid");
  const { id } = await requestSignature(A.ctx, emp, "contrat", contractId);
  await deliverOutbox(A.org.id);
  const [alert] = await bell("signature_non_remise");
  expect(alert).toMatchObject({
    userId: A.userId,
    title: "Document à signer non remis à Léa Fictive",
    href: expect.stringContaining(`/equipe/${emp}?onglet=documents`),
  });
  // Ni l'adresse ni le document : tous les responsables n'ont pas le droit de les voir.
  expect(alert!.body).not.toMatch(/@|contrat/i);
  await settleSolvedAlerts();
  expect(await unread("signature_non_remise")).toBe(1);

  await address("lea@test.local");
  await resendSignature(A.ctx, id);
  await deliverOutbox(A.org.id);
  await settleSolvedAlerts();
  expect(await unread("signature_non_remise")).toBe(0);
  expect(await bell("signature_non_remise")).toHaveLength(1);

  // Une relance refusée ne répète pas l'alerte ; un document annulé n'en crée plus.
  const mail = { org: A.org.id, to: "lea@test.local", request: id };
  await db.transaction((tx) => tellUndelivered(tx, { ...mail, kind: "signature_relance" }, "Refusé."));
  await cancelSignature(A.ctx, id);
  await db.transaction((tx) => tellUndelivered(tx, { ...mail, kind: "signature_demande" }, "Refusé."));
  expect(await bell("signature_non_remise")).toHaveLength(1);
});

it("invitation refusée à l'envoi : prévenu tout de suite, réglé si l'e-mail finit par partir", async () => {
  await inviteMember(A.ctx, { email: "noe@test.local", name: "Noé", role: "manager", allEstablishments: true });
  const O = schema.emailOutbox;
  const mine = and(eq(O.organizationId, A.org.id), eq(O.kind, "invitation"));
  await db
    .update(schema.users)
    .set({ email: "noe@refus-definitif.invalid" })
    .where(eq(schema.users.email, "noe@test.local"));
  await db.update(O).set({ toEmail: "noe@refus-definitif.invalid", status: "en_attente", sentAt: null }).where(mine);
  await deliverOutbox(A.org.id);
  expect(await bell("invitation_non_remise")).toMatchObject([
    { userId: A.userId, title: "Invitation non remise à Noé", readAt: null },
  ]);
  await settleSolvedAlerts();
  expect(await unread("invitation_non_remise")).toBe(1);
  await db.update(O).set({ status: "envoye", sentAt: new Date() }).where(mine);
  await settleSolvedAlerts();
  expect(await unread("invitation_non_remise")).toBe(0);
});
