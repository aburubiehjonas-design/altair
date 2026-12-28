import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { correctFacebookPost, removeFacebookPost } from "@/lib/services/marketing/social-en-ligne";
import { listRecentComments } from "@/lib/services/marketing/social-engagement";
import { versionTexte } from "@/lib/marketing/version-vue";
import { modifiableSurFacebook } from "@/lib/social/en-ligne";
import type { MetaFetcher } from "@/lib/social/meta";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives, aucune requête réseau : corriger ou retirer une publication Facebook déjà en ligne (tour 136).
const P = schema.socialPosts;
const NOW = new Date("2026-12-20T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, id: string;
let calls: { method: string; path: string; body: string }[] = [];
const answer =
  (status: number, body: unknown): MetaFetcher =>
  async (url, init) => {
    calls.push({ method: init.method, path: new URL(url).pathname, body: init.body ?? "" });
    return { status, text: async () => JSON.stringify(body) };
  };
const ok = answer(200, { success: true });
const row = async () => (await db.select().from(P).where(eq(P.id, id)))[0]!;
const audits = (action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, action)));
const TEXT = "Ce soir, tartare maison à 18 €";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Facebook en ligne", "owner", ["marketing"]);
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "En ligne SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil", city: "Paris" })).id;
  await saveMetaConnection(A.ctx, est, "EAAB" + "x".repeat(60), "123456789");
});
beforeEach(async () => {
  calls = [];
  await db.delete(P);
  const [p] = await db
    .insert(P)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      kind: "post",
      networks: ["instagram", "facebook"],
      caption: TEXT,
      scheduledAt: new Date("2026-12-18T17:00:00Z"),
      publishedAt: new Date("2026-12-18T17:00:05Z"),
      status: "publie",
      publicToken: "u".repeat(32),
      external: { instagram: { id: "17900000000001" }, facebook: { id: "123456789_42", permalink: null } },
    })
    .returning({ id: P.id });
  id = p!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("corriger le texte en ligne", () => {
  it("envoie le texte à Facebook, garde la légende d'Instagram et la trace", async () => {
    expect(await correctFacebookPost(A.ctx, id, " Tartare à 19 € ", versionTexte(TEXT), db, ok)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST" });
    expect(calls[0]!.path).toMatch(/\/123456789_42$/);
    expect(new URLSearchParams(calls[0]!.body).get("message")).toBe("Tartare à 19 €");
    const p = await row();
    expect(p.caption).toBe(TEXT);
    expect(p.external.facebook).toMatchObject({ id: "123456789_42", texte: "Tartare à 19 €" });
    expect(p.external.instagram).toEqual({ id: "17900000000001" });
    expect(await audits("social.facebook_correct")).toHaveLength(1);
    // Les commentaires se lisent sous le texte que les clients voient.
    const read = (n: "facebook" | "instagram") => listRecentComments(A.ctx, est, n, NOW, db, answer(200, { data: [] }));
    expect((await read("facebook"))!.posts.map((x) => x.caption)).toEqual(["Tartare à 19 €"]);
    expect((await read("instagram"))!.posts.map((x) => x.caption)).toEqual([TEXT]);
  });

  it("texte identique : aucun envoi ; texte vide ou trop long : refusé", async () => {
    expect(await correctFacebookPost(A.ctx, id, TEXT, "", db, ok)).toBe(false);
    await expect(correctFacebookPost(A.ctx, id, "  ", "", db, ok)).rejects.toThrow(/vide/);
    await expect(correctFacebookPost(A.ctx, id, "a".repeat(9000), "", db, ok)).rejects.toThrow(/trop longue/);
    expect(calls).toHaveLength(0);
  });

  it("la correction d'un collègue n'est pas remplacée sans être lue", async () => {
    await correctFacebookPost(A.ctx, id, "Version de Léa", versionTexte(TEXT), db, ok);
    await expect(correctFacebookPost(A.ctx, id, "Ma version", versionTexte(TEXT), db, ok)).rejects.toThrow();
    expect(calls).toHaveLength(1);
    expect((await row()).external.facebook!.texte).toBe("Version de Léa");
  });

  it("refus de Facebook : rien n'est noté comme corrigé", async () => {
    const no = answer(400, { error: { message: "Unsupported", code: 100 } });
    await expect(correctFacebookPost(A.ctx, id, "Autre", "", db, no)).rejects.toThrow(/Meta a refusé/);
    expect((await row()).external.facebook!.texte).toBeUndefined();
  });
});

describe("retirer de Facebook", () => {
  it("retire, le note, et n'en lit plus les commentaires", async () => {
    await removeFacebookPost(A.ctx, id, NOW, db, ok);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe("DELETE");
    const p = await row();
    expect(p.external.facebook).toMatchObject({ retiree: NOW.toISOString(), parAltair: true });
    expect(p.external.instagram).toEqual({ id: "17900000000001" });
    expect(modifiableSurFacebook(p)).toBe(false);
    await expect(removeFacebookPost(A.ctx, id, NOW, db, ok)).rejects.toThrow(/rechargez/);
    expect(calls).toHaveLength(1);
    expect(await audits("social.facebook_remove")).toHaveLength(1);
    calls = [];
    await listRecentComments(A.ctx, est, "facebook", NOW, db, answer(200, { data: [] }));
    expect(calls.filter((c) => c.path.includes("123456789_42"))).toHaveLength(0);
  });

  it("déjà supprimée sur Facebook : c'est fait ; panne : elle reste en ligne", async () => {
    const down = answer(500, { error: { message: "down", code: 2 } });
    await expect(removeFacebookPost(A.ctx, id, NOW, db, down)).rejects.toThrow();
    expect((await row()).external.facebook!.retiree).toBeUndefined();
    await removeFacebookPost(
      A.ctx,
      id,
      NOW,
      db,
      answer(400, { error: { message: "x", code: 100, error_subcode: 33 } }),
    );
    expect((await row()).external.facebook!.retiree).toBe(NOW.toISOString());
  });
});

describe("garde-fous", () => {
  it("autre page, story, lecture seule, autre société : aucun appel", async () => {
    const reader: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(removeFacebookPost(reader, id, NOW, db, ok)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(removeFacebookPost(B.ctx, id, NOW, db, ok)).rejects.toThrow(/introuvable/);
    await db.update(P).set({ kind: "story" }).where(eq(P.id, id));
    await expect(removeFacebookPost(A.ctx, id, NOW, db, ok)).rejects.toThrow(/passez par Facebook/);
    await db
      .update(P)
      .set({ kind: "post", external: { facebook: { id: "999999999_42" } } })
      .where(eq(P.id, id));
    await expect(correctFacebookPost(A.ctx, id, "Autre", "", db, ok)).rejects.toThrow(/autre page/);
    expect(calls).toHaveLength(0);
  });
});
