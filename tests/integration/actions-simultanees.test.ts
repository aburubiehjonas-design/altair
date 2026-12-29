import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, updateCompany } from "@/lib/services/account/structure";
import { createCleaningPreset } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { createCustomer, updateCustomer } from "@/lib/services/reservations/customers";
import { createEmployee } from "@/lib/services/team/team";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { saveMailSettings } from "@/lib/services/core/mail";
import { requestSignature, resendSignature } from "@/lib/services/team/signatures";
import { sendSignatureCode } from "@/lib/services/team/signatures-signataire";
import { createPayslipBatch, distributePayslipBatch } from "@/lib/services/team/payslip-batches";
import { approveEvent, cancelEvent } from "@/lib/services/team/clock-corrections";
import { cancelRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { login } from "@/lib/services/core/auth";
import { noteLoginDevice } from "@/lib/services/account/login-devices";
import { DomainError } from "@/lib/errors";
import { makeTenant, resetTestDatabase } from "./helpers";

// Double clic, deux onglets, deux personnes : la même action lancée deux fois EN MÊME TEMPS ne produit qu'un effet (K-686).
// Données fictives uniquement ; ALTAIR_MAIL_TRANSPORT=log : aucun envoi réseau.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, contractId: string;
const META = { ip: "203.0.113.9", userAgent: "vitest" };

/** Lance l'action deux fois en parallèle : une réussite, un refus clair (jamais une erreur technique). */
async function twice(run: () => Promise<unknown>) {
  const r = await Promise.allSettled([run(), run()]);
  const refused = r.filter((x): x is PromiseRejectedResult => x.status === "rejected");
  for (const x of refused) expect(x.reason).toBeInstanceOf(DomainError);
  expect(refused).toHaveLength(1);
}
const outbox = (kind: string) =>
  db
    .select()
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, kind)));
const audits = (action: string) => db.select().from(schema.auditLog).where(eq(schema.auditLog.action, action));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Simultané");
  const co = await createCompany(A.ctx, { legalName: "Simultané SAS", legalForm: "SAS", siren: "123456782" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Simultané Paris" })).id;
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
    { address: "resto@gmail.com", senderName: "Simultané", appPassword: "abcdabcdabcdabcd" },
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

describe("la même action lancée deux fois en même temps", () => {
  it("bulletins de paie : un seul bulletin par salarié", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText("BULLETIN DE PAIE", { x: 40, y: 800, size: 11, font });
    page.drawText("Mme Lea FICTIVE", { x: 40, y: 780, size: 11, font });
    const b = await createPayslipBatch(A.ctx, {
      establishmentId: est,
      fileName: "paie.pdf",
      bytes: await doc.save(),
      period: "2026-11",
      today: "2026-12-13",
    });
    await twice(() => distributePayslipBatch(A.ctx, b.id, { period: "2026-11", assignments: { "1": emp } }));
    const files = await db
      .select({ id: schema.employeeFiles.id })
      .from(schema.employeeFiles)
      .where(and(eq(schema.employeeFiles.employeeId, emp), eq(schema.employeeFiles.category, "bulletin")));
    expect(files).toHaveLength(1);
    expect(await audits("payslip_batch.distribute")).toHaveLength(1);
  });

  it("signature : un seul code et un seul renvoi, aucun événement de preuve perdu", async () => {
    const { id } = await requestSignature(A.ctx, emp, "contrat", contractId);
    await twice(() => resendSignature(A.ctx, id));
    const asked = await outbox("signature_demande");
    expect(asked).toHaveLength(2); // demande, puis un renvoi
    const [req] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, id));
    // Le lien envoyé en dernier est celui qui marche.
    const token = asked
      .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())
      .at(-1)!
      .text.match(/#jeton=([\w-]+)/)![1]!;
    expect(req!.events.map((e) => e.event)).toEqual(["envoi", "renvoi"]);
    await twice(() => sendSignatureCode({ token }, META));
    expect(await outbox("signature_code")).toHaveLength(1);
    const [after] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, id));
    expect(after).toMatchObject({ codesSent: 1 });
    expect(after!.events.filter((e) => e.event === "code_envoye")).toHaveLength(1);
  });

  it("pointage : valider et annuler en même temps ne ressuscite pas un pointage annulé", async () => {
    const [ev] = await db
      .insert(schema.clockEvents)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: emp,
        kind: "in",
        at: new Date("2026-12-01T10:00:00Z"),
        day: "2026-12-01",
        source: "borne",
        status: "a_valider",
        createdBy: A.userId,
      })
      .returning();
    await Promise.allSettled([cancelEvent(A.ctx, ev!.id, "Erreur de borne"), approveEvent(A.ctx, ev!.id)]);
    const [row] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.id, ev!.id));
    // L'annulation gagne toujours : après une validation, elle s'applique ; avant, la validation est refusée.
    expect(row).toMatchObject({ status: "annule", cancelReason: "Erreur de borne" });
  });

  it("registre : une seule annulation, le premier motif reste", async () => {
    const [r] = await db
      .insert(schema.registerEntries)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "exercice_incendie",
        topic: "exercice",
        performedOn: "2026-12-01",
        title: "Exercice",
        createdBy: A.userId,
      })
      .returning();
    await twice(() => cancelRegisterEntry(A.ctx, r!.id, "Saisi deux fois"));
    expect(await audits("register.cancel")).toHaveLength(1);
  });

  it("connexions du même compte sur plusieurs appareils : aucune ne se bloque (K-806)", async () => {
    const [u] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, A.userId));
    const open = async (device: string) => {
      const meta = { ip: "203.0.113.10", userAgent: device };
      const r = await login(u!.email, "MotDePasseTest-123", meta);
      expect(r.ok).toBe(true);
      return noteLoginDevice(A.userId, null, meta);
    };
    for (let i = 0; i < 8; i++) {
      const r = await Promise.allSettled(["a", "b", "c", "d"].map((d) => open(`${d}${i}`)));
      expect(r.filter((x) => x.status === "rejected")).toEqual([]);
    }
  });
});

