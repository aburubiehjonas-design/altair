import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { changedFields } from "@/lib/compliance/journal-labels";
import { saveCashSettings } from "@/lib/services/finance/cash-position";
import { saveFamily } from "@/lib/services/finance/sales-settings";
import { savePmsSettings } from "@/lib/services/haccp/haccp-pms";
import { saveGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { createCompany, createEstablishment, updateCompany } from "@/lib/services/account/structure";
import { updateEmployer } from "@/lib/services/team/hr-documents";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// C07-140 (audit 360°, 26/12/2026) : le journal ne cite que les réglages vraiment changés.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, co: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reglages Justes");
  co = (await createCompany(A.ctx, { legalName: "Société fictive" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Restaurant fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

const cites = async (action: string) => {
  const L = schema.auditLog;
  const [r] = await db
    .select()
    .from(L)
    .where(and(eq(L.organizationId, A.org.id), eq(L.action, action)))
    .orderBy(desc(L.createdAt), desc(L.id))
    .limit(1);
  return changedFields(r!.before, r!.after).names;
};

it("mentions de l'employeur : le nom et le numéro changés, rien d'autre", async () => {
  const fiche = { representativeName: "Zoé Martin", urssafNumber: "117 000001", city: "Lyon" };
  await updateEmployer(A.ctx, est, { ...fiche, healthInsurer: "Mutuelle fictive" } as never);
  await updateEmployer(A.ctx, est, {
    ...fiche,
    healthInsurer: "Mutuelle fictive",
    representativeName: "Léa Martin",
    urssafNumber: "117 000002",
  } as never);
  expect((await cites("employer.update")).sort()).toEqual(["nom du représentant légal", "numéro URSSAF"]);
});

it("société : son nom seul", async () => {
  await updateCompany(A.ctx, co, { legalName: "Nouveau nom SAS" });
  await updateCompany(A.ctx, co, { legalName: "Autre nom SAS" });
  expect(await cites("company.update")).toHaveLength(1);
});

it("actualités Google : le nombre par semaine seul", async () => {
  const s = {
    enabled: false,
    scheduleMode: "per_week" as const,
    weekdays: [3],
    perWeek: 2,
    postTime: "10:00",
    leadHours: 48,
    srcMenu: true,
    srcEvents: true,
    srcHours: true,
    srcBestSellers: false,
    srcSeasonal: true,
    srcReviews: true,
    srcPhotos: false,
    reviewMinRating: 5,
    defaultCtaType: null,
    defaultCtaUrl: "",
    language: "fr" as const,
  };
  await saveGooglePostSettings(A.ctx, est, s as never);
  await saveGooglePostSettings(A.ctx, est, { ...s, perWeek: 3 } as never);
  expect(await cites("google_post.settings_save")).toEqual(["publications par semaine"]);
});

it("trésorerie et plan de maîtrise sanitaire : le champ changé seul", async () => {
  await saveCashSettings(A.ctx, est, { vatRegime: "monthly", vatDueDay: "19" });
  await saveCashSettings(A.ctx, est, { vatRegime: "monthly", vatDueDay: "20" });
  expect(await cites("treasury_settings.save")).toHaveLength(1);
  const pms = { establishmentId: est, onSite: true, takeaway: false, delivery: false };
  await savePmsSettings(A.ctx, pms as never);
  await savePmsSettings(A.ctx, { ...pms, takeaway: true } as never);
  expect(await cites("haccp.pms_settings")).toEqual(["à emporter"]);
});

it("famille de ventes : remise en service visible, sinon le nom seul", async () => {
  const id = await saveFamily(A.ctx, { name: "Boissons" } as never);
  await saveFamily(A.ctx, { id, name: "Boissons fraîches" } as never);
  expect(await cites("sales.family.save")).toEqual(["nom"]);
});
