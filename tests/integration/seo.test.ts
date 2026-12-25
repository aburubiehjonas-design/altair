import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getSeo, markListing, publicJsonLd, saveSeoProfile } from "@/lib/services/marketing/seo";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-30";
const ORIGIN = "https://altair.test";
const profile = (extra: Record<string, unknown> = {}) => ({
  establishmentId: est,
  description: "",
  cuisines: "française, bistronomique",
  priceRange: "€€",
  phone: "01 23 45 67 89",
  email: "",
  website: "https://bistrot.fr",
  menuUrl: "",
  links: { instagram: "https://instagram.com/bistrot" },
  keywords: "restaurant Lyon",
  ...extra,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Seo");
  B = await makeTenant("Autre");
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
  await db.insert(schema.reservationServices).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    name: "Dîner",
    weekdays: [2, 3, 4, 5, 6],
    firstTime: "19:00",
    lastTime: "21:30",
    durationMinutes: 120,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("référencement", () => {
  it("fiche : droits, validation, reprise automatique des horaires", async () => {
    await expect(saveSeoProfile({ ...A.ctx, role: "viewer" }, profile())).rejects.toThrow(PermissionDeniedError);
    await expect(saveSeoProfile(B.ctx, profile())).rejects.toThrow(PermissionDeniedError);
    await expect(saveSeoProfile(A.ctx, profile({ website: "http://pas-securise.fr" }))).rejects.toThrow(/https/);
    await expect(saveSeoProfile(A.ctx, profile({ phone: "abc" }))).rejects.toThrow(/téléphone/);
    await saveSeoProfile(A.ctx, profile());
    const g = await getSeo(A.ctx, est, TODAY, ORIGIN);
    expect(g.profile).toMatchObject({ phone: "+33123456789", cuisines: ["française", "bistronomique"] });
    expect(g.input.hours).toHaveLength(5);
    expect(g.jsonLd).toMatchObject({
      name: "Le Bistrot",
      address: { addressLocality: "Lyon" },
      telephone: "+33123456789",
    });
    expect(g.suggestions.description).toContain("à Lyon");
    expect(g.score.status).toBe("estimated");
    expect(Number(g.score.value)).toBeGreaterThan(0);
    expect(Number(g.score.value)).toBeLessThan(100);
  });

  it("deux personnes sur la fiche : un champ non touché garde ce que l'autre vient d'enregistrer", async () => {
    // Un collègue ajoute un mot-clé et un lien pendant que ce formulaire est ouvert ; ici, seul l'e-mail change.
    await saveSeoProfile(
      A.ctx,
      profile({
        keywords: "restaurant Lyon, bistrot quai",
        links: { instagram: "https://instagram.com/bistrot", facebook: "https://facebook.com/bistrot" },
      }),
    );
    await saveSeoProfile(
      A.ctx,
      profile({ email: "salle@exemple.fr", links: { instagram: "https://instagram.com/nouveau" } }),
      undefined,
      [],
      new Set(["keywords", "link_facebook", "cuisines"]),
    );
    expect((await getSeo(A.ctx, est, TODAY, ORIGIN)).profile).toMatchObject({
      email: "salle@exemple.fr",
      keywords: ["restaurant Lyon", "bistrot quai"],
      links: { instagram: "https://instagram.com/nouveau", facebook: "https://facebook.com/bistrot" },
    });
    await saveSeoProfile(A.ctx, profile());
  });

  it("annuaires : vérifié puis « à corriger » quand le téléphone change", async () => {
    await expect(
      markListing(A.ctx, { establishmentId: est, directory: "inconnu", status: "en_ligne" }, TODAY, ORIGIN),
    ).rejects.toThrow(/Annuaire/);
    await markListing(
      A.ctx,
      { establishmentId: est, directory: "google", status: "en_ligne", url: "https://maps.google.com/x" },
      TODAY,
      ORIGIN,
    );
    expect((await getSeo(A.ctx, est, TODAY, ORIGIN)).listings.find((l) => l.directory === "google")).toMatchObject({
      status: "en_ligne",
      stale: false,
    });
    await saveSeoProfile(A.ctx, profile({ phone: "04 78 00 00 00" }));
    const g = await getSeo(A.ctx, est, TODAY, ORIGIN);
    expect(g.listings.find((l) => l.directory === "google")!.stale).toBe(true);
    expect(g.checks.find((c) => c.code === "consistent")!.ok).toBe(false);
    await markListing(A.ctx, { establishmentId: est, directory: "google", status: "en_ligne" }, TODAY, ORIGIN);
    expect((await getSeo(A.ctx, est, TODAY, ORIGIN)).listings.find((l) => l.directory === "google")!.stale).toBe(false);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "seo.listing.check")),
      );
    expect(audit).toHaveLength(2);
  });

  it("balisage public et isolement", async () => {
    const ld = await publicJsonLd(est, A.ctx.organizationId, `${ORIGIN}/reserver/abc`);
    expect(ld).toMatchObject({ "@type": "Restaurant", acceptsReservations: true });
    expect(await publicJsonLd(est, B.ctx.organizationId, "x")).toBeNull();
    await expect(getSeo(B.ctx, est, TODAY, ORIGIN)).rejects.toThrow(PermissionDeniedError);
  });

  it("catalogue : statut détecté automatiquement, non concerné, score", async () => {
    // Lien Instagram de la fiche + avis Tripadvisor importé + lien TheFork du bouton Réserver : détectés sans saisie.
    await db.insert(schema.reviews).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "tripadvisor",
      createdBy: A.ctx.userId,
      reviewedOn: "2026-11-20",
      rating: 5,
      fingerprint: "seo-ta",
    });
    await db.insert(schema.bookingChannels).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      theforkUrl: "https://www.thefork.fr/restaurant/bistrot",
    });
    let g = await getSeo(A.ctx, est, TODAY, ORIGIN);
    const st = (c: string) => g.directories.find((x) => x.def.code === c)!;
    expect(g.directories.length).toBeGreaterThanOrEqual(30);
    expect(st("instagram")).toMatchObject({ state: "a_jour_detecte", url: "https://instagram.com/bistrot" });
    expect(st("tripadvisor").state).toBe("a_jour_detecte");
    expect(st("thefork")).toMatchObject({ state: "a_jour_detecte", url: "https://www.thefork.fr/restaurant/bistrot" });
    expect(st("google").state).toBe("inscrit");
    expect(st("yelp").state).toBe("a_faire");
    expect(g.checks.find((c) => c.code === "directories")!.ok).toBe(true);
    await markListing(A.ctx, { establishmentId: est, directory: "ubereats", status: "non_concerne" }, TODAY, ORIGIN);
    await markListing(A.ctx, { establishmentId: est, directory: "tripadvisor", status: "absent" }, TODAY, ORIGIN);
    g = await getSeo(A.ctx, est, TODAY, ORIGIN);
    expect(st("ubereats").state).toBe("non_concerne");
    expect(st("tripadvisor").state).toBe("a_faire");
    await expect(
      markListing(A.ctx, { establishmentId: est, directory: "yelp", status: "supprime" }, TODAY, ORIGIN),
    ).rejects.toThrow(/État/);
    await expect(
      markListing(
        { ...A.ctx, role: "viewer" },
        { establishmentId: est, directory: "yelp", status: "en_ligne" },
        TODAY,
        ORIGIN,
      ),
    ).rejects.toThrow(PermissionDeniedError);
  });
});
