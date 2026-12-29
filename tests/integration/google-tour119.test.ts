import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { generateGooglePostDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import { saveGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { gatherCommonFacts, LISTING_CLOSED, noLongerTrue, noVisitOn } from "@/lib/services/marketing/post-facts";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 119 : fiche marquée fermée sur Google, les textes préparés seuls invitaient encore à venir (C21-282). */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, autre: string;
const G = schema.googlePosts,
  DEBUT = new Date("2026-12-01T08:00:00Z");

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Fiche fermée", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Fiche fermée SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lille" })).id;
  autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Cantine", city: "Lille" })).id;
  for (const e of [est, autre]) {
    await db.insert(schema.reviews).values({
      organizationId: A.org.id,
      establishmentId: e,
      source: "google" as const,
      reviewedOn: "2026-11-28",
      rating: 5,
      text: "Très bon accueil, la blanquette est un régal !",
      fingerprint: `avis-${e}`,
      createdBy: A.userId,
    });
    await saveGooglePostSettings(
      A.ctx,
      e,
      {
        enabled: true,
        scheduleMode: "per_week",
        weekdays: [],
        perWeek: 7,
        postTime: "10:00",
        leadHours: 24,
        srcMenu: true,
        srcEvents: true,
        srcHours: true,
        srcBestSellers: true,
        srcSeasonal: true,
        srcReviews: true,
        srcPhotos: true,
        reviewMinRating: 5,
        language: "fr",
      },
      DEBUT,
    );
  }
});
beforeEach(async () => {
  await db.delete(G);
  await db.delete(schema.integrationConnections);
  await db.update(schema.googlePostSettings).set({ lastGeneratedAt: null });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

/** État « ouvert » ou « fermé » lu sur la fiche Google reliée. */
const fiche = (openStatus: string) =>
  db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    establishmentId: est,
    provider: "google_business",
    status: "connected",
    publicConfig: { insights: { info: { openStatus } } },
  });
const prepares = async (e: string) => (await db.select({ id: G.id }).from(G).where(eq(G.establishmentId, e))).length;
const relire = (source: string) =>
  noLongerTrue(
    {
      organizationId: A.org.id,
      establishmentId: est,
      source,
      sourceKey: "noel",
      mediaIds: [],
      day: "2026-12-02",
      announced: { text: "Une belle table vous attend.", preparedOn: "2026-12-01" },
    },
    db,
  );
const faits = () =>
  gatherCommonFacts(
    A.ctx,
    {
      organizationId: A.org.id,
      establishmentId: est,
      srcMenu: true,
      srcEvents: true,
      srcHours: true,
      srcBestSellers: true,
      srcSeasonal: true,
      srcReviews: true,
      reviewMinRating: 5,
    },
    "2026-12-02",
    DEBUT,
    db,
    new Set(),
  );

describe("Tour 119 : fiche marquée fermée sur Google", () => {
  it.each(["CLOSED_TEMPORARILY", "CLOSED_PERMANENTLY"])("%s : rien n'est préparé, rien ne part seul", async (etat) => {
    await fiche(etat);
    await generateGooglePostDrafts(DEBUT);
    expect(await prepares(est)).toBe(0);
    // L'autre restaurant du groupe, ouvert, continue.
    expect(await prepares(autre)).toBeGreaterThan(0);
    expect(await faits()).toEqual([]);
    expect(await noVisitOn(A.org.id, est, "2026-12-02", db)).toBe(true);
    for (const s of ["saison", "photo", "meilleures_ventes", "avis"]) expect(await relire(s)).toBe(LISTING_CLOSED);
  });

  it("fermé temporairement : l'annonce de la fermeture elle-même n'est pas retenue pour cette raison", async () => {
    await fiche("CLOSED_TEMPORARILY");
    expect(await relire("horaires")).not.toBe(LISTING_CLOSED);
  });
  it("fermé définitivement : même cette annonce attend une personne", async () => {
    await fiche("CLOSED_PERMANENTLY");
    expect(await relire("horaires")).toBe(LISTING_CLOSED);
  });
  it("ouvert : les textes se préparent et partent comme avant", async () => {
    await fiche("OPEN");
    await generateGooglePostDrafts(DEBUT);
    expect(await prepares(est)).toBeGreaterThan(0);
    expect(await noVisitOn(A.org.id, est, "2026-12-02", db)).toBe(false);
    expect(await relire("photo")).toBeNull();
  });
});
