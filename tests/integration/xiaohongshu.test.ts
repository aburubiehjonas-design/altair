import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  reopenXhsPost,
  approveXhsPost,
  cancelXhsPost,
  listXhsCancelled,
  restoreXhsPost,
  listXhsOlder,
  listXhsPosts,
  markXhsPublished,
  markXhsScheduledThere,
  readXhsPhoto,
  saveXhsPost,
  saveXhsStats,
  snoozeXhsPost,
  xhsCommentsSeen,
  xhsCommentsToSee,
  xhsFigures,
  type XhsPostInput,
} from "@/lib/services/marketing/xiaohongshu-publications";
import {
  getXhsFacts,
  getXhsPost,
  getXhsProfile,
  linkXhsAccount,
  saveXhsSettings,
  unlinkXhsAccount,
  xhsComposer,
} from "@/lib/services/marketing/xiaohongshu";
import { xhsWarnings, prepareXhsPosts, runXhsReminders } from "@/lib/services/marketing/xiaohongshu-auto";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { cancelGooglePost } from "@/lib/services/marketing/google-posts";
import { awaitedPhotoWarning, photosAwaited } from "@/lib/services/marketing/photo-prevue";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

// Données fictives. Aucune requête réseau : le module n'appelle jamais Xiaohongshu.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, pic: string;
const P = schema.xiaohongshuPosts,
  N = schema.notifications;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const NOW = new Date("2026-12-21T09:00:00Z"); // lundi, 10 h à Paris
const later = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
const PROFILE = "https://www.xiaohongshu.com/user/profile/5f00abcd";

