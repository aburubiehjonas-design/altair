import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const demande = vi.hoisted(() => ({ admin: null as string | null }));
vi.mock("@/lib/web/request-meta", () => ({
  currentRequestMeta: () => ({
    inRequest: true,
    ip: null,
    userAgent: null,
    assistance: demande.admin !== null,
    assistanceAdminId: demande.admin,
  }),
  markAssistanceRequest: () => {},
}));

import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listSensitiveViews, recordSensitiveView } from "@/lib/services/compliance/sensitive-views";
import { ASSISTANCE_BLOCKED } from "@/lib/services/core/assistance-guard";
import { clearNotifications, deleteNotifications, markNotificationsRead } from "@/lib/services/core/feedback";
import { saveMailSettings } from "@/lib/services/core/mail";
import { readEmployeeFile, uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { payslipMonthStatus } from "@/lib/services/team/payslip-batches";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { requestSignature } from "@/lib/services/team/signatures";
import { sendSignatureCode, signatureDocument, signatureView } from "@/lib/services/team/signatures-signataire";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, chantier 13, tour 51 : ce qu'ALTAIR ouvre pendant une assistance n'est pas « lu » par la personne. Données fictives.
const META = { ip: "192.0.2.1", userAgent: "essai" };
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contrat: string, admin: string;
let lea: AccessContext;
const pendantAssistance = async <T>(f: () => Promise<T>) => {
  demande.admin = admin;
  try {
    return await f();
  } finally {
    demande.admin = null;
  }
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Assistance");
  const co = await createCompany(A.ctx, { legalName: "Assistance SAS", legalForm: "SAS", siren: "123456782" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Le Bistrot Test",
      addressLine: "1 rue Exemple",
      postalCode: "75000",
      city: "Paris",
    })
  ).id;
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
    { address: "resto@exemple.fr", senderName: "Bistrot", appPassword: "abcd efgh ijkl mnop" },
    "https://altair.test",
  );
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      gender: "F",
      firstName: "Léa",
      birthName: "Fictive",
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
  contrat = (await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, emp)))[0]!
    .id;
  const personne = async (email: string, displayName: string, platformAdmin = false) =>
    (await db.insert(schema.users).values({ email, displayName, passwordHash: "x", platformAdmin }).returning())[0]!.id;
  admin = await personne("equipe@altair.test", "Équipe Essai", true);
  const u = await personne("lea@test.local", "Léa Fictive");
  await db.insert(schema.memberships).values({ organizationId: A.org.id, userId: u, role: "staff" });
  await db.update(schema.employees).set({ userId: u }).where(eq(schema.employees.id, emp));
  lea = { ...A.ctx, userId: u, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("traces de lecture pendant une assistance ALTAIR", () => {
  it("contrat à signer : ni ouvert, ni lu, ni code envoyé au nom du salarié", async () => {
    const { id } = await requestSignature(A.ctx, emp, "contrat", contrat);
    const faits = async () =>
      (await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, id)))[0]!.events.map(
        (e) => e.event,
      );
    await pendantAssistance(async () => {
      expect(await signatureView({ ctx: lea, id }, META)).not.toBeNull();
      expect((await signatureDocument({ ctx: lea, id }, META)).bytes.length).toBeGreaterThan(0);
      await expect(sendSignatureCode({ ctx: lea, id }, META)).rejects.toThrow(ASSISTANCE_BLOCKED);
    });
    expect(await faits()).toEqual(["envoi"]);
    await signatureView({ ctx: lea, id }, META);
    await signatureDocument({ ctx: lea, id }, META);
    expect(await faits()).toEqual(["envoi", "ouverture", "lecture"]);
  });

  it("bulletin de paie : « Non lu » tant que le salarié ne l'a pas ouvert lui-même ; ALTAIR est nommé dans la trace", async () => {
    const f = await uploadEmployeeFile(A.ctx, emp, {
      category: "bulletin",
      title: "Bulletin 2026-11",
      period: "2026-11",
      fileName: "bulletin.pdf",
      bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF\n"),
      visibleToEmployee: true,
    });
    const lu = async () => (await payslipMonthStatus(A.ctx, est, "2026-11")).find((r) => r.employeeId === emp)!;
    await pendantAssistance(() => readEmployeeFile(lea, f));
    expect(await lu()).toMatchObject({ slips: 1, firstViewedAt: null });
    const [trace] = await db.select().from(schema.fileDownloads).where(eq(schema.fileDownloads.entityId, f));
    expect(trace!.userId).toBe(admin);
    await readEmployeeFile(lea, f);
    expect((await lu()).firstViewedAt).not.toBeNull();
  });

  it("notifications : rien n'est marqué lu ni supprimé à la place de la personne", async () => {
    const N = schema.notifications;
    const [n] = await db
      .insert(N)
      .values({ organizationId: A.org.id, userId: lea.userId, kind: "essai", title: "Votre IBAN a été changé" })
      .returning();
    const lue = async () =>
      (
        await db
          .select()
          .from(N)
          .where(and(eq(N.id, n!.id), eq(N.userId, lea.userId)))
      ).map((x) => x.readAt !== null);
    await pendantAssistance(async () => {
      await markNotificationsRead(lea, [n!.id]);
      await expect(markNotificationsRead(lea)).rejects.toThrow(ASSISTANCE_BLOCKED);
      await expect(deleteNotifications(lea, [n!.id])).rejects.toThrow(ASSISTANCE_BLOCKED);
      await expect(clearNotifications(lea)).rejects.toThrow(ASSISTANCE_BLOCKED);
    });
    expect(await lue()).toEqual([false]);
    await markNotificationsRead(lea, [n!.id]);
    expect(await lue()).toEqual([true]);
  });

  it("pages sensibles : la consultation d'ALTAIR n'est pas mise au nom du propriétaire", async () => {
    const quand = new Date("2026-12-01T09:00:00Z");
    await pendantAssistance(() => recordSensitiveView(A.ctx, "finance.view", "/finance/resultat", db, quand));
    expect(await recordSensitiveView(A.ctx, "finance.view", "/finance/resultat", db, quand)).toBe(true);
    expect((await listSensitiveViews(A.ctx)).map((v) => v.who).sort()).toEqual(["Assistance", "Équipe Essai"].sort());
  });
});
