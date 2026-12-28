import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  disconnectMeta,
  saveMetaConnection,
  waitingCache,
  waitingKey,
} from "@/lib/services/marketing/social-connexion";
import { refreshSocialStats } from "@/lib/services/marketing/social-envoi";
import { listRecentComments } from "@/lib/services/marketing/social-engagement";
import type { MetaFetcher } from "@/lib/social/meta";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives, aucune requête réseau : publications parties sur une page Facebook, puis une autre page est reliée (tour 184).
const P = schema.socialPosts;
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
let paths: string[] = [];
/** Meta rend le même refus pour « supprimée » et « pas à vous » (code 100, sous-code 33). */
const inconnue: MetaFetcher = async (url) => {
  paths.push(new URL(url).pathname);
  return {
    status: 400,
    text: async () => JSON.stringify({ error: { message: "x", code: 100, error_subcode: 33 } }),
  };
};
const relier = (page: string) => saveMetaConnection(A.ctx, est, "EAAB" + "x".repeat(60), page);
async function publier(n: number, publishedAt: Date | null, page = "111111111") {
  const [p] = await db
    .insert(P)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      kind: "post",
      networks: ["instagram", "facebook"],
      caption: `Texte ${n}`,
      scheduledAt: publishedAt ?? new Date(),
      publishedAt,
      status: "publie",
      publicToken: String(n).repeat(32),
      external: { instagram: { id: `1790000000000${n}` }, facebook: { id: `${page}_${n}`, permalink: null } },
    })
    .returning({ id: P.id });
  return p!.id;
}
const external = async (id: string) =>
  (await db.select({ e: P.external }).from(P).where(eq(P.id, id)))[0]!.e as Record<string, { retiree?: string }>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Page changée", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Page SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil", city: "Paris" })).id;
});
beforeEach(async () => {
  paths = [];
  await db.delete(P);
  await relier("111111111");
});
afterAll(async () => {
  await pool.end();
});

it("autre page reliée : ni « retirée », ni commentaires demandés à la mauvaise page", async () => {
  const avant = await publier(1, new Date());
  await relier("222222222");
  await refreshSocialStats(new Date(), db, inconnue);
  expect(paths).toEqual([]);
  expect(await external(avant)).toEqual({
    instagram: { id: "17900000000001" },
    facebook: { id: "111111111_1", permalink: null },
  });
  for (const n of ["facebook", "instagram"] as const)
    expect(await listRecentComments(A.ctx, est, n, new Date(), db, inconnue)).toMatchObject({
      posts: [],
      error: null,
      gone: 0,
      notRead: 0,
      ancienne: 1,
    });
  expect(paths).toEqual([]);
});

it("première page reliée de nouveau : la publication est relue, et dite retirée si elle l'est", async () => {
  const id = await publier(2, new Date());
  await relier("222222222");
  await relier("111111111");
  await refreshSocialStats(new Date(), db, inconnue);
  const e = await external(id);
  expect(e.facebook!.retiree).toBeTruthy();
  expect(e.instagram!.retiree).toBeTruthy();
});

it("journal sans trace de la page d'alors : lue comme avant", async () => {
  await publier(3, new Date(Date.now() - 5 * 86_400_000));
  const r = await listRecentComments(A.ctx, est, "instagram", new Date(), db, inconnue);
  expect(r).toMatchObject({ gone: 1, ancienne: 0 });
});

it("nombre gardé pour « Aujourd'hui » : oublié dès que la page change ou est retirée", async () => {
  const garde = () => [waitingCache.get(waitingKey(est, "instagram")), waitingCache.get(waitingKey(est, "facebook"))];
  const lire = () => {
    waitingCache.set(waitingKey(est, "instagram"), null);
    waitingCache.set(waitingKey(est, "facebook"), 4);
  };
  lire();
  expect(garde()).toEqual([null, 4]);
  await relier("222222222");
  expect(garde()).toEqual([undefined, undefined]);
  lire();
  await disconnectMeta(A.ctx, est);
  expect(garde()).toEqual([undefined, undefined]);
});
