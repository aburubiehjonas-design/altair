import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import {
  campaignReturn,
  createCampaign,
  duplicateCampaign,
  getCampaign,
  smsExport,
} from "@/lib/services/marketing/marketing";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-30";
const draft = (extra: Record<string, unknown> = {}) => ({
  establishmentId: est,
  title: "Soirée jazz",
  segment: "accord",
  subject: "{prénom}, soirée jazz",
  body: "Bonjour {prénom},\n\nSoirée jazz jeudi.",
  ...extra,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Sms");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const mk = async (k: string, extra: Record<string, unknown>, sms: boolean, email: boolean) => {
    const c = await createCustomer(A.ctx, { lastName: `Sms ${k}`, ...extra });
    await setConsent(A.ctx, c.id, { email, sms, source: "ecrit" });
  };
  await mk("ok", { firstName: "Léa", phone: "0612345678" }, true, false);
  await mk("emailSeul", { firstName: "Marc", email: "marc.sms@example.com" }, false, true);
  // C04-205 : un fixe ou un numéro incomplet ne reçoit pas de SMS ; un mobile étranger, si.
  await mk("fixe", { firstName: "Paul", phone: "0142030405" }, true, false);
  await mk("belge", { firstName: "Nora", phone: "+32470123456" }, true, false);
  await mk("sansAccord", { firstName: "Zoé", phone: "0698765432" }, false, false);
});
afterAll(async () => {
  await pool.end();
});

describe("version SMS et retour estimé", () => {
  it("version SMS : facultative, bornée, conservée à la duplication", async () => {
    await expect(createCampaign(A.ctx, draft({ smsText: "x".repeat(307) }))).rejects.toThrow(/306 caractères/);
    const plain = await createCampaign(A.ctx, draft({ smsText: "  " }));
    expect(plain.smsText).toBeNull();
    const c = await createCampaign(A.ctx, draft({ smsText: "{prénom}, soirée jazz jeudi 20 h !" }));
    expect((await duplicateCampaign(A.ctx, c.id)).smsText).toBe("{prénom}, soirée jazz jeudi 20 h !");
    expect((await getCampaign(A.ctx, c.id, TODAY)).smsAudienceCount).toBe(2);
    await expect(smsExport(A.ctx, plain.id, TODAY)).rejects.toThrow(/pas de version SMS/);
  });

  it("export : seulement les clients d'accord SMS avec un numéro, message personnalisé, tracé ; rien n'est envoyé", async () => {
    const c = await createCampaign(A.ctx, draft({ smsText: "{prénom}, soirée jazz jeudi !" }));
    const r = await smsExport(A.ctx, c.id, TODAY);
    expect(r.rows).toEqual([
      { phone: "+33612345678", firstName: "Léa", message: "Léa, soirée jazz jeudi !" },
      { phone: "+32470123456", firstName: "Nora", message: "Nora, soirée jazz jeudi !" },
    ]);
    expect((await getCampaign(A.ctx, c.id, TODAY)).status).toBe("brouillon");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "campaign.sms_export"),
        ),
      );
    expect(audit).toHaveLength(1);
    await expect(smsExport({ ...A.ctx, role: "viewer" }, c.id, TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(smsExport(B.ctx, c.id, TODAY)).rejects.toThrow(/introuvable/);
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.organizationId, A.ctx.organizationId));
    expect(mails).toHaveLength(0);
  });

  it("chiffre estimé généré : réservé à la finance, « Donnée manquante » sans ventes", async () => {
    const sent = { establishmentId: est, sentAt: new Date("2026-11-10T10:00:00Z"), results: { honoredCovers: 6 } };
    expect(await campaignReturn({ ...A.ctx, role: "chef" }, sent, TODAY)).toBeNull();
    expect(await campaignReturn(A.ctx, { ...sent, sentAt: null }, TODAY)).toBeNull();
    const f = await campaignReturn(A.ctx, sent, TODAY);
    expect(f).toMatchObject({ value: null, status: "missing" });
    expect(f!.period).toEqual({ from: "2026-11-10", to: "2026-11-30" });
  });
});
