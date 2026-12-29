import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { approvePost, cancelPost, getPost } from "@/lib/services/marketing/social";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { cancelledPosts, remettable, restorePost } from "@/lib/services/marketing/social-remettre";
import { messageAnnulation } from "@/lib/social/en-ligne";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; aucune requête vers Meta.
const P = schema.socialPosts,
  M = schema.mediaAssets;
const hour = 3_600_000;
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, pic: string;
let n = 0;

async function post(over: Partial<typeof P.$inferInsert> = {}) {
  n += 1;
  const [r] = await db
    .insert(P)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      kind: "post",
      mediaIds: [pic],
      networks: ["instagram", "facebook"],
      caption: "Notre tartare",
      scheduledAt: new Date(Date.now() + 24 * hour),
      status: "planifie",
      approvedBy: A.ctx.userId,
      approvedAt: new Date(),
      publicToken: `jeton-remettre-${n}`.padEnd(32, "x"),
      ...over,
    })
    .returning({ id: P.id });
  return r!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Remettre", "owner", ["marketing"]);
  B = await makeTenant("Autre", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Remettre SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil Test", city: "Paris" })).id;
  const data = Buffer.from("image fictive");
  const [m] = await db
    .insert(M)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      title: "Tartare",
      mime: "image/jpeg",
      size: data.length,
      data,
      sha256: createHash("sha256").update(data).digest("hex"),
    })
    .returning({ id: M.id });
  pic = m!.id;
});
beforeEach(async () => {
  await db.delete(P);
});
afterAll(async () => {
  await pool.end();
});

describe("ce que dit l'annulation (C04-422)", () => {
  const paru = { id: "1", permalink: null };
  const dit = async (over: Parameters<typeof post>[0]) => {
    const id = await post(over);
    return { texte: messageAnnulation(await cancelPost(A.ctx, id)), status: (await getPost(A.ctx, id)).status };
  };
  it("rien n'est parti : annulée, sans plus", async () => {
    expect(await dit({})).toEqual({ texte: "Publication annulée.", status: "annule" });
  });
  it("déjà parue sur Instagram : elle y reste, et c'est dit", async () => {
    expect(await dit({ status: "echec", external: { instagram: paru } })).toEqual({
      texte: "Le reste est abandonné. Elle reste en ligne sur Instagram.",
      status: "partiel",
    });
  });
  it("en train de partir, ou réponse de Meta perdue : à vérifier sur le réseau", async () => {
    const envoi = { envoi_en_cours: { id: "facebook", at: new Date().toISOString() } };
    expect((await dit({ external: envoi })).texte).toMatch(
      /^Publication annulée\. .*peut-être déjà partie sur Facebook :/,
    );
    const perdue = { incertain_instagram: { id: "instagram", at: new Date().toISOString() } };
    expect((await dit({ status: "echec", external: perdue })).texte).toMatch(/peut-être déjà partie sur Instagram :/);
  });
});

describe("« Remettre » une publication Instagram ou Facebook annulée (tour 65)", () => {
  it("revient à valider, ne part pas sans un nouvel accord, et la trace est gardée", async () => {
    const id = await post();
    await expect(restorePost(A.ctx, id)).rejects.toThrow(/est déjà validée et programmée/);
    await cancelPost(A.ctx, id);
    expect((await cancelledPosts(A.ctx, est)).map((p) => p.id)).toEqual([id]);
    await restorePost(A.ctx, id);
    expect(await getPost(A.ctx, id)).toMatchObject({ status: "a_valider", approvedAt: null });
    expect(await cancelledPosts(A.ctx, est)).toHaveLength(0);
    await runSocialPublisher(new Date(Date.now() + 25 * hour), "https://altair.test");
    expect((await getPost(A.ctx, id)).status).toBe("a_valider");
    await approvePost(A.ctx, id);
    expect((await getPost(A.ctx, id)).status).toBe("planifie");
    const audit = await db
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "social.post_restore")));
    expect(audit).toHaveLength(1);
  });
  it("deux appuis en même temps : une seule remise", async () => {
    const id = await post();
    await cancelPost(A.ctx, id);
    const r = await Promise.allSettled([restorePost(A.ctx, id), restorePost(A.ctx, id)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
  it("cloisonnement et droits : ni une autre organisation, ni la lecture seule", async () => {
    const id = await post();
    await cancelPost(A.ctx, id);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(restorePost(viewer, id)).rejects.toThrow(PermissionDeniedError);
    await expect(restorePost(B.ctx, id)).rejects.toThrow(/introuvable/);
    await expect(cancelledPosts(B.ctx, est)).rejects.toThrow();
  });
  it("liste courte : ni après deux jours, ni heure passée depuis plus d'un jour, ni annulée par ALTAIR", async () => {
    const id = await post({ status: "annule" });
    await post({ status: "annule", scheduledAt: new Date(Date.now() - 25 * hour) });
    await post({ status: "annule", source: "photo", sourceKey: null });
    const auto = await post({ status: "annule", source: "photo", sourceKey: "photo:1" });
    expect((await cancelledPosts(A.ctx, est)).map((p) => p.id).sort()).toEqual([id, auto].sort());
    expect(await cancelledPosts(A.ctx, est, new Date(Date.now() + 49 * hour))).toHaveLength(0);
  });
  it("annulée par ALTAIR : ni bouton, ni remise, même par un ancien écran (C04-434)", async () => {
    const id = await post({ status: "annule", source: "photo", sourceKey: null });
    expect(remettable(await getPost(A.ctx, id))).toBe(false);
    await expect(restorePost(A.ctx, id)).rejects.toThrow(/ne se remet plus/);
    const main = await post();
    expect(remettable(await getPost(A.ctx, main))).toBe(false);
    await cancelPost(A.ctx, main);
    expect(remettable(await getPost(A.ctx, main))).toBe(true);
  });
  it("photo retirée depuis : le dire plutôt que remettre une publication sans image", async () => {
    const id = await post();
    await cancelPost(A.ctx, id);
    await db.update(M).set({ archivedAt: new Date() }).where(eq(M.id, pic));
    await expect(restorePost(A.ctx, id)).rejects.toThrow(/n'est plus dans Mes photos/);
    await db.update(M).set({ archivedAt: null }).where(eq(M.id, pic));
  });
});