// Tour 48 de la cybersécurité (C13-127) : l'unicité vérifiée par le code tient aussi quand deux personnes enregistrent ensemble.
describe("une seule fiche, même créée deux fois au même instant (C13-127)", () => {
  it("client : même téléphone à la création, puis donné à deux fiches", async () => {
    await twice(() => createCustomer(A.ctx, { firstName: "Camille", lastName: "Fictif", phone: "06 00 00 00 11" }));
    const un = await createCustomer(A.ctx, { firstName: "Un", lastName: "Fictif" });
    const deux = await createCustomer(A.ctx, { firstName: "Deux", lastName: "Fictif" });
    const fiches = [un, deux];
    await twice(() => {
      const f = fiches.pop()!;
      return updateCustomer(A.ctx, f.id, { firstName: f.firstName, lastName: f.lastName, phone: "06 00 00 00 12" });
    });
  });

  it("société : même SIREN à la création et à la modification", async () => {
    await twice(() => createCompany(A.ctx, { legalName: "Jumelle SAS", siren: "732829320" }));
    const a = await createCompany(A.ctx, { legalName: "Fictive A" });
    const b = await createCompany(A.ctx, { legalName: "Fictive B" });
    const fiches = [a, b];
    await twice(() => {
      const f = fiches.pop()!;
      return updateCompany(A.ctx, f.id, { legalName: f.legalName, siren: "552100554" });
    });
  });

  it("plan de nettoyage : un seul jeu de zones", async () => {
    await twice(() => createCleaningPreset(A.ctx, est));
    const zones = await db.select().from(schema.cleaningZones).where(eq(schema.cleaningZones.establishmentId, est));
    expect(new Set(zones.map((z) => z.name)).size).toBe(zones.length);
  });
});
