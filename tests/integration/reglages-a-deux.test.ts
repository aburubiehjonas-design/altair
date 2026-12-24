import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePmsSettings } from "@/lib/services/haccp/haccp-pms";
import { saveGooglePostSettings, type GooglePostSettingsInput } from "@/lib/services/marketing/google-posts";
import { saveCorporateTaxSettings } from "@/lib/services/finance/profit";
import { getCashSettings, saveCashSettings } from "@/lib/services/finance/cash-position";
import { getLeaveSettings, saveLeaveSettings } from "@/lib/services/team/leave";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit 360° C07-057 : deux personnes ouvrent le même réglage. La seconde enregistre sans avoir vu le changement de la première :
 * seuls ses champs touchés sont écrits. Dans chaque cas, la première personne change un champ, la seconde un autre.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, company: string;
const same = (...k: string[]) => new Set(k);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Deux");
  company = (await createCompany(A.ctx, { legalName: "Deux SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: company, name: "Deux" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("réglages modifiés à deux", () => {
  it("plan de maîtrise sanitaire", async () => {
    const P = schema.haccpPmsProfiles;
    const vide = { establishmentId: est, responsibleName: "", waterNote: "", wasteNote: "" };
    await savePmsSettings(A.ctx, { ...vide, responsibleName: "Chef", onSite: "oui" } as never);
    await savePmsSettings(
      A.ctx,
      { ...vide, wasteNote: "Collecte du soir", onSite: "" } as never,
      undefined,
      same("responsibleName", "onSite", "waterNote"),
    );
    const [r] = await db.select().from(P).where(eq(P.establishmentId, est));
    expect(r).toMatchObject({ responsibleName: "Chef", onSite: true, wasteNote: "Collecte du soir" });
  });

  it("actualités Google : le bouton et son adresse, le mode et ses jours restent ensemble", async () => {
    const S = schema.googlePostSettings;
    const read = async () => (await db.select().from(S).where(eq(S.establishmentId, est)))[0]!;
    const base: GooglePostSettingsInput = {
      enabled: false,
      scheduleMode: "per_week",
      weekdays: [2, 5],
      perWeek: 2,
      postTime: "10:00",
      leadHours: 48,
      srcMenu: false,
      srcEvents: false,
      srcHours: true,
      srcBestSellers: true,
      srcSeasonal: true,
      srcReviews: true,
      srcPhotos: true,
      reviewMinRating: 5,
      defaultCtaType: "",
      defaultCtaUrl: "",
      language: "fr",
    };
    const all = Object.keys(base);
    const sauf = (...k: string[]) => new Set(all.filter((x) => !k.includes(x)));
    await saveGooglePostSettings(A.ctx, est, base);
    await saveGooglePostSettings(A.ctx, est, { ...base, postTime: "11:30" }, undefined, undefined, sauf("postTime"));
    await saveGooglePostSettings(A.ctx, est, { ...base, srcPhotos: false }, undefined, undefined, sauf("srcPhotos"));
    expect(await read()).toMatchObject({ postTime: "11:30", srcPhotos: false });
    await saveGooglePostSettings(
      A.ctx,
      est,
      { ...base, scheduleMode: "weekdays", weekdays: [1] },
      undefined,
      undefined,
      sauf("scheduleMode", "weekdays"),
    );
    await saveGooglePostSettings(
      A.ctx,
      est,
      { ...base, defaultCtaType: "BOOK", defaultCtaUrl: "https://exemple.fr" },
      undefined,
      undefined,
      sauf("defaultCtaUrl"),
    );
    expect(await read()).toMatchObject({
      scheduleMode: "weekdays",
      weekdays: [1],
      postTime: "11:30",
      defaultCtaType: "BOOK",
      defaultCtaUrl: "https://exemple.fr",
    });
  });

  it("impôt sur les sociétés", async () => {
    const base = {
      companyId: company,
      reducedRateEligible: true,
      reducedRatePct: "15",
      reducedThreshold: "42500",
      normalRatePct: "25",
      sourceNote: "",
    };
    await saveCorporateTaxSettings(A.ctx, { ...base, reducedRateEligible: false });
    const r = await saveCorporateTaxSettings(
      A.ctx,
      { ...base, sourceNote: "Cabinet" },
      undefined,
      same("reducedRateEligible", "reducedRatePct", "reducedThreshold", "normalRatePct"),
    );
    expect(r).toMatchObject({ reducedRateEligible: false, normalRatePct: "25", sourceNote: "Cabinet" });
    expect(r).not.toHaveProperty("companyId");
  });

  it("trésorerie : régime et jour de TVA vont ensemble", async () => {
    await saveCashSettings(A.ctx, est, { vatRegime: "monthly", vatDueDay: "19", alertThreshold: "" });
    await saveCashSettings(
      A.ctx,
      est,
      { vatRegime: "", vatDueDay: "", alertThreshold: "5000" },
      undefined,
      same("vatRegime", "vatDueDay"),
    );
    expect(await getCashSettings(A.ctx, est)).toMatchObject({ vatRegime: "monthly", vatDueDay: 19 });
    expect(Number((await getCashSettings(A.ctx, est)).alertThreshold)).toBe(5000);
    await saveCashSettings(
      A.ctx,
      est,
      { vatRegime: "", vatDueDay: "", alertThreshold: "" },
      undefined,
      same("vatDueDay", "alertThreshold"),
    );
    expect(await getCashSettings(A.ctx, est)).toMatchObject({ vatRegime: null, vatDueDay: null });
  });

  it("congés", async () => {
    await saveLeaveSettings(A.ctx, { establishmentId: est, cpUnit: "ouvres", overtimeAsRest: false });
    await saveLeaveSettings(
      A.ctx,
      { establishmentId: est, cpUnit: "ouvrables", overtimeAsRest: true },
      undefined,
      same("cpUnit"),
    );
    expect(await getLeaveSettings(A.ctx, est)).toMatchObject({ cpUnit: "ouvres", overtimeAsRest: true });
    const [log] = await db
      .select({ after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "leave.settings")))
      .orderBy(schema.auditLog.createdAt)
      .offset(1);
    expect(log?.after).toEqual({ cpUnit: "ouvres", overtimeAsRest: true });
  });
});
