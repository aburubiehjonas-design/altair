import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import type { MetaFetcher } from "@/lib/social/meta";
import { makeTenant, resetTestDatabase } from "./helpers";

// Heure de parution et annonce d'une publication en doute (audit 360°, chantier 12, tour 117). Données fictives, Meta simulé.
const P = schema.socialPosts,
  N = schema.notifications;
const NOW = new Date("2026-12-24T09:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
let T: Awaited<ReturnType<typeof makeTenant>>, est: string;

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Relié", "owner", ["marketing"]);
  const co = await createCompany(T.ctx, { legalName: "Fictif SAS" });
  est = (await createEstablishment(T.ctx, { companyId: co.id, name: "Bistrot", city: "Paris" })).id;
  await saveMetaConnection(T.ctx, est, "EAAB" + "x".repeat(60), "123456789");
});
beforeEach(async () => {
  await db.delete(P);
  await db.delete(N);
});
afterAll(async () => {
  await pool.end();
});

const meta =
  (status: number): MetaFetcher =>
  async () => ({
    status,
    text: async () =>
      JSON.stringify(status === 200 ? { id: "55556666", post_id: "1_2" } : { error: { code: 100, message: "Refus" } }),
  });
const passe = async (external: (typeof P.$inferInsert)["external"], publishedAt: Date | null, f: MetaFetcher) => {
  const [r] = await db
    .insert(P)
    .values({
      organizationId: T.org.id,
      establishmentId: est,
      source: "manuel",
      mediaIds: [randomUUID()],
      networks: ["instagram", "facebook"],
      caption: "Publication fictive",
      scheduledAt: ago(1),
      updatedAt: ago(1),
      status: "planifie",
      publicToken: randomUUID(),
      external,
      publishedAt,
    })
    .returning({ id: P.id });
  await runSocialPublisher(NOW, "https://altair.test", db, f);
  return (await db.select().from(P).where(eq(P.id, r!.id)))[0]!;
};
const titres = async () => (await db.select({ t: N.title }).from(N)).map((x) => x.t);

describe("heure de parution (C12-217)", () => {
  const parue = { instagram: { id: "111" } };
  it("un nouvel essai raté sur l'autre réseau ne la change pas", async () => {
    expect(await passe(parue, ago(72), meta(400))).toMatchObject({ status: "partiel", publishedAt: ago(72) });
    expect(await titres()).toEqual(["Publication parue sur un seul réseau"]);
  });
  it("parue maintenant sur l'autre réseau : l'heure de cette parution", async () => {
    expect(await passe(parue, ago(72), meta(200))).toMatchObject({ status: "publie", publishedAt: NOW });
  });
  it("parue nulle part : aucune heure", async () => {
    expect(await passe({}, null, meta(400))).toMatchObject({ status: "echec", publishedAt: null });
    expect(await titres()).toEqual(["Publication non parue"]);
  });
});

it("réponse de Meta perdue : l'alerte demande de vérifier, au lieu d'annoncer « non parue » (C12-218)", async () => {
  const doute = { incertain_facebook: { id: "facebook" }, incertain_instagram: { id: "instagram" } };
  expect(await passe(doute, null, meta(200))).toMatchObject({ status: "echec", publishedAt: null });
  expect(await titres()).toEqual(["Publication peut-être parue : à vérifier"]);
});
