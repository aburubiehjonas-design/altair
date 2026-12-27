import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveSeoProfile } from "@/lib/services/marketing/seo";
import { getKeywordPlan, setChosenKeyword } from "@/lib/services/marketing/keywords";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-20";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MotsCles");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Lion SAS" });
  est = (
    await createEstablishment(A.ctx, {
      companyId: co.id,
      name: "Le Lion",
      addressLine: "3 rue Oberkampf",
      postalCode: "75011",
      city: "Paris",
    })
  ).id;
  await saveSeoProfile(A.ctx, {
    establishmentId: est,
    description: "Trattoria à Paris 11e.",
    cuisines: "italienne",
    priceRange: "€€",
    phone: "",
    email: "",
    website: "",
    menuUrl: "",
    links: {},
    keywords: "",
  });
  await db.insert(schema.recipes).values([
    { organizationId: A.ctx.organizationId, name: "Tiramisu", course: "dessert", createdBy: A.userId },
    { organizationId: A.ctx.organizationId, name: "Fond brun", course: "preparation", createdBy: A.userId },
  ]);
  const review = (n: number, text: string, rating = 5) => ({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    source: "google",
    reviewedOn: `2026-12-1${n}`,
    rating,
    text,
    createdBy: A.userId,
    fingerprint: `avis-${n}`,
  });
  await db
    .insert(schema.reviews)
    .values([
      review(1, "Le tiramisu est incroyable, belle terrasse"),
      review(2, "Tiramisu parfait, terrasse agréable"),
      review(3, "Bof", 2),
    ]);
});
afterAll(async () => {
  await pool.end();
});