async function photo(establishmentId: string | null, title: string, org = A.org.id) {
  const c = createCanvas(400, 300),
    g = c.getContext("2d");
  g.fillStyle = `rgb(${Math.floor(Math.random() * 255)},90,60)`;
  g.fillRect(0, 0, 400, 300);
  const data = Buffer.from(await c.encode("jpeg", 90));
  const [m] = await db
    .insert(schema.mediaAssets)
    .values({
      organizationId: org,
      establishmentId,
      title,
      source: "upload",
      mime: "image/jpeg",
      data,
      size: data.length,
      sha256: createHash("sha256").update(`${title}${Math.random()}`).digest("hex"),
    })
    .returning({ id: schema.mediaAssets.id });
  return m!.id;
}
const draft = (o: Partial<XhsPostInput> = {}): XhsPostInput => ({
  establishmentId: est,
  kind: "ambiance",
  label: "Le restaurant",
  title: "巴黎法餐｜来坐坐吧",
  body: "慢慢坐下来，享受一顿饭的时光。",
  french: "Venez.",
  hashtags: ["#巴黎美食"],
  mediaIds: [pic],
  day: "2026-12-22",
  time: "18:30",
  ...o,
});
const bells = (kind: string) =>
  db
    .select()
    .from(N)
    .where(and(eq(N.organizationId, A.org.id), eq(N.kind, kind)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Xhs A", "owner", ["marketing"]);
  B = await makeTenant("Xhs B", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Xhs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Soleil", city: "Paris", postalCode: "75011" }))
    .id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Lune", city: "Lyon" })).id;
  pic = await photo(est, "Salle");
});
beforeEach(async () => {
  await db.delete(P);
  await db.delete(schema.xiaohongshuProfiles);
  await db.delete(N);
});
afterAll(async () => {
  await pool.end();
});

describe("liaison par établissement (v0.791)", () => {
  it("chaque établissement a son compte ; un compte ne sert qu'une fois ; délier garde les publications", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    expect(await getXhsProfile(A.ctx, est)).toMatchObject({ linked: true, accountName: "巴黎小馆" });
    expect((await getXhsProfile(A.ctx, est2)).linked).toBe(false);
    await expect(linkXhsAccount(A.ctx, { establishmentId: est2, name: "x", profile: PROFILE })).rejects.toThrow(
      /déjà relié/,
    );
    await expect(
      linkXhsAccount(A.ctx, { establishmentId: est2, name: "x", profile: "https://exemple.fr" }),
    ).rejects.toThrow(/pas un profil/);
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    await unlinkXhsAccount(A.ctx, est);
    expect((await getXhsProfile(A.ctx, est)).linked).toBe(false);
    expect((await getXhsPost(A.ctx, id)).status).toBe("prete");
    await expect(markXhsPublished(A.ctx, id, NOW)).rejects.toThrow(/Reliez d'abord/);
    const audit = await db
      .select({ a: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.org.id));
    expect(audit.map((x) => x.a)).toEqual(expect.arrayContaining(["xiaohongshu.link", "xiaohongshu.unlink"]));
  });
  it("cloisonnement : une autre organisation ne voit ni ne change rien, la lecture seule n'écrit pas", async () => {
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    await expect(getXhsProfile(B.ctx, est)).rejects.toThrow();
    await expect(getXhsPost(B.ctx, id)).rejects.toThrow(/introuvable/);
    await expect(cancelXhsPost(B.ctx, id, NOW)).rejects.toThrow(/introuvable/);
    await expect(readXhsPhoto(B.ctx, id, 1)).rejects.toThrow(/introuvable/);
    await expect(linkXhsAccount(B.ctx, { establishmentId: est, name: "x", profile: PROFILE })).rejects.toThrow();
    await expect(saveXhsPost(as("viewer"), draft(), NOW)).rejects.toThrow(PermissionDeniedError);
    const foreign = await photo(null, "Autre", B.org.id);
    await expect(saveXhsPost(A.ctx, draft({ mediaIds: [foreign] }), NOW)).rejects.toThrow(/n'est plus dans Mes photos/);
  });
});

describe("préparer, publier, suivre", () => {
  it("« C'est publié » touché trop tôt se rattrape (tour 33) : à publier de nouveau, sans rappel de commentaires", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    await expect(reopenXhsPost(A.ctx, id, NOW)).rejects.toThrow(/est validée et reste à publier/);
    await markXhsPublished(A.ctx, id, NOW);
    await expect(reopenXhsPost(as("viewer"), id, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(reopenXhsPost(B.ctx, id, NOW)).rejects.toThrow(/introuvable/);
    await reopenXhsPost(A.ctx, id, NOW);
    const at = new Date("2026-12-22T17:30:00Z");
    expect(await getXhsPost(A.ctx, id)).toMatchObject({
      status: "prete",
      publishedAt: null,
      remindAt: at,
      commentsAt: null,
      commentsDue: false,
    });
    // Le site officiel ne l'a pas fait paraître : à publier, sans sonner pour une heure passée.
    await markXhsScheduledThere(A.ctx, id, NOW);
    await reopenXhsPost(A.ctx, id, new Date("2026-12-22T18:00:00Z"));
    expect(await getXhsPost(A.ctx, id)).toMatchObject({ status: "prete", remindAt: null, commentsAt: null });
    // Des chiffres recopiés prouvent qu'elle est parue.
    await markXhsPublished(A.ctx, id, at);
    await saveXhsStats(A.ctx, id, { views: "12" }, at);
    await expect(reopenXhsPost(A.ctx, id, at)).rejects.toThrow(/bien parue/);
  });
  it("« Annuler » touché par erreur se rattrape (tour 64) : validée elle sonne de nouveau, sinon elle attend sa validation", async () => {
    const at = new Date("2026-12-22T17:30:00Z");
    const later = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    await expect(restoreXhsPost(A.ctx, id, NOW)).rejects.toThrow(/est validée et reste à publier/);
    await cancelXhsPost(A.ctx, id, NOW);
    expect((await listXhsCancelled(A.ctx, est, NOW)).map((p) => p.id)).toEqual([id]);
    expect(await listXhsCancelled(A.ctx, est, later(49))).toHaveLength(0);
    await expect(listXhsCancelled(B.ctx, est, NOW)).rejects.toThrow();
    await expect(restoreXhsPost(as("viewer"), id, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(restoreXhsPost(B.ctx, id, NOW)).rejects.toThrow(/introuvable/);
    await restoreXhsPost(A.ctx, id, NOW);
    expect(await getXhsPost(A.ctx, id)).toMatchObject({ status: "prete", remindAt: at });
    // Heure passée entre-temps : à publier, sans sonner pour rien.
    await cancelXhsPost(A.ctx, id, NOW);
    await restoreXhsPost(A.ctx, id, new Date(at.getTime() + 60_000));
    expect(await getXhsPost(A.ctx, id)).toMatchObject({ status: "prete", remindAt: null });
    // Proposition jamais validée par une personne : elle le reste.
    await db.update(P).set({ status: "a_valider", approvedBy: null, source: "photo" }).where(eq(P.id, id));
    await cancelXhsPost(A.ctx, id, NOW);
    await restoreXhsPost(A.ctx, id, NOW);
    expect(await getXhsPost(A.ctx, id)).toMatchObject({ status: "a_valider", remindAt: null });
    // Photo retirée depuis : le dire plutôt que remettre une publication sans image.
    await cancelXhsPost(A.ctx, id, NOW);
    await db.update(schema.mediaAssets).set({ archivedAt: NOW }).where(eq(schema.mediaAssets.id, pic));
    await expect(restoreXhsPost(A.ctx, id, NOW)).rejects.toThrow(/n'est plus dans Mes photos/);
    await db.update(schema.mediaAssets).set({ archivedAt: null }).where(eq(schema.mediaAssets.id, pic));
  });
  it("retirer une photo encore attendue prévient avant (tour 29) : tous les réseaux, seulement ce qui va paraître", async () => {
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    const at = new Date("2026-12-23T18:00:00Z");
    const social = (status: string) => ({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      kind: "post",
      mediaIds: [pic],
      networks: ["instagram"],
      caption: status,
      scheduledAt: at,
      status,
      publicToken: `jeton-${status}`,
    });
    await db.insert(schema.socialPosts).values([social("planifie"), social("publie"), social("annule")]);
    const other = await photo(est, "Cuisine");
    const n = await photosAwaited(A.ctx, [pic, other]);
    expect([...n]).toEqual([[pic, 2]]);
    expect(awaitedPhotoWarning(n.get(pic)!)).toMatch(/2 publications à venir/);
    expect(awaitedPhotoWarning(1)).toMatch(/1 publication à venir/);
    expect(awaitedPhotoWarning(0)).toBe("");
    expect((await photosAwaited(B.ctx, [pic])).size).toBe(0);
    expect((await photosAwaited(A.ctx, [])).size).toBe(0);
    await expect(photosAwaited(as("viewer"), [pic])).rejects.toThrow(PermissionDeniedError);
    // Actualité Google en échec : comptée si un nouvel essai est prévu, il partira avec la photo (C04-424).
    const G = schema.googlePosts;
    const [actu] = await db
      .insert(G)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel",
        generator: "humain",
        summary: "Actualité en échec.",
        photoMediaId: pic,
        status: "echec",
        attempts: 1,
        scheduledFor: at,
        nextAttemptAt: at,
        publicToken: "jeton-actu-echec",
      })
      .returning({ id: G.id });
    expect((await photosAwaited(A.ctx, [pic])).get(pic)).toBe(3);
    expect(await cancelGooglePost(A.ctx, actu!.id, NOW)).toEqual({ peutEtre: true });
    expect((await photosAwaited(A.ctx, [pic])).get(pic)).toBe(2);
    await db.update(G).set({ status: "echec" }).where(eq(G.id, actu!.id));
    expect((await photosAwaited(A.ctx, [pic])).get(pic)).toBe(2);
    expect(await cancelGooglePost(A.ctx, actu!.id, NOW)).toEqual({ peutEtre: false });
    await cancelXhsPost(A.ctx, id, NOW);
    await db.delete(schema.socialPosts);
    expect((await photosAwaited(A.ctx, [pic])).size).toBe(0);
  });
  it("réponse perdue puis nouvel essai (tour 28) : la même publication n'est pas ajoutée, une autre l'est", async () => {
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    await expect(saveXhsPost(A.ctx, draft(), NOW)).rejects.toThrow(/déjà prévue/);
    expect(await saveXhsPost(A.ctx, { ...draft(), id, time: "19:00" }, NOW)).toBe(id);
    await saveXhsPost(A.ctx, draft({ title: "巴黎晚餐｜来坐坐吧" }), NOW);
    expect(await db.select().from(P)).toHaveLength(2);
    await cancelXhsPost(A.ctx, id, NOW);
    expect(await saveXhsPost(A.ctx, draft(), NOW)).not.toBe(id);
  });
  it("le serveur refait le contrôle", async () => {
    await expect(saveXhsPost(A.ctx, draft({ mediaIds: [] }), NOW)).rejects.toThrow(/au moins une photo/);
    await expect(saveXhsPost(A.ctx, draft({ body: "加微信 abc" }), NOW)).rejects.toThrow(/Retirez/);
    await expect(saveXhsPost(A.ctx, draft({ day: "2026-12-20" }), NOW)).rejects.toThrow(/déjà passée/);
    await expect(saveXhsPost(A.ctx, draft({ kind: "autre" }), NOW)).rejects.toThrow(/sujet/);
  });
  it("sonne une seule fois à l'heure, puis une heure après « plus tard », puis rappelle les commentaires", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    expect(await runXhsReminders(NOW)).toBe(0);
    const due = new Date("2026-12-22T17:30:00Z");
    expect(await runXhsReminders(due)).toBe(1);
    expect(await runXhsReminders(due)).toBe(0);
    const [bell] = await bells("xiaohongshu_publier");
    expect(bell!.href).toBe(`/xiaohongshu/publier/${id}`);
    await snoozeXhsPost(A.ctx, id, due);
    expect(await runXhsReminders(new Date(due.getTime() + 3_600_000))).toBe(1);
    await markXhsPublished(A.ctx, id, due);
    // Renvoyé après une coupure de réseau, ou noté par un collègue : le message dit ce qui est fait (tour 50).
    await expect(markXhsPublished(A.ctx, id, due)).rejects.toThrow(/déjà notée comme publiée/);
    await expect(cancelXhsPost(A.ctx, id, due)).rejects.toThrow(/déjà notée comme publiée/);
    // Publiée à 18 h 30 : rappel à 20 h 30, puis le lendemain, puis à trois jours, puis plus rien.
    expect(await runXhsReminders(new Date("2026-12-22T19:29:00Z"))).toBe(0);
    expect(await runXhsReminders(new Date("2026-12-22T19:30:00Z"))).toBe(1);
    expect(await xhsCommentsToSee(A.ctx, est)).toHaveLength(1);
    await xhsCommentsSeen(A.ctx, id);
    expect(await xhsCommentsToSee(A.ctx, est)).toHaveLength(0);
    expect(await runXhsReminders(new Date("2026-12-23T17:30:00Z"))).toBe(1);
    expect(await runXhsReminders(new Date("2026-12-25T17:30:00Z"))).toBe(1);
    expect(await runXhsReminders(new Date("2027-01-10T17:30:00Z"))).toBe(0);
  });
  it("rappels coupés : l'heure prévue se tait, le rappel demandé à la main sonne quand même (tour 173)", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    const F = schema.xiaohongshuProfiles;
    await db.update(F).set({ remindPublish: false, remindComments: false }).where(eq(F.establishmentId, est));
    const due = new Date("2026-12-22T17:30:00Z");
    expect(await runXhsReminders(due)).toBe(0);
    await snoozeXhsPost(A.ctx, id, due);
    expect(await runXhsReminders(new Date(due.getTime() + 3_600_000))).toBe(1);
    expect(await bells("xiaohongshu_publier")).toHaveLength(1);
    expect(await markXhsPublished(A.ctx, id, due)).toMatchObject({ remindComments: false });
  });
  it("des centaines jamais confirmées ni vues : les nouvelles restent visibles (tour 181)", async () => {
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    const { id: _id, createdAt: _c, updatedAt: _u, ...modele } = (await db.select().from(P).where(eq(P.id, id)))[0]!;
    const ancienne = (n: number, v: Partial<typeof P.$inferInsert>) => ({
      ...modele,
      scheduledAt: new Date(NOW.getTime() - (n + 1) * 86_400_000),
      ...v,
    });
    await db
      .insert(P)
      .values([
        ...Array.from({ length: 205 }, (_, n) => ancienne(n, { status: "programmee" })),
        ...Array.from({ length: 55 }, (_, n) =>
          ancienne(n, { status: "publiee", commentsDue: true, label: `vue ${n}` }),
        ),
      ]);
    const { waiting } = await listXhsPosts(A.ctx, est, NOW);
    expect(waiting).toHaveLength(200);
    expect(waiting.at(-1)!.id).toBe(id);
    const due = await xhsCommentsToSee(A.ctx, est);
    expect(due).toHaveLength(50);
    expect(due[0]!.label).toBe("vue 0");
  });
  it("accès arrêté : la sonnerie attend la réouverture au lieu d'être perdue (C16-164)", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    await saveXhsPost(A.ctx, draft(), NOW);
    const due = new Date("2026-12-22T17:30:00Z");
    await accesArrete(A.ctx.organizationId, true);
    expect(await runXhsReminders(due)).toBe(0);
    await accesArrete(A.ctx.organizationId, false);
    expect(await runXhsReminders(due)).toBe(1);
  });
  it("programmée sur le site officiel : ALTAIR ne sonne plus pour publier", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    await markXhsScheduledThere(A.ctx, id, NOW);
    await runXhsReminders(new Date("2026-12-22T17:30:00Z"));
    expect(await bells("xiaohongshu_publier")).toHaveLength(0);
    await markXhsPublished(A.ctx, id, new Date("2026-12-23T08:00:00Z"));
    expect((await getXhsPost(A.ctx, id)).publishedAt?.toISOString()).toBe("2026-12-22T17:30:00.000Z");
  });
  it("chiffres recopiés : jamais 0 à la place d'une donnée manquante", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    const id = await saveXhsPost(A.ctx, draft(), NOW);
    await expect(saveXhsStats(A.ctx, id, { views: "10" }, NOW)).rejects.toThrow(/pas encore publiée/);
    await markXhsPublished(A.ctx, id, NOW);
    const read = async () =>
      xhsFigures((await listXhsPosts(A.ctx, est, NOW)).published, { from: "2026-12-01", to: "2026-12-31" }, NOW);
    expect((await read()).map((f) => [f.value, f.status])).toEqual(Array(4).fill([null, "missing"]));
    await saveXhsStats(A.ctx, id, { views: "1 240", likes: "0" }, NOW);
    expect((await read()).map((f) => f.value)).toEqual(["1240", "0", null, null]);
    // Après 90 jours, elle passe dans l'autre liste : toujours dans l'une des deux, jamais dans les deux (tour 115).
    for (const [jours, recente] of [
      [89, true],
      [91, false],
    ] as const) {
      const t = new Date(NOW.getTime() + jours * 86_400_000);
      expect((await listXhsPosts(A.ctx, est, t)).published.some((p) => p.id === id)).toBe(recente);
      expect((await listXhsOlder(A.ctx, est, t)).some((p) => p.id === id)).toBe(!recente);
    }
    await expect(saveXhsStats(A.ctx, id, { views: "beaucoup" }, NOW)).rejects.toThrow(/Vues/);
  });
  it("photo recadrée en 1080 × 1440 ; nom chinois d'un plat gardé", async () => {
    const id = await saveXhsPost(A.ctx, draft({ dish: { name: "Plat du chef", zh: "主厨特选" } }), NOW);
    const img = await loadImage((await readXhsPhoto(A.ctx, id, 1))!);
    expect([img.width, img.height]).toEqual([1080, 1440]);
    expect(await readXhsPhoto(A.ctx, id, 2)).toBeNull();
    expect(Object.values((await getXhsProfile(A.ctx, est)).dishNames)).toEqual(["主厨特选"]);
    // Deux publications enregistrées en même temps (C12-054) : les deux noms restent.
    await Promise.all(
      ["一号菜", "二号菜", "三号菜"].map((zh, i) =>
        saveXhsPost(A.ctx, draft({ title: `${zh}｜来坐坐吧`, dish: { name: `Plat numéro ${"abc"[i]}`, zh } }), NOW),
      ),
    );
    expect(Object.values((await getXhsProfile(A.ctx, est)).dishNames)).toHaveLength(4);
    const c = await xhsComposer(A.ctx, est, NOW);
    expect(c.photos.find((p) => p.id === pic)?.used).toBe(true);
    expect((await getXhsFacts(A.ctx, est, NOW)).mains).toBeNull();
  });
});

