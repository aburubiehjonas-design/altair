import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { preparedTurn, quoteKey, seasonalMoments, templateDraft } from "@/lib/google-posts/rules";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { generateGooglePostDrafts } from "@/lib/services/marketing/google-posts-brouillons";
import { saveGooglePostSettings } from "@/lib/services/marketing/google-posts-reglages";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 106 : une année d'actualités préparées toutes seules répétait la même phrase et la même citation (C21-269, C21-270). */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const AVIS = [
  "Très bon accueil, la blanquette est un régal !",
  "Très bon accueil, la blanquette est un régal",
  "Excellent moment en famille, merci",
  "Le meilleur tartare du quartier",
];

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("Variées", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Variées SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

describe("Tour 106 : actualités préparées toute l'année", () => {
  it("chaque avis cité une fois, même écrit deux fois ; la phrase autour change", async () => {
    await db.insert(schema.reviews).values(
      AVIS.map((text, i) => ({
        organizationId: A.org.id,
        establishmentId: est,
        source: "google" as const,
        reviewedOn: "2026-11-25",
        rating: 5,
        text,
        fingerprint: `a${i}`,
        createdBy: A.userId,
      })),
    );
    const debut = new Date("2026-12-01T08:00:00Z");
    await saveGooglePostSettings(
      A.ctx,
      est,
      {
        enabled: true,
        scheduleMode: "per_week",
        weekdays: [],
        perWeek: 7,
        postTime: "10:00",
        leadHours: 24,
        srcMenu: false,
        srcEvents: false,
        srcHours: false,
        srcBestSellers: false,
        srcSeasonal: false,
        srcReviews: true,
        srcPhotos: false,
        reviewMinRating: 5,
        language: "fr",
      },
      debut,
    );
    for (let j = 0; j < 8; j++) await generateGooglePostDrafts(new Date(debut.getTime() + j * 86_400_000));
    const textes = (
      await db
        .select({ s: schema.googlePosts.summary })
        .from(schema.googlePosts)
        .where(eq(schema.googlePosts.establishmentId, est))
        .orderBy(asc(schema.googlePosts.scheduledFor))
    ).map((p) => p.s);
    expect(textes).toHaveLength(3);
    const citations = textes.map((t) => quoteKey(t.match(/« (.*?) »/)![1]!));
    expect(new Set(citations).size).toBe(3);
    expect(new Set(textes.map((t) => t.split("\n")[0])).size).toBe(3);
  });

  it("le tour suit le nombre d'avis et de fêtes déjà traités ; les autres sources gardent leur texte", () => {
    const used = new Set(["avis|1", "avis|2", "citation|x", "saison|noel", "photo|3"]);
    expect([preparedTurn("avis", used), preparedTurn("saison", used), preparedTurn("photo", used)]).toEqual([2, 1, 0]);
    // Sans table à réserver, le texte finit par « On vous attend » : pas deux fois la même phrase.
    const info = {
      name: "Le Bistrot",
      city: "Lyon",
      postalCode: "69002",
      style: "fast_food",
      keywords: [],
      today: "2026-12-24",
    };
    for (const moment of seasonalMoments("2026-12-24"))
      expect(templateDraft({ source: "saison", key: moment.code, moment }, info, 1).summary).not.toMatch(
        /attend[^]*attend/,
      );
    expect(quoteKey("Très BON  accueil !")).toBe(quoteKey("très bon accueil"));
  });
});
