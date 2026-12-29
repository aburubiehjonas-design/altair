/** Marketing › Aujourd'hui (v0.634, audit Marketing lot 1) : chiffres lus, avis à relire, isolation, jamais de 0 inventé. */
import { avisChange } from "@/lib/reputation/avis-change";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { REVIEW_GONE } from "@/lib/google/moderation";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { failedPosts } from "@/lib/services/marketing/social-suivi";
import { marketingToday } from "@/lib/services/marketing/today";
import { listReviews } from "@/lib/services/marketing/reputation-lecture";
import { applyClubGroups } from "@/lib/services/marketing/group-bookings";
import { marketingMonthlyReport } from "@/lib/services/marketing/monthly-report";
import { reportMailText } from "@/lib/marketing/monthly-report";
import { createLead } from "@/lib/services/marketing/commercial";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const TODAY = "2026-12-19";
const NOW = new Date("2026-12-19T10:00:00Z");

async function review(rating: number, reviewedOn: string, extra: Partial<typeof schema.reviews.$inferInsert> = {}) {
  const [r] = await db
    .insert(schema.reviews)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "google",
      reviewedOn,
      rating,
      author: `Client ${rating}`,
      text: `Avis ${rating} étoiles`,
      fingerprint: `fp-${Math.random()}`,
      createdBy: A.userId,
      ...extra,
    })
    .returning();
  return r!;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Jour");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Jour SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Jour" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Marketing › Aujourd'hui", () => {
  it("sans avis ni Google : données manquantes, alerte de connexion, aucun 0 inventé", async () => {
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.rating).toBeNull();
    expect(t.views).toBeNull();
    expect(t.newThisWeek).toBeNull(); // affichait « 0 » (C12-301)
    expect(t.toReviewCount).toBe(0);
    expect(t.alerts.some((a) => a.href === "/administration/connexions")).toBe(true);
  });

  it("clients sans réponse : réservations à confirmer et demandes de groupe, jamais le passé ni un autre restaurant (C04-259)", async () => {
    const own = { organizationId: A.ctx.organizationId, establishmentId: est };
    const R = schema.reservations;
    const booking = (day: string, status: "en_attente" | "confirmee") => ({
      ...own,
      day,
      time: "20:00",
      startsAt: new Date(`${day}T19:00:00Z`),
      endsAt: new Date(`${day}T21:00:00Z`),
      covers: 2,
      name: "Client fictif",
      status,
      source: "google" as const,
      createdBy: A.userId,
    });
    await db
      .insert(R)
      .values([
        booking("2026-12-18", "en_attente"),
        booking("2026-12-21", "confirmee"),
        booking("2026-12-22", "en_attente"),
      ]);
    const lead = (title: string, eventDate: string | null) =>
      createLead(A.ctx, { establishmentId: est, title, contactName: "Contact fictif", eventDate });
    await lead("Passée", "2026-12-01");
    const texts = async (ctx = A.ctx) =>
      (await marketingToday(ctx, est, TODAY, NOW)).alerts.filter((a) => /confirmer|rappeler/.test(a.text));
    expect(await texts()).toMatchObject([
      { tone: "warning", text: "1 réservation à confirmer : le client attend votre réponse." },
    ]);
    await db.insert(R).values(booking(TODAY, "en_attente"));
    await lead("Séminaire", null);
    const t = await texts();
    expect(t).toMatchObject([
      { tone: "danger", text: "2 réservations à confirmer dès aujourd'hui : les clients attendent votre réponse." },
      { tone: "warning", text: "1 demande de groupe à rappeler." },
    ]);
    expect(t[0]!.href).toContain(TODAY);
    expect(t[1]!.href).toMatch(/demande=[0-9a-f-]{36}#/);
    // Le midi est passé : ce client n'attend plus de réponse, celui du soir si (C04-395).
    await db.insert(R).values({ ...booking(TODAY, "en_attente"), startsAt: new Date(NOW.getTime() - 60_000) });
    expect((await texts())[0]).toMatchObject({ text: expect.stringMatching(/^2 réservations à confirmer/) });
    // Sans le droit d'y répondre, rien n'est demandé.
    expect(await texts({ ...A.ctx, role: "viewer" })).toEqual([]);
    await db.delete(R);
    await db.delete(schema.leads);
  });

  it("note, avis de la semaine, avis 1-2 ★ à relire, réponse publiée avec @[Prénom] signalée", async () => {
    await review(5, "2026-12-18");
    await review(4, "2026-10-01");
    const low = await review(1, "2026-12-17");
    await review(2, "2026-12-16", { replyText: "Merci", repliedAt: NOW });
    await review(5, "2026-12-10", {
      replyText: "Bonjour @[Prénom], merci !",
      repliedAt: NOW,
      externalName: "accounts/1/locations/1/reviews/x",
    });
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.rating).toMatchObject({ count: 5, average: "3.4" });
    expect(t.newThisWeek).toBe(3);
    expect(t.toReviewCount).toBe(1);
    expect(t.toReview.map((r) => r.id)).toEqual([low.id]);
    expect(t.broken).toBe(1);
    // Sur téléphone, l'alerte ouvre l'avis à corriger : la page des réponses est gardée pour l'ordinateur (tour 18).
    const broken = t.alerts.find((a) => a.href === "/reputation/reponses");
    expect(broken?.appHref).toMatch(/^\/reputation\/[0-9a-f-]{36}$/);
  });

  it("correction retenue d'une réponse déjà en ligne : comptée et montrée", async () => {
    const r = await review(5, "2026-12-01", { replyText: "Merci à vous", repliedAt: NOW });
    const avant = await marketingToday(A.ctx, est, TODAY, NOW);
    const [p] = await db
      .insert(schema.reviewPublications)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        reviewId: r.id,
        rating: 5,
        text: "Merci, café offert",
        replaces: "Merci à vous",
        status: "blocked",
        scheduledFor: NOW,
      })
      .returning();
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.toReviewCount).toBe(avant.toReviewCount + 1);
    expect(t.toReview.map((x) => x.id)).toContain(r.id);
    await db.delete(schema.reviewPublications).where(eq(schema.reviewPublications.id, p!.id));
    await db.delete(schema.reviews).where(eq(schema.reviews.id, r.id));
  });

  it("droits et isolation", async () => {
    await expect(marketingToday(B.ctx, est, TODAY, NOW)).rejects.toThrow(PermissionDeniedError);
  });

  it("v0.684.0 : groupes du Club à valider et les trois prochains", async () => {
    const g = {
      day: "2026-12-24",
      time: "20:00",
      service: "diner" as const,
      state: "confirmee" as const,
      toValidate: false,
      pax: 18,
      freePax: 0,
      agency: "Agence Exemple",
      groupName: "Anniversaire",
      menu: "Menu",
      pricePerPax: "30.00",
      totalTtc: "540.00",
    };
    await applyClubGroups(
      A.ctx,
      est,
      {
        groups: [
          { ...g, externalRef: "T-1", toValidate: true },
          { ...g, externalRef: "T-2", day: "2026-12-26" },
          { ...g, externalRef: "T-3", day: "2026-12-10" },
        ],
      },
      "compte",
      NOW,
    );
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.groups).toMatchObject({ toValidate: 1 });
    expect(t.groups!.next.map((x) => [x.day, x.pax, x.toValidate])).toEqual([
      ["2026-12-24", 18, true],
      ["2026-12-26", 18, false],
    ]);
    expect(t.alerts.some((a) => a.text === "1 groupe à valider sous 48 h." && a.href.startsWith("/groupes"))).toBe(
      true,
    );
  });

  it("publications en échec et à valider en retard : rappelées, sauf anciennes ou déjà abandonnées (tour 17)", async () => {
    const post = async (status: string, scheduledAt: string, lastError: string | null = null) => {
      const [r] = await db
        .insert(schema.socialPosts)
        .values({
          organizationId: A.ctx.organizationId,
          establishmentId: est,
          source: "manuel",
          networks: ["instagram"],
          caption: status,
          scheduledAt: new Date(scheduledAt),
          status,
          lastError,
          publicToken: `jeton-${status}-${scheduledAt}`,
        })
        .returning({ id: schema.socialPosts.id });
      return r!.id;
    };
    const before = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
    const recent = await post("echec", before(2), "Refusée");
    await post("echec", before(9), "Refusée");
    await post("partiel", before(1));
    const late = await post("a_valider", before(3));
    // Oubliée depuis plus de 60 jours : ni l'accueil ni la page ne la montrent, le nombre ne la compte plus (C04-393).
    await post("a_valider", before(61));
    const failed = await failedPosts(A.ctx, est, NOW);
    expect(failed.map((p) => p.id)).toEqual([recent]);
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.alerts.find((a) => a.text.includes("en échec"))?.href).toBe(`/reseaux-sociaux/${recent}`);
    expect(t.toApprove).toBe(1);
    expect(t.posts.find((p) => p.id === late)?.waiting).toBe(false);
    // Tour 88 : programmée dont l'heure est passée (panne de Meta, nouvel essai à venir), elle ne disparaît plus.
    const attente = await post("planifie", before(0.02), "Instagram est en panne pour le moment.");
    const apres = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(apres.posts.find((p) => p.id === attente)).toMatchObject({ status: "planifie", waiting: true });
    // Trois à l'écran au plus ; les autres sont annoncées avec leur réseau (C12-302).
    expect(apres).toMatchObject({ morePosts: 0, morePostsOn: [] });
    const suite = [
      await post("planifie", before(-1)),
      await post("planifie", before(-2)),
      await post("planifie", before(-3)),
    ];
    const plein = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(plein.posts).toHaveLength(3);
    expect(plein).toMatchObject({ morePosts: 2, morePostsOn: [{ network: "instagram", day: "2026-12-22" }] });
    for (const id of [attente, ...suite]) await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, id));
    await expect(failedPosts(B.ctx, est, NOW)).rejects.toThrow(PermissionDeniedError);
  });

  it("réponses refusées pour de bon par Google : à relire, et le nombre suit toujours la liste (tour 23)", async () => {
    const start = await marketingToday(A.ctx, est, TODAY, NOW);
    const publication = async (
      reviewId: string,
      status: string,
      extra: Partial<typeof schema.reviewPublications.$inferInsert> = {},
    ) =>
      db.insert(schema.reviewPublications).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        reviewId,
        rating: 1,
        text: "Merci pour votre avis.",
        status,
        updatedAt: NOW,
        ...extra,
      });
    const stopped = await review(1, "2026-06-01", { author: "Arrêtée" });
    await publication(stopped.id, "failed", { lastError: "Refusée" });
    // Pas à relire : un nouvel essai est prévu, l'avis a été supprimé chez Google, une personne a déjà répondu.
    await publication((await review(1, "2026-06-02")).id, "failed", { nextAttemptAt: NOW });
    await publication((await review(1, "2026-06-03")).id, "failed", { lastError: REVIEW_GONE });
    await publication((await review(1, "2026-06-04", { replyText: "Répondu à la main" })).id, "blocked");
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.toReviewCount).toBe(start.toReviewCount + 1);
    expect(t.toReview.map((r) => r.author)).toContain("Arrêtée");
    // Le bouton d'Aujourd'hui ouvre exactement ces avis.
    // Même jour que NOW : après le 18/01/2027, l'horloge réelle sortait ces réponses des 30 jours (tour 95).
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const list = await listReviews(A.ctx, { selection: est, filter: "a_relire" }, TODAY).finally(() =>
      vi.useRealTimers(),
    );
    expect(list.rows.map((r) => r.author)).toContain("Arrêtée");
    expect(list.rows.some((r) => r.reviewedOn === "2026-06-02" || r.reviewedOn === "2026-06-04")).toBe(false);
  });

  it("réponse d'ALTAIR disparue de Google : à relire pendant une semaine (C04-386)", async () => {
    const start = await marketingToday(A.ctx, est, TODAY, NOW);
    const disparue = async (author: string, days: number, lastError: string | null = null) => {
      const r = await review(5, "2026-05-01", { author, replyText: "Merci !", repliedAt: NOW, replyOrigin: "auto" });
      await db.insert(schema.reviewPublications).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        reviewId: r.id,
        rating: 5,
        text: "Merci !",
        status: "published",
        googleReplyState: "DELETED",
        lastError,
        updatedAt: new Date(NOW.getTime() - days * 86_400_000),
      });
    };
    await disparue("Disparue", 1);
    await disparue("Ancienne", 8);
    await disparue("Avis supprimé", 1, REVIEW_GONE);
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.toReviewCount).toBe(start.toReviewCount + 1);
    await db.delete(schema.reviews).where(eq(schema.reviews.reviewedOn, "2026-05-01"));
  });

  it("avis baissé à 1-2 ★ après la réponse : à relire jusqu'à la nouvelle réponse (tour 90)", async () => {
    const start = await marketingToday(A.ctx, est, TODAY, NOW);
    const jours = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
    const avis = (author: string, rating: number, repliedAt: Date, externalUpdatedAt: Date) =>
      review(rating, "2026-03-01", { author, replyText: "Merci pour vos 5 étoiles !", repliedAt, externalUpdatedAt });
    const baisse = await avis("Baissé", 1, jours(10), jours(2));
    // Rien à relire : réponse plus récente, avis resté bon, changement ancien, date de Google juste après la réponse.
    await avis("Répondu depuis", 1, jours(1), jours(2));
    await avis("Toujours bon", 5, jours(10), jours(2));
    await avis("Ancien", 1, jours(40), jours(30));
    await avis("Même instant", 1, jours(2), new Date(jours(2).getTime() + 60_000));
    const t = await marketingToday(A.ctx, est, TODAY, NOW);
    expect(t.toReviewCount).toBe(start.toReviewCount + 1);
    const row = async () => (await db.select().from(schema.reviews).where(eq(schema.reviews.id, baisse.id)))[0]!;
    expect(avisChange(await row(), NOW)).toBe(true);
    await db.update(schema.reviews).set({ repliedAt: NOW }).where(eq(schema.reviews.id, baisse.id));
    expect(avisChange(await row(), NOW)).toBe(false);
    expect((await marketingToday(A.ctx, est, TODAY, NOW)).toReviewCount).toBe(start.toReviewCount);
  });

  it("actualités Google arrêtées : rappelées, sauf si un nouvel essai est prévu (tour 24)", async () => {
    const actualite = async (status: string, nextAttemptAt: Date | null = null) => {
      const [r] = await db
        .insert(schema.googlePosts)
        .values({
          organizationId: A.ctx.organizationId,
          establishmentId: est,
          source: "manuel",
          generator: "humain",
          summary: "Une actualité d'essai.",
          publicToken: `actualite-${Math.random()}`,
          scheduledFor: NOW,
          status,
          nextAttemptAt,
        })
        .returning({ id: schema.googlePosts.id });
      return r!.id;
    };
    const alert = async (word = "non partie") =>
      (await marketingToday(A.ctx, est, TODAY, NOW)).alerts.find(
        (a) => a.text.includes("actualité") && a.text.includes(word),
      );
    await actualite("echec", new Date(NOW.getTime() + 3_600_000));
    expect(await alert("à valider")).toBeUndefined();
    const draft = await actualite("brouillon");
    expect(await alert()).toBeUndefined();
    // À valider avant son heure, sinon elle expire (C04-261).
    expect(await alert("à valider")).toMatchObject({
      text: "1 actualité Google à valider avant l'heure prévue.",
      href: `/reputation/actualites/${draft}`,
    });
    // Retenue à son heure : « avant l'heure prévue » n'était plus possible (C04-377).
    await db
      .update(schema.googlePosts)
      .set({ scheduledFor: new Date(NOW.getTime() - 3_600_000), lastError: "Restaurant fermé." })
      .where(eq(schema.googlePosts.id, draft));
    expect((await alert("à valider"))!.text).toBe(
      "1 actualité Google à valider sous 24 h : l'heure prévue est passée.",
    );
    const stopped = await actualite("echec");
    expect(await alert()).toMatchObject({
      text: "1 actualité Google non partie : corriger ou relancer.",
      href: `/reputation/actualites/${stopped}`,
    });
    await actualite("bloque");
    expect(await alert()).toMatchObject({
      text: "2 actualités Google non parties : corriger ou relancer.",
      href: `/reputation/actualites?e=${est}#en-echec`,
    });
  });

  it("publication automatique Google en pause : rappelée tant qu'elle n'est pas réactivée (tour 67)", async () => {
    const R = schema.reviewAutopublish,
      S = schema.googlePostSettings;
    const paused = async (ctx = A.ctx) =>
      (await marketingToday(ctx, est, TODAY, NOW)).alerts.filter((a) => a.text.includes("en pause")).map((a) => a.href);
    const level = (enabled: boolean) => ({ enabled, delayMinutes: 60 });
    const levels = (on: boolean) => ({
      "5": level(on),
      "4": level(false),
      "3": level(false),
      "2": level(false),
      "1": level(false),
    });
    const ids = { organizationId: A.ctx.organizationId, establishmentId: est };
    await db.insert(R).values({ ...ids, levels: levels(true) });
    await db.insert(S).values({ ...ids, enabled: true, autopublish: true, confirmation: "oui", updatedBy: A.userId });
    expect(await paused()).toEqual([]);
    await db.update(R).set({ pausedReason: "Droits retirés." }).where(eq(R.establishmentId, est));
    await db.update(S).set({ pausedReason: "Droits retirés." }).where(eq(S.establishmentId, est));
    expect(await paused()).toEqual(["/reputation/reponses", "/reputation/actualites/reglages"]);
    // Compte de la personne qui avait tout réglé supprimé : plus rien ne se prépare, et aucune notification ne le disait (tour 68).
    await db.update(S).set({ pausedReason: null, updatedBy: null }).where(eq(S.establishmentId, est));
    const texts = async () => (await marketingToday(A.ctx, est, TODAY, NOW)).alerts.map((a) => a.text);
    expect((await texts()).filter((t) => t.startsWith("Actualités Google"))).toEqual([
      "Actualités Google : plus rien ne se prépare. Réglages à enregistrer de nouveau.",
    ]);
    await db.update(S).set({ enabled: false }).where(eq(S.establishmentId, est));
    expect((await texts()).some((t) => t.startsWith("Actualités Google"))).toBe(false);
    await db.update(S).set({ enabled: true, updatedBy: A.userId }).where(eq(S.establishmentId, est));
    // Automatique éteint depuis par une personne : plus rien à reprendre.
    await db
      .update(R)
      .set({ levels: levels(false) })
      .where(eq(R.establishmentId, est));
    await db.update(S).set({ autopublish: false }).where(eq(S.establishmentId, est));
    expect(await paused()).toEqual([]);
    await db.delete(R).where(eq(R.establishmentId, est));
    await db.delete(S).where(eq(S.establishmentId, est));
  });

  it("accès Google coupé : une panne à réparer, pas une fiche jamais reliée (tour 31)", async () => {
    const IC = schema.integrationConnections;
    const rows = await db
      .insert(IC)
      .values([
        {
          organizationId: A.ctx.organizationId,
          provider: "google_account",
          status: "error",
          secretEnc: "x",
          publicConfig: {},
        },
        {
          organizationId: A.ctx.organizationId,
          establishmentId: est,
          provider: "google_business",
          status: "connected",
          publicConfig: { locationName: "locations/1" },
        },
      ])
      .returning({ id: IC.id });
    const texts = (await marketingToday(A.ctx, est, TODAY, NOW)).alerts.map((a) => `${a.tone} ${a.text}`);
    expect(texts.filter((t) => t.startsWith("danger Google : connexion coupée"))).toHaveLength(1);
    expect(texts.some((t) => t.includes("Fiche Google non reliée"))).toBe(false);
    const r = await marketingMonthlyReport(A.ctx, est, "2026-11");
    expect(r.googleLost).toBe(true);
    const mail = reportMailText(r, null, "Le Jour").text;
    expect(mail).toContain("connexion Google coupée");
    expect(mail).not.toContain("non reliée");
    for (const { id } of rows) await db.delete(IC).where(eq(IC.id, id));
  });

  it("fiche refusée par Google alors que le compte est relié : signalée tant qu'elle n'est pas relue (tour 69)", async () => {
    const IC = schema.integrationConnections;
    const org = { organizationId: A.ctx.organizationId };
    const cfg = { locationName: "locations/1", rating: { average: 4.5, total: 10, at: NOW.toISOString() } };
    const [account, listing] = await db
      .insert(IC)
      .values([
        {
          ...org,
          provider: "google_account",
          status: "connected",
          secretEnc: "x",
          publicConfig: { businessProfile: true },
        },
        { ...org, establishmentId: est, provider: "google_business", status: "connected", publicConfig: cfg },
      ])
      .returning({ id: IC.id });
    const google = async () =>
      (await marketingToday(A.ctx, est, TODAY, NOW)).alerts
        .map((a) => a.text)
        .filter((t) => /^(Google|Fiche Google)/.test(t));
    expect(await google()).toEqual([]);
    // Échec passager, dernière lecture récente : rien à dire.
    await db.update(IC).set({ lastError: "Quota atteint." }).where(eq(IC.id, listing!.id));
    expect(await google()).toEqual([]);
    await db
      .update(IC)
      .set({ publicConfig: { ...cfg, accessAlertAt: NOW.toISOString() } })
      .where(eq(IC.id, listing!.id));
    expect(await google()).toEqual(["Google : cette fiche n'est plus lue, avis et vues ne se mettent plus à jour."]);
    for (const { id } of [account!, listing!]) await db.delete(IC).where(eq(IC.id, id));
  });

  it("Xiaohongshu : heure passée ou à valider, rappelé à la personne qui publie (tour 69)", async () => {
    const X = schema.xiaohongshuPosts,
      F = schema.xiaohongshuProfiles;
    const ids = { organizationId: A.ctx.organizationId, establishmentId: est };
    const xhs = async (ctx = A.ctx) =>
      (await marketingToday(ctx, est, TODAY, NOW)).alerts.filter((a) => a.text.startsWith("Xiaohongshu"));
    const post = async (status: string, at: string) =>
      (
        await db
          .insert(X)
          .values({
            ...ids,
            kind: "plat",
            label: "Plat",
            title: "菜",
            body: "菜",
            mediaIds: [ids.establishmentId],
            scheduledAt: new Date(at),
            status,
          })
          .returning({ id: X.id })
      )[0]!.id;
    const late = await post("prete", "2026-12-18T10:00:00Z");
    await post("prete", "2026-12-20T10:00:00Z");
    // Compte pas relié : la publication ne peut pas partir, rien à rappeler.
    expect(await xhs()).toEqual([]);
    await db.insert(F).values({ ...ids, accountName: "Le Jour", accountKey: "lejour" });
    expect(await xhs()).toMatchObject([
      {
        text: "Xiaohongshu : une publication attend d'être publiée, son heure est passée.",
        href: `/xiaohongshu/publier/${late}`,
      },
    ]);
    await post("prete", "2026-12-19T09:00:00Z");
    await post("a_valider", "2026-12-21T10:00:00Z");
    await post("a_valider", "2026-12-17T10:00:00Z");
    // Programmée sur le site officiel : à confirmer une fois l'heure passée, pas avant (tour 71).
    const there = await post("programmee", "2026-12-18T11:00:00Z");
    await post("programmee", "2026-12-22T11:00:00Z");
    expect(await xhs()).toMatchObject([
      {
        text: "Xiaohongshu : 2 publications attendent d'être publiées, leur heure est passée.",
        href: "/xiaohongshu",
      },
      { text: "Xiaohongshu : 1 publication à valider.", href: "/xiaohongshu" },
      {
        text: "Xiaohongshu : une publication non validée, son heure est passée. À modifier ou annuler.",
        href: "/xiaohongshu",
      },
      {
        text: "Xiaohongshu : une publication programmée a dû paraître, à confirmer.",
        href: `/xiaohongshu/publier/${there}`,
      },
    ]);
    const readOnly = {
      ...A.ctx,
      role: "viewer",
      permissions: new Set(["marketing.view", "reviews.view"]),
    } as typeof A.ctx;
    expect(await xhs(readOnly)).toEqual([]);
    await db.delete(X).where(eq(X.establishmentId, est));
    await db.delete(F).where(eq(F.establishmentId, est));
  });

  it("comptes à relier : seulement ce que la personne voit, et à qui s'adresser sans le droit de relier (tour 70)", async () => {
    const as = (...permissions: string[]) =>
      ({ ...A.ctx, role: "viewer", permissions: new Set(permissions) }) as typeof A.ctx;
    const texts = async (ctx: typeof A.ctx) =>
      (await marketingToday(ctx, est, TODAY, NOW)).alerts
        .filter((a) => a.href === "/administration/connexions")
        .map((a) => a.text);
    const google = "Fiche Google non reliée : avis et vues ne se mettent pas à jour.";
    const meta = "Instagram / Facebook non reliés.";
    expect(await texts(A.ctx)).toEqual([google, meta]);
    expect(await texts(as("marketing.view"))).toEqual([`${meta} Prévenez la direction.`]);
    expect(await texts(as("reviews.view"))).toEqual([`${google} Prévenez la direction.`]);
    expect(await texts(as("reviews.view", "connect.manage"))).toEqual([google]);
  });
});