describe("préparation automatique", () => {
  it("prépare une fois, à valider, jamais un jour fermé, et rien sans compte relié", async () => {
    await saveXhsSettings(A.ctx, est, { autoPhotos: true, autoClosures: true }, NOW);
    expect(await prepareXhsPosts(NOW)).toBe(0);
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    await photo(est, "Tartare de bœuf");
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: est,
      day: "2026-12-26",
      closed: true,
      createdBy: A.ctx.userId,
    });
    // Panne au moment de prévenir (C16-233) : rien n'est préparé sans annonce, la passe suivante refait les deux. La panne est
    // signalée à la supervision (C04-408) au lieu de rester dans le journal du serveur.
    await db.execute(
      sql`alter table notifications add constraint panne_test check (kind <> 'xiaohongshu_a_valider') not valid`,
    );
    try {
      await expect(prepareXhsPosts(NOW)).rejects.toThrow(/préparation Xiaohongshu : 1 sur 1 en échec/);
    } finally {
      await db.execute(sql`alter table notifications drop constraint panne_test`);
    }
    expect(await prepareXhsPosts(NOW)).toBe(2);
    expect(await prepareXhsPosts(later(1))).toBe(0);
    const { waiting } = await listXhsPosts(A.ctx, est, NOW);
    // Photo le mardi 22 à 18 h 30 ; fermeture du 26 annoncée le 23 (3 jours avant) à 11 h.
    expect(waiting.every((p) => p.status === "a_valider" && !p.remindAt)).toBe(true);
    expect(waiting.map((p) => [p.source, p.scheduledAt.toISOString()])).toEqual([
      ["photo", "2026-12-22T17:30:00.000Z"],
      ["fermeture", "2026-12-23T10:00:00.000Z"],
    ]);
    expect(await bells("xiaohongshu_a_valider")).toHaveLength(1);
    await approveXhsPost(A.ctx, waiting[0]!.id, NOW);
    expect((await getXhsPost(A.ctx, waiting[0]!.id)).remindAt).not.toBeNull();
    await cancelXhsPost(A.ctx, waiting[1]!.id, NOW);
    // Une proposition annulée ne revient pas.
    expect(await prepareXhsPosts(later(2))).toBe(0);
  });
  it("menus : celui de Noël s'annonce dans la semaine qui précède, avec ses dates ; jamais un menu de groupe", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    await saveXhsSettings(A.ctx, est, { autoMenus: true }, NOW);
    const menu = (name: string, o: Partial<typeof schema.setMenus.$inferInsert>) => ({
      organizationId: A.org.id,
      establishmentId: est,
      name,
      category: "carte",
      lines: [{ label: "Menu", description: null, unitPriceTtc: "45.00", vatRate: "10" }],
      createdAt: later(1),
      ...o,
    });
    await db
      .insert(schema.setMenus)
      .values([
        menu("Menu de Noël", { availableFrom: "2026-12-24", availableTo: "2026-12-25" }),
        menu("Menu Saint-Valentin", { availableFrom: "2027-02-14", availableTo: "2027-02-14" }),
        menu("Menu groupe", { category: "groupe", minGuests: 20 }),
      ]);
    try {
      expect(await prepareXhsPosts(later(2))).toBe(1);
      const { waiting } = await listXhsPosts(A.ctx, est, NOW);
      expect(waiting.map((p) => p.label)).toEqual(["Menu de Noël"]);
      expect(waiting[0]!.french).toContain("Proposé du 24 décembre au 25 décembre");
      // La Saint-Valentin sort à son tour, une semaine avant.
      expect(await prepareXhsPosts(new Date("2027-02-08T09:00:00Z"))).toBe(1);
    } finally {
      await db.delete(schema.setMenus);
    }
  });
  it("prix, menu ou adresse changés après la préparation : le texte chinois est faux, rien ne sonne (tour 190)", async () => {
    const N = schema.setMenus,
      R = schema.recipes,
      E = schema.establishments;
    const image = await photo(est, "Tartare de bœuf");
    const [dish] = await db
      .insert(R)
      .values({ organizationId: A.org.id, name: "Tartare de bœuf", sellingPriceTtc: "19.00", createdBy: A.ctx.userId })
      .returning({ id: R.id });
    const lines = (unitPriceTtc: string) => [{ label: "Menu", description: null, unitPriceTtc, vatRate: "10" }];
    const [menu] = await db
      .insert(N)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        name: "Menu du marché",
        category: "carte",
        lines: lines("45.00"),
        createdAt: later(1),
      })
      .returning({ id: N.id });
    const [avant] = await db.select().from(E).where(eq(E.id, est));
    await db.update(E).set({ addressLine: "1 rue Fictive", postalCode: "75001", city: "Paris" }).where(eq(E.id, est));
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    await saveXhsSettings(A.ctx, est, { autoPhotos: true, autoMenus: true, autoReady: true }, NOW, undefined, {
      weekdays: [5],
    });
    try {
      expect(await prepareXhsPosts(later(2))).toBe(2);
      const rows = await db.select().from(P).where(eq(P.establishmentId, est));
      const of = (source: string) => rows.find((r) => r.source === source)!;
      expect(of("photo").body).toContain("价格：19");
      expect(of("menu").body).toContain("价格：45");
      const said = async () => {
        const w = await xhsWarnings(A.ctx, est, rows, later(2));
        return [w.get(of("photo").id), w.get(of("menu").id)];
      };
      expect(await said()).toEqual([undefined, undefined]);
      await db.update(R).set({ sellingPriceTtc: "21.00" }).where(eq(R.id, dish!.id));
      await db
        .update(N)
        .set({ lines: lines("48.00") })
        .where(eq(N.id, menu!.id));
      expect(await said()).toEqual([expect.stringMatching(/Le prix/), expect.stringMatching(/Le prix/)]);
      await runXhsReminders(of("photo").scheduledAt);
      expect((await getXhsPost(A.ctx, of("photo").id)).status).toBe("a_valider");
      await db.update(R).set({ sellingPriceTtc: "19.00" }).where(eq(R.id, dish!.id));
      await db
        .update(N)
        .set({ lines: lines("45.00"), active: false })
        .where(eq(N.id, menu!.id));
      expect(await said()).toEqual([undefined, "Le menu annoncé n'est plus proposé."]);
      await db.update(N).set({ active: true }).where(eq(N.id, menu!.id));
      await db.update(E).set({ addressLine: "2 rue Fictive" }).where(eq(E.id, est));
      expect(await said()).toEqual([expect.stringMatching(/adresse/), expect.stringMatching(/adresse/)]);
    } finally {
      await db
        .update(E)
        .set({ addressLine: avant!.addressLine, postalCode: avant!.postalCode, city: avant!.city })
        .where(eq(E.id, est));
      await db.delete(P);
      await db.delete(N);
      await db.delete(R).where(eq(R.id, dish!.id));
      await db.delete(schema.mediaAssets).where(eq(schema.mediaAssets.id, image));
    }
  });
  it("congés allongés ou avancés après la préparation : dates chinoises devenues fausses, rien ne sonne (C04-372)", async () => {
    const X = schema.reservationExceptions;
    await photo(est, "Salle");
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    await saveXhsSettings(A.ctx, est, { autoClosures: true, autoReady: true }, NOW);
    const shut = (...days: string[]) =>
      db.insert(X).values(
        days.map((day) => ({
          organizationId: A.org.id,
          establishmentId: est,
          day,
          closed: true,
          createdBy: A.ctx.userId,
        })),
      );
    await db.delete(X);
    await shut("2026-12-26", "2026-12-27");
    expect(await prepareXhsPosts(NOW)).toBe(1);
    const [p] = await db.select().from(P).where(eq(P.establishmentId, est));
    expect(p).toMatchObject({ source: "fermeture", sourceKey: "2026-12-26", status: "prete" });
    const ring = async () => {
      await db.update(P).set({ status: "prete", remindAt: p!.scheduledAt }).where(eq(P.id, p!.id));
      await runXhsReminders(p!.scheduledAt);
      return (await db.select({ s: P.status }).from(P).where(eq(P.id, p!.id)))[0]!.s;
    };
    expect(await ring()).toBe("prete");
    await shut("2026-12-28");
    expect(await ring()).toBe("a_valider");
    // La liste dit pourquoi, à côté de « Valider » (C04-373).
    const said = async () => {
      const { waiting } = await listXhsPosts(A.ctx, est, NOW);
      return (await xhsWarnings(A.ctx, est, waiting, NOW)).get(p!.id);
    };
    expect(await said()).toBe("Les dates de fermeture ont changé depuis la préparation.");
    // Écrite par une personne pour un jour noté fermé ensuite : elle sonnera, la liste le dit.
    const asPhoto = (scheduledAt: Date) =>
      db.update(P).set({ source: "manuel", kind: "ambiance", scheduledAt }).where(eq(P.id, p!.id));
    await asPhoto(new Date("2026-12-26T11:00:00Z"));
    expect(await said()).toBe("Le restaurant est noté fermé ce jour-là.");
    // Heure passée : elle paraîtrait aujourd'hui, c'est aujourd'hui qui compte.
    const { waiting: late } = await listXhsPosts(A.ctx, est, NOW);
    expect((await xhsWarnings(A.ctx, est, late, new Date("2026-12-26T15:00:00Z"))).get(p!.id)).toBe(
      "Le restaurant est fermé aujourd'hui.",
    );
    await asPhoto(p!.scheduledAt);
    expect(await said()).toBeUndefined();
    await db.update(P).set({ source: "fermeture", kind: "fermeture" }).where(eq(P.id, p!.id));
    await db.delete(X).where(eq(X.day, "2026-12-28"));
    await shut("2026-12-25");
    expect(await ring()).toBe("a_valider");
    await db.delete(X);
  });
  it("photo d'un verre de vin jamais validée : les photos suivantes sont quand même préparées (C04-232)", async () => {
    const M = schema.mediaAssets;
    const wine = await photo(est, "Verre de Chablis"),
      soup = await photo(est, "Soupe à l'oignon");
    // Les plus récentes d'abord : le vin, puis la soupe.
    for (const [id, h] of [[wine, 20_000] as const, [soup, 19_000] as const])
      await db
        .update(M)
        .set({ createdAt: later(h) })
        .where(eq(M.id, id));
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    await saveXhsSettings(A.ctx, est, { autoPhotos: true, autoReady: true }, NOW);
    for (const day of [0, 7]) await prepareXhsPosts(later(day * 24));
    const rows = await db.select().from(P).where(eq(P.establishmentId, est)).orderBy(P.scheduledAt);
    expect(rows.map((r) => [r.mediaIds[0], r.status])).toMatchObject([
      [wine, "annulee"],
      [soup, "prete"],
    ]);
    await db.delete(P);
    await db.delete(M).where(inArray(M.id, [wine, soup]));
  });
  it("grande photothèque (tour 36) : une photo ancienne se reprend d'Instagram, et reste proposée avec son plat", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    await saveXhsSettings(A.ctx, est, { autoInstagram: true }, NOW);
    const M = schema.mediaAssets,
      old = await photo(est, "Tartare de bœuf"),
      lost = await photo(est, "Terrasse");
    await db
      .update(M)
      .set({ createdAt: new Date("2025-01-01T09:00:00Z") })
      .where(inArray(M.id, [old, lost]));
    const data = Buffer.from("x");
    const many = await db
      .insert(M)
      .values(
        Array.from({ length: 230 }, (_, i) => ({
          organizationId: A.org.id,
          establishmentId: est,
          title: `Salle ${i}`,
          source: "upload",
          mime: "image/jpeg",
          data,
          size: 1,
          sha256: `tour36-${i}`,
        })),
      )
      .returning({ id: M.id });
    const [dish] = await db
      .insert(schema.recipes)
      .values({ organizationId: A.org.id, name: "Tartare de bœuf", sellingPriceTtc: "19.00", createdBy: A.ctx.userId })
      .returning({ id: schema.recipes.id });
    const [insta] = await db
      .insert(schema.socialPosts)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel",
        publicToken: "tour36",
        kind: "post",
        networks: ["instagram"],
        caption: "Le tartare",
        mediaIds: [old],
        status: "publie",
        scheduledAt: later(1),
        publishedAt: later(1),
        createdBy: A.ctx.userId,
      })
      .returning({ id: schema.socialPosts.id });
    try {
      const c = await xhsComposer(A.ctx, est, NOW);
      const ids = c.photos.map((p) => p.id);
      expect(ids).toContain(old);
      expect(ids).not.toContain(lost);
      expect(c.photosTotal).toBeGreaterThan(c.photos.length);
      expect(await prepareXhsPosts(later(2))).toBe(1);
      const { waiting } = await listXhsPosts(A.ctx, est, NOW);
      expect(waiting.map((p) => [p.source, p.mediaIds])).toEqual([["instagram", [old]]]);
    } finally {
      await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, insta!.id));
      await db.delete(P);
      await db.delete(schema.recipes).where(eq(schema.recipes.id, dish!.id));
      await db.delete(M).where(inArray(M.id, [old, lost, ...many.map((m) => m.id)]));
    }
  });
});

