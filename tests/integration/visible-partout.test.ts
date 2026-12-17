import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveSeoProfile } from "@/lib/services/marketing/seo";
import {
  checkListing,
  getVisibility,
  markWeeklyTask,
  publicRestaurantPage,
  publishedRestaurantSlugs,
  setPublicPage,
} from "@/lib/services/marketing/visibility";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const TODAY = "2026-12-13";
const ORIGIN = "https://altair.test";
const profile = (establishmentId: string, extra: Record<string, unknown> = {}) => ({
  establishmentId,
  description: "Bistrot à Lyon.",
  cuisines: "française",
  priceRange: "€€",
  phone: "04 78 00 00 00",
  email: "",
  website: "",
  menuUrl: "",
  links: { instagram: "https://instagram.com/bistrot" },
  keywords: "",
  ...extra,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Partout");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Le Bistrot",
      addressLine: "3 quai Saint-Antoine",
      postalCode: "69002",
      city: "Lyon",
    })
  ).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (
    await createEstablishment(B.ctx, {
      companyId: coB.id,
      name: "Le Bistrot",
      addressLine: "1 rue",
      postalCode: "69001",
      city: "Lyon",
    })
  ).id;
  await db.insert(schema.reservationServices).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    name: "Dîner",
    weekdays: [2, 3, 4, 5, 6],
    firstTime: "19:00",
    lastTime: "21:30",
    durationMinutes: 120,
  });
  await saveSeoProfile(A.ctx, profile(est));
  await db.insert(schema.seoListings).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    directory: "tripadvisor",
    status: "en_ligne",
    url: "https://www.tripadvisor.fr/x",
    napHash: "ancien",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Visible partout", () => {
  it("autres sites : à vérifier, puis à corriger, puis identique", async () => {
    let v = await getVisibility(A.ctx, est, TODAY, ORIGIN);
    expect(v.google).toMatchObject({ linked: false, fields: null });
    expect(v.reference).toMatchObject({
      name: "Le Bistrot",
      address: "3 quai Saint-Antoine, 69002 Lyon",
      phone: "+33478000000",
    });
    expect(v.sites.find((s) => s.code === "tripadvisor")!.check).toBe("a_verifier");
    await expect(
      checkListing(
        { ...A.ctx, role: "viewer" },
        { establishmentId: est, directory: "tripadvisor", mismatches: [] },
        TODAY,
        ORIGIN,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      checkListing(B.ctx, { establishmentId: est, directory: "tripadvisor", mismatches: [] }, TODAY, ORIGIN),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      checkListing(A.ctx, { establishmentId: est, directory: "tripadvisor", mismatches: ["couleur"] }, TODAY, ORIGIN),
    ).rejects.toThrow();
    await checkListing(
      A.ctx,
      { establishmentId: est, directory: "tripadvisor", mismatches: ["hours", "phone"] },
      TODAY,
      ORIGIN,
    );
    v = await getVisibility(A.ctx, est, TODAY, ORIGIN);
    expect(v.sites[0]).toMatchObject({ code: "tripadvisor", check: "a_corriger", mismatches: ["hours", "phone"] });
    expect(v.tasks.map((t) => t.code)).toContain("coherence");
    await checkListing(A.ctx, { establishmentId: est, directory: "tripadvisor", mismatches: [] }, TODAY, ORIGIN);
    expect((await getVisibility(A.ctx, est, TODAY, ORIGIN)).sites.find((s) => s.code === "tripadvisor")!.check).toBe(
      "ok",
    );
    // Horaires changés : la fiche repasse « à vérifier ».
    await db.insert(schema.reservationServices).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      name: "Déjeuner",
      weekdays: [7],
      firstTime: "12:00",
      lastTime: "13:30",
      durationMinutes: 90,
    });
    expect((await getVisibility(A.ctx, est, TODAY, ORIGIN)).sites.find((s) => s.code === "tripadvisor")!.check).toBe(
      "a_verifier",
    );
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "seo.listing.nap_check"),
        ),
      );
    expect(audit).toHaveLength(2);
  });

  it("page publique : adresse unique entre restaurants, retirée = introuvable", async () => {
    await expect(setPublicPage({ ...A.ctx, role: "viewer" }, { establishmentId: est, enabled: true })).rejects.toThrow(
      PermissionDeniedError,
    );
    const a = await setPublicPage(A.ctx, { establishmentId: est, enabled: true });
    expect(a.publicSlug).toBe("le-bistrot-lyon");
    const b = await setPublicPage(B.ctx, { establishmentId: estB, enabled: true });
    expect(b.publicSlug).toBe("le-bistrot-lyon-2");
    const page = await publicRestaurantPage("le-bistrot-lyon");
    expect(page).toMatchObject({
      name: "Le Bistrot",
      city: "Lyon",
      phone: "+33478000000",
      cuisines: ["française"],
      bookingToken: null,
      menuUrl: null,
    });
    expect(page!.hours!.SUNDAY).toEqual([{ open: "12:00", close: "15:00" }]);
    expect(page!.links).toEqual([["instagram", "https://instagram.com/bistrot"]]);
    expect((await publishedRestaurantSlugs()).map((r) => r.slug).sort()).toEqual([
      "le-bistrot-lyon",
      "le-bistrot-lyon-2",
    ]);
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, B.ctx.organizationId));
    expect(await publicRestaurantPage("le-bistrot-lyon-2")).toBeNull();
    await setPublicPage(A.ctx, { establishmentId: est, enabled: false });
    expect(await publicRestaurantPage("le-bistrot-lyon")).toBeNull();
    expect(await publicRestaurantPage("../x")).toBeNull();
    // Remise en ligne : même adresse.
    expect((await setPublicPage(A.ctx, { establishmentId: est, enabled: true })).publicSlug).toBe("le-bistrot-lyon");
  });

  it("à faire de la semaine : « Fait » range la tâche jusqu'à la semaine suivante", async () => {
    let v = await getVisibility(A.ctx, est, TODAY, ORIGIN);
    expect(v.week).toBe("2026-W50");
    expect(v.tasks.find((t) => t.code === "post")).toMatchObject({ done: false });
    await markWeeklyTask(A.ctx, { establishmentId: est, code: "post", done: true }, TODAY);
    v = await getVisibility(A.ctx, est, TODAY, ORIGIN);
    expect(v.tasks.find((t) => t.code === "post")!.done).toBe(true);
    expect((await getVisibility(A.ctx, est, "2026-12-14", ORIGIN)).tasks.find((t) => t.code === "post")!.done).toBe(
      false,
    );
    await markWeeklyTask(A.ctx, { establishmentId: est, code: "post", done: false }, TODAY);
    expect((await getVisibility(A.ctx, est, TODAY, ORIGIN)).tasks.find((t) => t.code === "post")!.done).toBe(false);
  });
});
