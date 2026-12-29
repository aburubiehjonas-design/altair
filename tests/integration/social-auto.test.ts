import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCanvas } from "@napi-rs/canvas";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { approvePost, cancelPost, updatePost } from "@/lib/services/marketing/social";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import {
  generateAutoPosts,
  getSocialAuto,
  saveSocialAuto,
  type SocialAutoInput,
} from "@/lib/services/marketing/social-auto";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { setPaused } from "@/lib/services/steering/automations";
import { db, pool, schema } from "@/lib/db/pool";
import type { MetaFetcher } from "@/lib/social/meta";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-10-06T08:00:00Z"); // mardi, 10 h à Paris, loin de toute fête
const P = schema.socialPosts;
const AUTO: SocialAutoInput = {
  enabled: true,
  networks: ["instagram", "facebook"],
  mode: "weekdays",
  weekdays: [3],
  perWeek: 1,
  time: "12:00",
  srcPhotos: true,
  srcClosures: true,
  srcBestSellers: false,
  srcSeasonal: false,
  srcReviews: false,
  requireApproval: false,
};
const meta: MetaFetcher = async (url) => ({
  status: 200,
  text: async () =>
    JSON.stringify(
      url.includes("debug_token")
        ? { data: { is_valid: true } }
        : {
            id: "123456789",
            name: "Page fictive",
            permalink_url: "https://www.facebook.com/x",
            instagram_business_account: { id: "777", username: "fictif" },
          },
    ),
});
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const posts = () => db.select().from(P).where(eq(P.establishmentId, est)).orderBy(P.scheduledAt);
const save = (o: Partial<SocialAutoInput> = {}) => saveSocialAuto(A.ctx, est, { ...AUTO, ...o }, NOW);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reseaux", "owner", ["marketing"]);
  const c = await createCompany(A.ctx, { legalName: "Fictif SAS" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Le Fictif" })).id;
  for (let n = 0; n < 4; n++) {
    const canvas = createCanvas(640, 480);
    canvas.getContext("2d").fillRect(n * 10, 0, 50, 50);
    const data = Buffer.from(await canvas.encode("jpeg"));
    await db.insert(schema.mediaAssets).values({
      organizationId: A.org.id,
      establishmentId: est,
      title: ["Tartare de bœuf", "Tarte aux pommes", "Soupe à l'oignon", "Salade niçoise"][n]!,
      source: "upload",
      mime: "image/jpeg",
      data,
      size: data.length,
      sha256: createHash("sha256").update(`${n}`).digest("hex"),
    });
  }
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (u: string | URL | Request, init?: RequestInit) => {
    if (!String(u).includes("graph.facebook.com")) return real(u, init);
    return new Response(await (await meta(String(u), { method: "GET" } as never)).text());
  });
});
beforeEach(async () => {
  await db.delete(P);
  await db.delete(schema.reservationExceptions);
});