describe("sans validation et jours choisis (v0.2510)", () => {
  it("prête d'office aux jours et à l'heure choisis, et le téléphone sonne", async () => {
    const co = await createCompany(A.ctx, { legalName: "Annexe SAS" });
    const other = await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe fictive" });
    await linkXhsAccount(A.ctx, { establishmentId: other.id, name: "巴黎分店", profile: `${PROFILE}9` });
    await photo(other.id, "Tartare de bœuf");
    await expect(saveXhsSettings(A.ctx, other.id, {}, NOW, undefined, { weekdays: [], time: "19:00" })).rejects.toThrow(
      /au moins un jour/,
    );
    await saveXhsSettings(
      A.ctx,
      other.id,
      { autoPhotos: true, autoReady: true, remindPublish: false },
      NOW,
      undefined,
      {
        weekdays: [3],
        time: "19:00",
      },
    );
    // Sans validation, la sonnerie ne peut pas être coupée.
    expect(await getXhsProfile(A.ctx, other.id)).toMatchObject({ remindPublish: true, autoWeekdays: [3] });
    // Deux personnes à la fois (C11-140) : seul ce que chacune a touché s'écrit, et la règle de la sonnerie tient toujours.
    await saveXhsSettings(A.ctx, other.id, { autoMenus: true }, NOW, undefined, {});
    await saveXhsSettings(A.ctx, other.id, { remindPublish: false }, NOW, undefined, { time: "19:00" });
    expect(await getXhsProfile(A.ctx, other.id)).toMatchObject({
      remindPublish: true,
      autoReady: true,
      autoMenus: true,
      autoWeekdays: [3],
      autoTime: "19:00",
    });
    // Les jours aussi (C07-249) : page ouverte avec mercredi seul, un collègue a ajouté lundi, la personne ajoute vendredi.
    await saveXhsSettings(A.ctx, other.id, {}, NOW, undefined, { weekdays: [1, 3], changedWeekdays: [1] });
    await saveXhsSettings(A.ctx, other.id, {}, NOW, undefined, { weekdays: [3, 5], changedWeekdays: [5] });
    expect(await getXhsProfile(A.ctx, other.id)).toMatchObject({ autoWeekdays: [1, 3, 5] });
    await saveXhsSettings(A.ctx, other.id, {}, NOW, undefined, { weekdays: [3], changedWeekdays: [1, 5] });
    // Chacun retire un jour différent : il en reste toujours au moins un.
    await expect(
      saveXhsSettings(A.ctx, other.id, {}, NOW, undefined, { weekdays: [5], changedWeekdays: [3] }),
    ).rejects.toThrow(/au moins un jour/);
    expect(await getXhsProfile(A.ctx, other.id)).toMatchObject({ autoWeekdays: [3] });
    await saveXhsSettings(A.ctx, other.id, { autoMenus: false }, NOW);
    await prepareXhsPosts(NOW);
    const [p] = await db
      .select()
      .from(schema.xiaohongshuPosts)
      .where(eq(schema.xiaohongshuPosts.establishmentId, other.id));
    expect(p).toMatchObject({ status: "prete", source: "photo" });
    expect(p!.scheduledAt.toISOString()).toBe("2026-12-23T18:00:00.000Z");
    expect(p!.remindAt).toEqual(p!.scheduledAt);
    // Fermé ce jour-là depuis la préparation : le téléphone prévient de ne pas publier (C04-211).
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: other.id,
      day: "2026-12-23",
      closed: true,
      createdBy: A.ctx.userId,
    });
    const before = (await bells("xiaohongshu_publier")).length;
    await runXhsReminders(p!.scheduledAt);
    expect(await bells("xiaohongshu_publier")).toHaveLength(before);
    expect((await bells("xiaohongshu_a_valider")).some((b) => /fermé aujourd'hui/.test(b.body ?? ""))).toBe(true);
    expect((await getXhsPost(A.ctx, p!.id)).status).toBe("a_valider");
    // De nouveau ouvert, mais la photo a été retirée depuis : pas de « C'est l'heure de publier » non plus (C04-216).
    await db.delete(schema.reservationExceptions).where(eq(schema.reservationExceptions.establishmentId, other.id));
    await db.update(schema.mediaAssets).set({ archivedAt: NOW }).where(eq(schema.mediaAssets.id, p!.mediaIds[0]!));
    await db
      .update(schema.xiaohongshuPosts)
      .set({ status: "prete", remindAt: p!.scheduledAt })
      .where(eq(schema.xiaohongshuPosts.id, p!.id));
    await runXhsReminders(p!.scheduledAt);
    expect(await bells("xiaohongshu_publier")).toHaveLength(before);
    expect((await bells("xiaohongshu_a_valider")).some((b) => /photo a été retirée/.test(b.body ?? ""))).toBe(true);
  });

  it("une seule annonce non lue, qui compte tout ce qui attend ; « Ne publiez pas encore » reste (C16-210)", async () => {
    await linkXhsAccount(A.ctx, { establishmentId: est, name: "巴黎小馆", profile: PROFILE });
    await saveXhsSettings(A.ctx, est, { autoPhotos: true }, NOW);
    await photo(est, "Terrasse fictive");
    await photo(est, "Comptoir fictif");
    await prepareXhsPosts(NOW);
    const held = { organizationId: A.org.id, userId: A.userId, kind: "xiaohongshu_a_valider" };
    await db
      .insert(N)
      .values({ ...held, title: "Ne publiez pas encore sur Xiaohongshu", href: `/xiaohongshu?e=${est}` });
    await prepareXhsPosts(later(36));
    await settleSolvedAlerts();
    const waiting = await db.$count(P, and(eq(P.establishmentId, est), eq(P.status, "a_valider")));
    expect(waiting).toBeGreaterThan(1);
    const unread = (await bells("xiaohongshu_a_valider")).filter((b) => !b.readAt).map((b) => b.title);
    expect(unread.sort()).toEqual([
      `${waiting} publications Xiaohongshu à valider`,
      "Ne publiez pas encore sur Xiaohongshu",
    ]);
  });
});
