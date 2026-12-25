import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { emptyWeek } from "@/lib/google/fiche-edit";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getSeo, publicJsonLd, saveSeoProfile } from "@/lib/services/marketing/seo";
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

  it("page publique et réservation : les vrais horaires de la fiche Google, pas ceux déduits des services", async () => {
    const IC = schema.integrationConnections;
    const week = { ...emptyWeek(), SATURDAY: [{ open: "18:30", close: "23:00" }] };
    await db.insert(IC).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: {
        locationName: "accounts/1/locations/10",
        insights: { info: { week, reviewUri: "https://g.test/avis" } },
      },
    });
    const sat = async () => (await publicRestaurantPage("le-bistrot-lyon"))!.hours!.SATURDAY;
    expect(await sat()).toEqual([{ open: "18:30", close: "23:00" }]);
    const ld = await publicJsonLd(est, A.ctx.organizationId, `${ORIGIN}/reserver/abc`);
    expect(ld!.openingHoursSpecification).toHaveLength(1);
    const seo = await getSeo(A.ctx, est, TODAY, ORIGIN);
    expect(seo).toMatchObject({
      hoursFromGoogle: true,
      input: { hours: [{ day: 6, opens: "18:30", closes: "23:00" }] },
    });
    // Le lien « laisser un avis » de la fiche reliée compte, sans le recopier à la main (C04-085).
    expect(seo.checks.find((c) => c.code === "review_link")!.ok).toBe(true);
    // Jour férié et fermeture temporaire saisis sur Google : la page publique et la réservation suivent (tour 30).
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const info = { week, openStatus: "OPEN", specialDays: [{ date: tomorrow, closed: true, open: "", close: "" }] };
    const google = (over: object) =>
      db
        .update(IC)
        .set({ publicConfig: { locationName: "accounts/1/locations/10", insights: { info: { ...info, ...over } } } })
        .where(eq(IC.establishmentId, est));
    const reserver = () => publicJsonLd(est, A.ctx.organizationId, `${ORIGIN}/reserver/abc`);
    await google({});
    expect((await publicRestaurantPage("le-bistrot-lyon"))!.specialDays).toEqual([{ date: tomorrow, slots: [] }]);
    expect((await reserver())!.specialOpeningHoursSpecification).toHaveLength(1);
    await google({ openStatus: "CLOSED_TEMPORARILY" });
    expect((await publicRestaurantPage("le-bistrot-lyon"))!.closed).toBe("temporaire");
    expect(await reserver()).not.toHaveProperty("openingHoursSpecification");
    // Fiche déliée : retour aux services.
    await db.update(IC).set({ status: "disabled" }).where(eq(IC.establishmentId, est));
    expect(await sat()).toEqual([{ open: "19:00", close: "23:30" }]);
    await db.delete(IC).where(eq(IC.establishmentId, est));
  });

  it("téléphone, site et description absents d'ALTAIR : repris de la fiche Google, sans fausser les vérifications", async () => {
    const IC = schema.integrationConnections,
      SP = schema.seoProfiles;
    const [saved] = await db.select().from(SP).where(eq(SP.establishmentId, est));
    await db.update(SP).set({ phone: null, website: null, description: null }).where(eq(SP.establishmentId, est));
    await checkListing(A.ctx, { establishmentId: est, directory: "tripadvisor", mismatches: [] }, TODAY, ORIGIN);
    const nap = async () => {
      const seo = await getSeo(A.ctx, est, TODAY, ORIGIN);
      return { ...seo, trip: seo.listings.find((l) => l.directory === "tripadvisor")!.stale };
    };
    expect(await nap()).toMatchObject({ trip: false, input: { phone: null, website: null } });
    await db.insert(IC).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: {
        locationName: "accounts/1/locations/10",
        insights: {
          info: { phone: "04 78 11 22 33", website: "https://bistrot.fr/", description: "Bistrot de quai." },
        },
      },
    });
    // La vérification déjà faite reste valable ; les infos à copier dans les annuaires sont remplies.
    expect(await nap()).toMatchObject({
      trip: false,
      input: { phone: "+33478112233", website: "https://bistrot.fr/", description: "Bistrot de quai." },
    });
    const ld = await publicJsonLd(est, A.ctx.organizationId, `${ORIGIN}/reserver/abc`);
    expect(ld).toMatchObject({
      telephone: "+33478112233",
      url: "https://bistrot.fr/",
      description: "Bistrot de quai.",
    });
    expect(await publicRestaurantPage("le-bistrot-lyon")).toMatchObject({
      phone: "+33478112233",
      website: "https://bistrot.fr/",
    });
    // Une information saisie dans ALTAIR n'est jamais remplacée.
    await db.update(SP).set({ phone: "+33478000000" }).where(eq(SP.establishmentId, est));
    expect(await nap()).toMatchObject({ trip: true, input: { phone: "+33478000000" } });
    await db.delete(IC).where(eq(IC.establishmentId, est));
    await db
      .update(SP)
      .set({ phone: saved!.phone, website: saved!.website, description: saved!.description })
      .where(eq(SP.establishmentId, est));
  });

  it("deux restaurants du même nom mis en ligne au même instant : deux adresses, aucune erreur", async () => {
    const ids: { ctx: typeof A.ctx; id: string }[] = [];
    for (const t of [A, B]) {
      const co = await createCompany(t.ctx, { legalName: "Jumeau SAS" });
      const e = await createEstablishment(t.ctx, { companyId: co.id, name: "Le Jumeau", city: "Lyon" });
      ids.push({ ctx: t.ctx, id: e.id });
    }
    const rows = await Promise.all(
      [...ids, ids[0]!].map((x) => setPublicPage(x.ctx, { establishmentId: x.id, enabled: true })),
    );
    expect(new Set(rows.map((r) => r.publicSlug))).toEqual(new Set(["le-jumeau-lyon", "le-jumeau-lyon-2"]));
  });

  it("actualité prévue dans un mois : la tâche « publier cette semaine » reste", async () => {
    const post = (scheduledFor: string) =>
      db.insert(schema.googlePosts).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "manuel",
        generator: "modele",
        publicToken: `jeton-${scheduledFor}`,
        summary: "Menu de saison",
        status: "planifie",
        scheduledFor: new Date(scheduledFor),
      });
    const has = async () => (await getVisibility(A.ctx, est, TODAY, ORIGIN)).tasks.some((t) => t.code === "post");
    await post("2027-01-12T10:00:00Z");
    expect(await has()).toBe(true);
    await post("2026-12-14T10:00:00Z");
    expect(await has()).toBe(false);
    await db.delete(schema.googlePosts).where(eq(schema.googlePosts.establishmentId, est));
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