describe("publications automatiques Instagram et Facebook, comme Google", () => {
  it("Facebook pas relié : préparée, mais jamais partie seule", async () => {
    await save();
    expect(await generateAutoPosts(NOW)).toBe(1);
    expect(await posts()).toMatchObject([
      { status: "a_valider", source: "photo", networks: ["instagram", "facebook"] },
    ]);
    // C16-206 : la semaine suivante, un seul message non lu, qui compte les deux.
    expect(await generateAutoPosts(new Date(NOW.getTime() + 7 * 86_400_000))).toBe(1);
    const N = schema.notifications;
    const bell = await db
      .select({ title: N.title, href: N.href, readAt: N.readAt })
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), eq(N.kind, "social_a_valider")));
    expect(bell).toHaveLength(2);
    expect(bell.filter((n) => !n.readAt)).toEqual([
      { title: "2 publications Instagram / Facebook à valider", href: `/instagram?e=${est}`, readAt: null },
    ]);
  });

  it("préparation en panne : la supervision le sait, et la passe suivante prépare (C04-408)", async () => {
    await save();
    await pool.query(
      `CREATE FUNCTION panne_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'panne simulée'; END $$;
       CREATE TRIGGER panne_test BEFORE INSERT ON social_posts FOR EACH ROW EXECUTE FUNCTION panne_test();`,
    );
    try {
      await expect(generateAutoPosts(NOW)).rejects.toThrow(/préparation Instagram et Facebook : 1 sur 1 en échec/);
    } finally {
      await pool.query("DROP TRIGGER panne_test ON social_posts; DROP FUNCTION panne_test();");
    }
    expect(await generateAutoPosts(NOW)).toBe(1);
  });

  it("sans validation : planifiée au jour et à l'heure choisis, une seule fois, avec une photo et un vrai texte", async () => {
    expect(await saveMetaConnection(A.ctx, est, "EAAB".padEnd(60, "x"), "123456789")).toMatchObject({ ok: true });
    await save();
    expect(await generateAutoPosts(NOW)).toBe(1);
    expect(await generateAutoPosts(NOW)).toBe(0);
    const [p] = await posts();
    expect(p).toMatchObject({ status: "planifie", approvedBy: null });
    expect(p!.scheduledAt.toISOString()).toBe("2026-10-07T10:00:00.000Z");
    expect(p!.caption).toMatch(/Tartare de bœuf|Tarte aux pommes|Soupe|Salade/);
    expect(p!.mediaIds).toHaveLength(1);
    expect(await getSocialAuto(A.ctx, est, NOW)).toMatchObject({ linked: true, hasPhoto: true, enabled: true });
  });

  it("part seule à son heure sur Facebook, sans que personne ne valide", async () => {
    await save({ networks: ["facebook"] });
    await generateAutoPosts(NOW);
    const early = new Date("2026-10-07T09:00:00Z"),
      due = new Date("2026-10-07T10:01:00Z");
    expect(await runSocialPublisher(early, "https://altair.test", db, meta)).toMatchObject({ published: 0 });
    expect(await runSocialPublisher(due, "https://altair.test", db, meta)).toMatchObject({ published: 1 });
    expect((await posts())[0]).toMatchObject({ status: "publie", approvedBy: null });
  });

  it("accès arrêté : rien n'est préparé ni publié ; à la réouverture, ce qui a trop attendu est signalé, pas envoyé (C16-168)", async () => {
    await save({ networks: ["facebook"] });
    await accesArrete(A.org.id, true);
    expect(await generateAutoPosts(NOW)).toBe(0);
    await accesArrete(A.org.id, false);
    await generateAutoPosts(NOW);
    const passe = (iso: string) => runSocialPublisher(new Date(iso), "https://altair.test", db, meta);
    await accesArrete(A.org.id, true);
    expect(await passe("2026-10-07T10:01:00Z")).toMatchObject({ published: 0, expired: 0 });
    await db.update(P).set({ updatedAt: NOW });
    expect(await passe("2026-10-09T10:01:00Z")).toMatchObject({ published: 0, expired: 0 });
    await accesArrete(A.org.id, false);
    expect(await passe("2026-10-09T10:01:00Z")).toMatchObject({ published: 0, expired: 1 });
    expect((await posts())[0]).toMatchObject({ status: "echec" });
  });

  it("une fermeture passe avant tout le reste", async () => {
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: est,
      day: "2026-10-10",
      closed: true,
      createdBy: A.ctx.userId,
    });
    await save();
    await generateAutoPosts(NOW);
    const [p] = await posts();
    expect(p).toMatchObject({ source: "fermeture", status: "planifie" });
    expect(p!.caption).toContain("fermeture exceptionnelle");
  });

  it("validation demandée ensuite : ce qui était prévu attend l'accord ; coupé : écarté", async () => {
    await save();
    await generateAutoPosts(NOW);
    expect(await save({ requireApproval: true })).toEqual({ cancelled: 0 });
    expect((await posts())[0]!.status).toBe("a_valider");
    expect(await save({ enabled: false })).toEqual({ cancelled: 1 });
    expect((await posts())[0]!.status).toBe("annule");
    expect(await generateAutoPosts(NOW)).toBe(0);
  });

  it("autre jour choisi : l'ancien créneau est écarté, le nouveau préparé", async () => {
    await save();
    await generateAutoPosts(NOW);
    expect(await save({ weekdays: [4] })).toEqual({ cancelled: 1 });
    // Jeudi midi est à plus de deux jours : préparé à partir de mardi midi.
    expect(await generateAutoPosts(NOW)).toBe(0);
    expect(await generateAutoPosts(new Date("2026-10-06T11:00:00Z"))).toBe(1);
    expect((await posts()).map((p) => [p.status, p.scheduledAt.toISOString()])).toEqual([
      ["annule", "2026-10-07T10:00:00.000Z"],
      ["planifie", "2026-10-08T10:00:00.000Z"],
    ]);
  });

  it("corrigée ou écartée par une personne : les réglages n'y reviennent pas", async () => {
    await save();
    await generateAutoPosts(NOW);
    const [p] = await posts();
    await updatePost(A.ctx, p!.id, { networks: ["facebook"], caption: "Relu", scheduledAt: "2026-10-07T15:00" }, NOW);
    await save({ weekdays: [5], requireApproval: true });
    expect((await posts())[0]).toMatchObject({ status: "planifie", caption: "Relu", approvedBy: A.ctx.userId });
    await db.delete(P);
    await save();
    await generateAutoPosts(NOW);
    await cancelPost(A.ctx, (await posts())[0]!.id);
    expect(await generateAutoPosts(NOW)).toBe(0);
  });

  it("arrêt d'urgence : rien ne se prépare et rien ne part", async () => {
    await save();
    await generateAutoPosts(NOW);
    await setPaused(A.ctx, true, "essai");
    const later = new Date("2026-10-07T10:05:00Z");
    expect(await runSocialPublisher(later, "https://altair.test", db, meta)).toMatchObject({
      published: 0,
      waiting: 1,
    });
    expect((await posts())[0]!.lastError).toMatch(/Arrêt d'urgence/);
    await db.delete(P);
    expect(await generateAutoPosts(NOW)).toBe(0);
    await setPaused(A.ctx, false, "essai");
  });

  it("calendrier changé après la préparation : retenue avec sa raison, puis libre d'être validée (C04-211)", async () => {
    const X = schema.reservationExceptions;
    const at = new Date("2026-10-07T10:05:00Z");
    const send = () => runSocialPublisher(at, "https://altair.test", db, meta);
    const closure = (day: string) => ({
      organizationId: A.org.id,
      establishmentId: est,
      day,
      closed: true,
      createdBy: A.ctx.userId,
    });
    // Fermeture annoncée, puis retirée du calendrier.
    await db.insert(X).values(closure("2026-10-10"));
    await save();
    await generateAutoPosts(NOW);
    expect((await posts())[0]).toMatchObject({ source: "fermeture", status: "planifie" });
    await db.delete(X);
    expect(await send()).toMatchObject({ published: 0, waiting: 1 });
    expect((await posts())[0]).toMatchObject({
      status: "a_valider",
      lastError: expect.stringMatching(/n'est plus dans le calendrier/),
    });
    // Un jour ajouté : les dates du texte sont fausses.
    await db.delete(P);
    await db.insert(X).values(closure("2026-10-10"));
    await generateAutoPosts(NOW);
    await db.insert(X).values(closure("2026-10-11"));
    await send();
    expect((await posts())[0]!.lastError).toMatch(/dates de fermeture ont changé/);
    // Invitation à venir, et le restaurant ferme ce jour-là.
    await db.delete(P);
    await db.delete(X);
    await generateAutoPosts(NOW);
    expect((await posts())[0]!.source).toBe("photo");
    await db.insert(X).values(closure("2026-10-07"));
    await send();
    expect((await posts())[0]).toMatchObject({
      status: "a_valider",
      lastError: expect.stringMatching(/fermé ce jour/),
    });
    // Validée en connaissance de cause : elle n'est plus retenue.
    await approvePost(A.ctx, (await posts())[0]!.id);
    await send();
    expect((await posts())[0]!.status).not.toBe("a_valider");
  });

  it("photo retirée de la photothèque après la préparation : retenue, jamais partie seule (C04-216)", async () => {
    const M = schema.mediaAssets;
    await save();
    await generateAutoPosts(NOW);
    const photo = eq(M.id, (await posts())[0]!.mediaIds[0]!);
    await db.update(M).set({ archivedAt: NOW }).where(photo);
    const sent = await runSocialPublisher(new Date("2026-10-07T10:05:00Z"), "https://altair.test", db, meta);
    await db.update(M).set({ archivedAt: null }).where(photo);
    expect(sent).toMatchObject({ published: 0, waiting: 1 });
    expect((await posts())[0]).toMatchObject({
      status: "a_valider",
      lastError: expect.stringMatching(/photo a été retirée/),
    });
  });

  it("jamais d'invitation un jour fermé, ni pour une fête où le restaurant est fermé (C04-211)", async () => {
    const X = schema.reservationExceptions;
    const day = (d: string) => ({
      organizationId: A.org.id,
      establishmentId: est,
      day: d,
      closed: true,
      createdBy: A.ctx.userId,
    });
    await db.insert(X).values(day("2026-10-07"));
    await save({ srcClosures: false, srcSeasonal: true });
    expect(await generateAutoPosts(NOW)).toBe(0);
    // Saint-Valentin : préparée quand c'est ouvert, jamais quand le 14 février est fermé.
    const feb = new Date("2027-02-09T08:00:00Z");
    await save({ srcPhotos: false, srcSeasonal: true });
    expect(await generateAutoPosts(feb)).toBe(1);
    await db.delete(P);
    await db.insert(X).values(day("2027-02-14"));
    await save({ srcPhotos: false, srcClosures: false, srcSeasonal: true });
    expect(await generateAutoPosts(feb)).toBe(0);
    // Fermé le 24 décembre : les repas de fin d'année restent annoncés avant (C04-231).
    await db.insert(X).values(day("2026-12-24"));
    expect(await generateAutoPosts(new Date("2026-12-08T11:30:00Z"))).toBe(1);
    expect((await posts())[0]!.caption).toContain("Les fêtes de fin d'année approchent");
  });

  it("fête un jour de repos habituel : pas annoncée, sauf ouverture notée sur la fiche Google (C04-229, C04-230)", async () => {
    const RS = schema.reservationServices,
      IC = schema.integrationConnections;
    const feb = new Date("2027-02-09T08:00:00Z"); // la Saint-Valentin 2027 est un dimanche
    await db.insert(RS).values({
      organizationId: A.org.id,
      establishmentId: est,
      name: "Dîner",
      weekdays: [2, 3, 4, 5, 6],
      firstTime: "19:00",
      lastTime: "21:00",
    });
    const onlySeason = { srcPhotos: false, srcClosures: false, srcSeasonal: true };
    await save(onlySeason);
    expect(await generateAutoPosts(feb)).toBe(0);
    const google = async (day: string, closed: boolean) => {
      await db.delete(IC).where(eq(IC.provider, "google_business"));
      await db.insert(IC).values({
        organizationId: A.org.id,
        establishmentId: est,
        provider: "google_business",
        status: "connected",
        publicConfig: { insights: { info: { specialDays: [{ date: day, closed, open: "19:00", close: "23:00" }] } } },
      });
    };
    await google("2027-02-14", false);
    expect(await generateAutoPosts(feb)).toBe(1);
    expect((await posts())[0]).toMatchObject({ source: "saison", status: "planifie" });
    // Horaires changés avant l'envoi : retenue.
    await google("2027-02-14", true);
    const at = new Date("2027-02-10T11:05:00Z");
    expect(await runSocialPublisher(at, "https://altair.test", db, meta)).toMatchObject({ published: 0, waiting: 1 });
    expect((await posts())[0]!.lastError).toMatch(/fermé pour la Saint-Valentin/);
    // Jour marqué fermé sur Google seulement : pas d'invitation ce jour-là.
    await db.delete(P);
    await google("2026-10-07", true);
    await save({ srcClosures: false });
    expect(await generateAutoPosts(NOW)).toBe(0);
    // La fermeture elle-même est annoncée si la source est choisie (C04-371).
    await save();
    expect(await generateAutoPosts(NOW)).toBe(1);
    expect((await posts())[0]).toMatchObject({ source: "fermeture", sourceKey: "2026-10-07" });
    await db.delete(P);
    await db.delete(IC).where(eq(IC.provider, "google_business"));
    await db.delete(RS);
  });

  it("jour rouvert dans HACCP : ce n'est plus une fermeture (C04-230)", async () => {
    const H = schema.haccpDaySettings;
    const where = { organizationId: A.org.id, establishmentId: est };
    await db.insert(H).values({ ...where, closures: [{ from: "2026-10-07", to: "2026-10-08", label: null }] });
    expect(await closedDays(A.org.id, est, "2026-10-06", "2026-10-09", db)).toEqual(["2026-10-07", "2026-10-08"]);
    await db.update(H).set({ openDays: ["2026-10-07"] });
    expect(await closedDays(A.org.id, est, "2026-10-06", "2026-10-09", db)).toEqual(["2026-10-08"]);
    await db.delete(H);
  });

  it("photo écartée : elle attend son tour, la suivante est proposée (C04-233)", async () => {
    await save({ srcClosures: false });
    await generateAutoPosts(NOW);
    const first = (await posts())[0]!;
    await cancelPost(A.ctx, first.id);
    await generateAutoPosts(new Date("2026-10-13T08:00:00Z"));
    const second = (await posts())[1]!;
    expect(second.source).toBe("photo");
    expect(second.mediaIds).not.toEqual(first.mediaIds);
  });

  it("réglages refusés avec une phrase claire, et écriture tracée", async () => {
    await expect(save({ networks: [] })).rejects.toThrow(/au moins un réseau/);
    await expect(save({ weekdays: [] })).rejects.toThrow(/au moins un jour/);
    await expect(save({ time: "25:00" })).rejects.toThrow(/Heure incomplète/);
    await expect(save({ srcPhotos: false, srcClosures: false })).rejects.toThrow(/au moins une source/);
    const L = schema.auditLog;
    const rows = await db
      .select()
      .from(L)
      .where(and(eq(L.organizationId, A.org.id), eq(L.action, "social.auto_save")));
    expect(rows.length).toBeGreaterThan(5);
  });
});
