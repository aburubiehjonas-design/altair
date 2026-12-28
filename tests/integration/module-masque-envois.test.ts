import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACK_CODES, normalizePacks } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { moduleOuvert } from "@/lib/services/core/access";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { runSupplierPaymentNotices } from "@/lib/services/purchasing/supplier-payment-notices";
import type { MetaFetcher } from "@/lib/social/meta";
import { makeTenant, resetTestDatabase } from "./helpers";

// C07-182 : un module masqué dans Réglages n'envoie plus rien tout seul vers l'extérieur. Données fictives, Meta simulé.
const P = schema.socialPosts,
  O = schema.organizations;
const NOW = new Date("2026-12-24T09:00:00Z");
let T: Awaited<ReturnType<typeof makeTenant>>, est: string;
let envois = 0;
const meta: MetaFetcher = async (_url, init) => {
  if (init.method !== "GET") envois++;
  return { status: 200, text: async () => JSON.stringify({ id: "55556666", post_id: "1_2" }) };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Masque", "owner", [...PACK_CODES]);
  const co = await createCompany(T.ctx, { legalName: "Fictif SAS" });
  est = (await createEstablishment(T.ctx, { companyId: co.id, name: "Bistrot", city: "Paris" })).id;
  await saveMetaConnection(T.ctx, est, "EAAB" + "x".repeat(60), "123456789");
});
beforeEach(() => {
  envois = 0;
});
afterAll(async () => {
  await pool.end();
});

describe("module masqué : plus aucun envoi automatique", () => {
  it("publication programmée : gardée tant que Marketing est masqué, publiée quand il revient", async () => {
    const [post] = await db
      .insert(P)
      .values({
        organizationId: T.org.id,
        establishmentId: est,
        source: "manuel",
        kind: "post",
        image: Buffer.from("image fictive"),
        imageMime: "image/png",
        networks: ["facebook"],
        caption: "Notre tartare",
        scheduledAt: new Date(NOW.getTime() - 3_600_000),
        status: "planifie",
        approvedBy: T.ctx.userId,
        approvedAt: NOW,
        publicToken: "jeton-module-masque".padEnd(32, "x"),
      })
      .returning({ id: P.id });
    const statut = async () => (await db.select({ s: P.status }).from(P).where(eq(P.id, post!.id)))[0]!.s;

    await setModulePacks(T.ctx, ["haccp"]);
    await runSocialPublisher(NOW, "https://altair.test", db, meta);
    expect([envois, await statut()]).toEqual([0, "planifie"]);

    await setModulePacks(T.ctx, ["haccp", "marketing"]);
    await runSocialPublisher(NOW, "https://altair.test", db, meta);
    expect(envois).toBeGreaterThan(0);
    expect(await statut()).toBe("publie");
  });

  it("avis de paiement aux fournisseurs : le compte n'est plus parcouru sans Finance", async () => {
    await db.insert(schema.supplierPaymentNoticeSettings).values({ organizationId: T.org.id, enabled: true });
    await setModulePacks(T.ctx, ["achats"]);
    expect(await runSupplierPaymentNotices(NOW, db)).toMatchObject({ organizations: 0 });
    await setModulePacks(T.ctx, ["achats", "finance"]);
    expect(await runSupplierPaymentNotices(NOW, db)).toMatchObject({ organizations: 1 });
  });

  it("suit la même règle que les pages, liste vide ou inconnue comprise", async () => {
    for (const packs of [["haccp"], ["rh", "marketing"], [], ["ancien"], ["ancien", "achats"]]) {
      await db.update(O).set({ modulePacks: packs }).where(eq(O.id, T.org.id));
      for (const c of PACK_CODES) {
        const [r] = await db
          .select({ ouvert: moduleOuvert(O.id, c) })
          .from(O)
          .where(eq(O.id, T.org.id));
        expect([packs, c, r!.ouvert]).toEqual([packs, c, normalizePacks(packs).includes(c)]);
      }
    }
  });
});
