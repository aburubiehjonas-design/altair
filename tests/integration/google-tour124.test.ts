import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { forgetSyncedReviews } from "@/lib/services/marketing/google-review-cleanup";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 124 : « Déconnecter Google » retire les avis, mais leurs phrases restaient dans les actualités jamais envoyées (C21-289). */
const NOW = new Date("2026-12-07T09:00:00Z");
const G = schema.googlePosts,
  S = schema.socialPosts,
  V = schema.reviews;
const PHRASE = "Accueil chaleureux et cuisine excellente";
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe fictif", "owner", ["marketing"]);
  B = await makeTenant("Voisin", "owner", ["marketing"]);
});
afterAll(() => pool.end());

async function restaurant(t: typeof A) {
  const co = await createCompany(t.ctx, { legalName: "Fictif SAS" });
  const establishmentId = (await createEstablishment(t.ctx, { companyId: co.id, name: "Le Fictif" })).id;
  const cle = { organizationId: t.org.id, establishmentId };
  const avis = async (google: boolean) => {
    const externalId = google ? randomUUID() : null;
    const [r] = await db
      .insert(V)
      .values({
        ...cle,
        source: "google",
        reviewedOn: "2026-12-05",
        rating: 5,
        text: PHRASE,
        externalId,
        fingerprint: google ? `google:${externalId}` : randomUUID(),
        createdBy: t.userId,
      })
      .returning({ id: V.id });
    return r!.id;
  };
  const actu = (status: string, key: string | null, plus: Partial<typeof G.$inferInsert> = {}) =>
    db.insert(G).values({
      ...cle,
      source: "avis",
      sourceKey: key,
      generator: "modele",
      summary: `« ${PHRASE} » ${status}`,
      publicToken: randomUUID(),
      scheduledFor: NOW,
      status,
      ...plus,
    });
  const social = (status: string, key: string) =>
    db.insert(S).values({
      ...cle,
      publicToken: randomUUID(),
      source: "avis",
      sourceKey: key,
      networks: ["facebook"],
      caption: `« ${PHRASE} »`,
      scheduledAt: NOW,
      status,
    });
  return { avis, actu, social };
}

it("les phrases d'un avis retiré disparaissent des actualités jamais envoyées, le reste ne bouge pas", async () => {
  const a = await restaurant(A),
    b = await restaurant(B);
  const [r1, r2, r3, r4, r5] = [
    await a.avis(true),
    await a.avis(true),
    await a.avis(true),
    await a.avis(true),
    await a.avis(true),
  ];
  const aLaMain = await a.avis(false);
  await a.actu("annule", r1);
  await a.actu("brouillon", null, { facts: { source: "avis", key: r2, rating: 5, excerpt: PHRASE } });
  await a.actu("publie", r3, { publishedAt: NOW, googleName: "accounts/1/locations/1/localPosts/1" });
  await a.actu("echec", r4, { attempts: 2 }); // peut-être en ligne : gardée
  await a.actu("annule", aLaMain); // avis saisi à la main : il reste, son actualité aussi
  await a.actu("annule", null, { source: "manuel" });
  await a.social("annule", r1);
  await a.social("planifie", r5); // reste, retenue au moment de partir
  await b.actu("annule", await b.avis(true)); // autre compte
  await db.transaction((tx) => forgetSyncedReviews(tx, A.org.id, null, NOW));

  const actus = await db.select({ s: G.status, src: G.source }).from(G).where(eq(G.organizationId, A.org.id));
  expect(actus.map((x) => `${x.src} ${x.s}`).sort()).toEqual([
    "avis annule",
    "avis echec",
    "avis publie",
    "manuel annule",
  ]);
  const soc = await db.select({ s: S.status }).from(S).where(eq(S.organizationId, A.org.id));
  expect(soc).toEqual([{ s: "planifie" }]);
  expect((await db.select({ id: V.id }).from(V).where(eq(V.organizationId, A.org.id))).map((x) => x.id)).toEqual([
    aLaMain,
  ]);
  expect(await db.$count(G, eq(G.organizationId, B.org.id))).toBe(1);
});
