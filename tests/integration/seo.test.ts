import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { getSeo, markListing, publicJsonLd, saveSeoProfile } from "@/lib/services/seo";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-30";
const ORIGIN = "https://altair.test";
const profile = (extra: Record<string, unknown> = {}) => ({ establishmentId: est, description: "", cuisines: "française, bistronomique", priceRange: "€€", phone: "01 23 45 67 89", email: "", website: "https://bistrot.fr", menuUrl: "", links: { instagram: "https://instagram.com/bistrot" }, keywords: "restaurant Lyon", ...extra });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Seo");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", addressLine: "3 quai Saint-Antoine", postalCode: "69002", city: "Lyon" })).id;
  await db.insert(schema.reservationServices).values({ organizationId: A.ctx.organizationId, establishmentId: est, name: "Dîner", weekdays: [2, 3, 4, 5, 6], firstTime: "19:00", lastTime: "21:30", durationMinutes: 120 });
});
afterAll(async () => { await pool.end(); });

describe("référencement", () => {
  it("fiche : droits, validation, reprise automatique des horaires", async () => {
    await expect(saveSeoProfile({ ...A.ctx, role: "viewer" }, profile())).rejects.toThrow(PermissionDeniedError);
    await expect(saveSeoProfile(B.ctx, profile())).rejects.toThrow(PermissionDeniedError);
    await expect(saveSeoProfile(A.ctx, profile({ website: "http://pas-securise.fr" }))).rejects.toThrow(/https/);
    await expect(saveSeoProfile(A.ctx, profile({ phone: "abc" }))).rejects.toThrow(/Téléphone/);
    await saveSeoProfile(A.ctx, profile());
    const g = await getSeo(A.ctx, est, TODAY, ORIGIN);
    expect(g.profile).toMatchObject({ phone: "+33123456789", cuisines: ["française", "bistronomique"] });
    expect(g.input.hours).toHaveLength(5);
    expect(g.jsonLd).toMatchObject({ name: "Le Bistrot", address: { addressLocality: "Lyon" }, telephone: "+33123456789" });
    expect(g.suggestions.description).toContain("à Lyon");
    expect(g.score.status).toBe("estimated");
    expect(Number(g.score.value)).toBeGreaterThan(0);
    expect(Number(g.score.value)).toBeLessThan(100);
  });

  it("annuaires : vérifié puis « à corriger » quand le téléphone change", async () => {
    await expect(markListing(A.ctx, { establishmentId: est, directory: "inconnu", status: "en_ligne" }, TODAY, ORIGIN)).rejects.toThrow(/Annuaire/);
    await markListing(A.ctx, { establishmentId: est, directory: "google", status: "en_ligne", url: "https://maps.google.com/x" }, TODAY, ORIGIN);
    expect((await getSeo(A.ctx, est, TODAY, ORIGIN)).listings.find((l) => l.directory === "google")).toMatchObject({ status: "en_ligne", stale: false });
    await saveSeoProfile(A.ctx, profile({ phone: "04 78 00 00 00" }));
    const g = await getSeo(A.ctx, est, TODAY, ORIGIN);
    expect(g.listings.find((l) => l.directory === "google")!.stale).toBe(true);
    expect(g.checks.find((c) => c.code === "consistent")!.ok).toBe(false);
    await markListing(A.ctx, { establishmentId: est, directory: "google", status: "en_ligne" }, TODAY, ORIGIN);
    expect((await getSeo(A.ctx, est, TODAY, ORIGIN)).listings.find((l) => l.directory === "google")!.stale).toBe(false);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "seo.listing.check")));
    expect(audit).toHaveLength(2);
  });

  it("balisage public et isolement", async () => {
    const ld = await publicJsonLd(est, A.ctx.organizationId, `${ORIGIN}/reserver/abc`);
    expect(ld).toMatchObject({ "@type": "Restaurant", acceptsReservations: true });
    expect(await publicJsonLd(est, B.ctx.organizationId, "x")).toBeNull();
    await expect(getSeo(B.ctx, est, TODAY, ORIGIN)).rejects.toThrow(PermissionDeniedError);
  });
});