describe("Mots-clés (v0.677)", () => {
  it("construit le plan à partir des vraies données et calcule le score", async () => {
    const k = await getKeywordPlan(A.ctx, est, TODAY, null);
    const words = k.plan.keywords.map((x) => x.keyword);
    expect(words).toEqual(expect.arrayContaining(["restaurant paris 11e", "tiramisu paris 11e", "terrasse paris 11e"]));
    expect(words.some((w) => w.includes("fond brun"))).toBe(false);
    expect(k.googleLinked).toBe(false);
    expect(k.views.value).toBeNull();
    // 3 avis récents, aucun répondu : la partie « avis » compte 0 sur 20.
    expect(k.score.parts.find((p) => p.code === "avis")).toMatchObject({ earned: 0, total: 20 });
    expect(k.scoreFigure.key).toBe("seo.local_score");
  });

  it("une actualité prévue plus tard ne compte pas dans l'activité des 28 derniers jours", async () => {
    const post = (day: string) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "manuel",
      generator: "humain",
      topicType: "STANDARD",
      summary: "Notre terrasse vous attend.",
      publicToken: `jeton-${day}`,
      scheduledFor: new Date(`${day}T09:00:00Z`),
      status: "planifie",
      createdBy: A.userId,
    });
    const activity = async () =>
      (await getKeywordPlan(A.ctx, est, TODAY, null)).score.parts.find((p) => p.code === "activite")!.earned;
    await db.insert(schema.googlePosts).values([post("2027-01-05"), post("2027-01-12")]);
    expect(await activity()).toBe(0);
    await db.insert(schema.googlePosts).values(post("2026-12-20"));
    expect(await activity()).toBeGreaterThan(0);
    // Publiée puis retirée de Google : elle n'est plus sur la fiche.
    await db
      .update(schema.googlePosts)
      .set({ status: "publie", googleState: "DELETED" })
      .where(eq(schema.googlePosts.publicToken, "jeton-2026-12-20"));
    expect(await activity()).toBe(0);
  });

  it("fiche Google reliée mais pas encore lue : jamais dite « non reliée »", async () => {
    const IC = schema.integrationConnections;
    await db.insert(IC).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: { locationName: "accounts/1/locations/1", insightsError: "Google est indisponible." },
    });
    const k = await getKeywordPlan(A.ctx, est, TODAY, null);
    expect(k).toMatchObject({ googleLinked: true, googlePending: { error: "Google est indisponible." } });
    expect(k.views.value).toBeNull();
    await db.delete(IC).where(eq(IC.establishmentId, est));
    expect(await getKeywordPlan(A.ctx, est, TODAY, null)).toMatchObject({ googleLinked: false, googlePending: null });
  });

  it("ajoute et retire un mot-clé choisi, audité, 15 au plus", async () => {
    expect(await setChosenKeyword(A.ctx, { establishmentId: est, keyword: "  Brunch  Paris 11e ", on: true })).toEqual([
      "brunch paris 11e",
    ]);
    const k = await getKeywordPlan(A.ctx, est, TODAY, null);
    expect(k.plan.keywords[0]).toMatchObject({ keyword: "brunch paris 11e", chosen: true });
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "seo.keyword.add")),
      );
    expect(logs).toHaveLength(1);
    for (let n = 0; n < 14; n++) await setChosenKeyword(A.ctx, { establishmentId: est, keyword: `mot ${n}`, on: true });
    await expect(setChosenKeyword(A.ctx, { establishmentId: est, keyword: "de trop", on: true })).rejects.toThrow(
      /15 mots-clés au plus/,
    );
    expect(
      await setChosenKeyword(A.ctx, { establishmentId: est, keyword: "BRUNCH paris 11e", on: false }),
    ).toHaveLength(14);
  });

  it("retire un mot-clé court accepté par la fiche, et compte 30 jours d'avis (tour 70)", async () => {
    const P = schema.seoProfiles;
    const [was] = await db.select({ k: P.keywords }).from(P).where(eq(P.establishmentId, est));
    await db
      .update(P)
      .set({ keywords: ["bo", "pizza"] })
      .where(eq(P.establishmentId, est));
    expect(await setChosenKeyword(A.ctx, { establishmentId: est, keyword: "bo", on: false })).toEqual(["pizza"]);
    await db.update(P).set({ keywords: was!.k }).where(eq(P.establishmentId, est));

    const reviews = async (today: string) =>
      (await getKeywordPlan(A.ctx, est, today, null)).score.parts.some((p) => p.code === "avis");
    // Dernier avis le 13 décembre : le 11 janvier est le 30e jour, le 12 le 31e.
    expect(await reviews("2027-01-11")).toBe(true);
    expect(await reviews("2027-01-12")).toBe(false);
  });

  it("site en http repris de Google : non touché, il n'empêche pas d'enregistrer le reste de la fiche (tour 70)", async () => {
    const P = schema.seoProfiles;
    await db.update(P).set({ website: "http://lelion.example" }).where(eq(P.establishmentId, est));
    const form = {
      establishmentId: est,
      description: "Trattoria à Paris 11e.",
      cuisines: "italienne",
      priceRange: "€€€",
      phone: "",
      email: "",
      website: "http://lelion.example",
      menuUrl: "",
      links: {},
      keywords: "pizza",
    };
    await expect(saveSeoProfile(A.ctx, form)).rejects.toThrow();
    const row = await saveSeoProfile(A.ctx, form, undefined, [], new Set(["website"]));
    expect(row).toMatchObject({ priceRange: "€€€", website: "http://lelion.example" });
  });

  it("refuse un lecteur, une autre organisation et un mot-clé vide", async () => {
    await expect(
      setChosenKeyword({ ...A.ctx, role: "viewer" }, { establishmentId: est, keyword: "x y z", on: true }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(setChosenKeyword(B.ctx, { establishmentId: est, keyword: "x y z", on: true })).rejects.toThrow();
    await expect(getKeywordPlan(B.ctx, est, TODAY, null)).rejects.toThrow();
    await expect(setChosenKeyword(A.ctx, { establishmentId: est, keyword: " a ", on: true })).rejects.toThrow(/3 à 60/);
  });
});
