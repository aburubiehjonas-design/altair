/** Rapport marketing du mois (v0.635, audit Marketing lot 2, MKX-14) : chiffres lus, envoi à la personne qui le demande, une fois. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  marketingMonthlyReport,
  monthlyReportSetting,
  runMonthlyMarketingReports,
  setMonthlyReport,
} from "@/lib/services/marketing/monthly-report";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { marketingToday } from "@/lib/services/marketing/today";
import { reportLines } from "@/lib/marketing/monthly-report";
import { STAMP_LABEL } from "@/lib/services/reservations/visits";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

async function review(rating: number, reviewedOn: string, replied = false) {
  await db.insert(schema.reviews).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    source: "google",
    reviewedOn,
    rating,
    author: "Client",
    text: "Avis",
    fingerprint: `fp-${Math.random()}`,
    createdBy: A.userId,
    ...(replied ? { replyText: "Merci", repliedAt: new Date() } : {}),
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mois", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Autre", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Mois SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Mois" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("rapport marketing du mois", () => {
  it("avis du mois, comparaison, Google non relié dit, isolation", async () => {
    await review(5, "2026-11-03", true);
    await review(4, "2026-11-20");
    await review(1, "2026-11-25", true);
    await review(5, "2026-10-02");
    await review(5, "2026-12-01");
    const r = await marketingMonthlyReport(A.ctx, est, "2026-11");
    expect(r.reviews).toMatchObject({ count: 3, previous: 1, replied: 2, low: 1, average: "3.3", complete: null });
    expect(r.fiche).toBeNull();
    expect(r.ficheMissing).toBe(false);
    expect(r.social).toEqual({ published: 0, failed: 0, partial: 0, xiaohongshu: 0 });
    expect(r.googlePosts).toBe(0);
    await expect(marketingMonthlyReport(B.ctx, est, "2026-11")).rejects.toThrow();
    await expect(marketingMonthlyReport(A.ctx, est, "2026-13")).rejects.toThrow("Mois invalide");
  });

  it("fidélité et publicité du mois : lues, et rien d'inventé quand rien n'a été lu (C04-333, C04-334)", async () => {
    const titles = async () => reportLines(await marketingMonthlyReport(A.ctx, est, "2026-08"));
    expect((await titles()).some((s) => /Fidélité|Publicité/.test(s.title))).toBe(false);
    const own = { organizationId: A.ctx.organizationId, establishmentId: est };
    const [c] = await db
      .insert(schema.customers)
      .values({ organizationId: A.ctx.organizationId, lastName: "Fidèle" })
      .returning();
    const at = new Date("2026-08-12T10:00:00Z");
    const loyal = { ...own, customerId: c!.id };
    await db.insert(schema.loyaltyCards).values({ ...loyal, code: "T".repeat(24), source: "equipe", createdAt: at });
    await db.insert(schema.loyaltyEvents).values([
      { ...loyal, kind: "ajustement", visits: 1, label: STAMP_LABEL, createdAt: at },
      // 1er septembre à Paris : pas ce mois-là.
      { ...loyal, kind: "ajustement", visits: 1, label: STAMP_LABEL, createdAt: new Date("2026-08-31T22:30:00Z") },
      { ...loyal, kind: "ajustement", visits: 2, label: "Correction", createdAt: at },
      { ...loyal, kind: "recompense", visits: -10, label: "Café", createdAt: at },
    ]);
    const ad = { ...own, platform: "meta", currency: "EUR" };
    await db.insert(schema.adSpendDays).values([
      { ...ad, day: "2026-08-01", spend: "10.10", clicks: 3 },
      { ...ad, day: "2026-08-31", spend: "20.20", clicks: 4 },
      { ...ad, day: "2026-09-01", spend: "99.00", clicks: 9 },
    ]);
    const lines = async (t: RegExp) => (await titles()).find((s) => t.test(s.title))?.lines;
    expect(await lines(/Fidélité/)).toEqual(["1 nouvelle carte", "1 tampon donné", "1 récompense remise"]);
    expect((await lines(/Publicité/))!.join(" ").replace(/\s/g, " ")).toBe("Dépense lue chez Meta : 30,30 € 7 clics");
  });

  it("campagnes e-mail envoyées dans le mois, à l'heure de Paris, avec leurs désabonnements", async () => {
    const own = { organizationId: A.ctx.organizationId, establishmentId: est, createdBy: A.userId };
    const text = { segment: "accord", subject: "Jazz", body: "Soirée jazz jeudi" };
    const [nov] = await db
      .insert(schema.marketingCampaigns)
      .values([
        {
          ...own,
          ...text,
          title: "Nov",
          status: "envoyee",
          sentAt: new Date("2026-11-30T22:30:00Z"),
          recipientsCount: 2,
        },
        {
          ...own,
          ...text,
          title: "Déc",
          status: "envoyee",
          sentAt: new Date("2026-11-30T23:30:00Z"),
          recipientsCount: 9,
        },
        { ...own, ...text, title: "Brouillon" },
      ])
      .returning();
    await db.insert(schema.campaignRecipients).values(
      [new Date(), null].map((unsubscribedAt, i) => ({
        organizationId: A.ctx.organizationId,
        campaignId: nov!.id,
        email: `c${i}@exemple.fr`,
        unsubscribeTokenHash: `h${i}`,
        unsubscribedAt,
      })),
    );
    expect((await marketingMonthlyReport(A.ctx, est, "2026-11")).newsletter).toEqual({
      campaigns: 1,
      recipients: 2,
      unsubscribed: 1,
    });
  });

  it("actualités Google et Xiaohongshu parues dans le mois, à l'heure de Paris (C04-257)", async () => {
    const own = { organizationId: A.ctx.organizationId, establishmentId: est };
    // 30/11 à 23 h 30 à Paris : novembre ; 1er décembre à 0 h 30 à Paris : plus novembre.
    const inNov = new Date("2026-11-30T22:30:00Z"),
      inDec = new Date("2026-11-30T23:30:00Z");
    await db.insert(schema.googlePosts).values(
      (
        [
          ["publie", inNov],
          ["publie", inDec],
          ["brouillon", null],
        ] as const
      ).map(([status, publishedAt], i) => ({
        ...own,
        source: "manuel",
        generator: "humain",
        summary: "Plat du jour",
        publicToken: `rapport-${i}`,
        scheduledFor: inNov,
        status,
        publishedAt,
      })),
    );
    await db.insert(schema.xiaohongshuPosts).values({
      ...own,
      kind: "plat",
      label: "Plat du jour",
      title: "测试",
      body: "测试",
      mediaIds: ["00000000-0000-4000-8000-000000000001"],
      scheduledAt: inNov,
      status: "publiee",
      publishedAt: inNov,
    });
    const r = await marketingMonthlyReport(A.ctx, est, "2026-11");
    expect(r.googlePosts).toBe(1);
    expect(r.social).toMatchObject({ published: 0, xiaohongshu: 1 });
  });

  it("envoi : seulement sur demande, à la personne, un mois une fois, droit marketing.manage pour activer", async () => {
    await expect(setMonthlyReport(as("viewer"), est, true)).rejects.toThrow(PermissionDeniedError);
    // Aucune adresse d'envoi : l'écran doit le dire, rien ne partirait.
    expect((await setMonthlyReport(A.ctx, est, false)).mailReady).toBe(false);
    const mails = () =>
      db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.ctx.organizationId));
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "comptoir@example.com", senderName: "Le Mois", appUrl: "http://localhost:3000" },
    });
    // L'écran annonce ce qui va vraiment se passer : le mois écoulé part tout de suite, sauf le 1er avant 8 h.
    expect(await setMonthlyReport(A.ctx, est, true, new Date("2026-12-15T10:00:00Z"))).toEqual({
      mailReady: true,
      sendsNow: "2026-11",
      wait: null,
    });
    // Le soir, il part le lendemain matin ; la veille du 1er, c'est l'envoi normal du 1er (C16-175).
    const settle = async (at: string) => {
      const r = await setMonthlyReport(A.ctx, est, true, new Date(at));
      return [r.sendsNow, r.wait];
    };
    expect(await settle("2026-12-15T21:00:00Z")).toEqual(["2026-11", "demain matin"]);
    expect(await settle("2026-12-15T05:00:00Z")).toEqual(["2026-11", "ce matin"]);
    expect((await settle("2026-12-31T21:00:00Z"))[0]).toBeNull();
    expect(await setMonthlyReport(A.ctx, est, true, new Date("2026-12-01T06:00:00Z"))).toMatchObject({
      sendsNow: null,
    });
    await setMonthlyReport(A.ctx, est, false);
    // Pas demandé : rien ne part.
    expect(await runMonthlyMarketingReports("2026-12-01", "09:00", "http://localhost:3000")).toEqual({
      sent: 0,
      skipped: 0,
    });
    await setMonthlyReport(A.ctx, est, true);
    expect(await monthlyReportSetting(A.ctx, est)).toMatchObject({
      by: A.userId,
      mine: true,
      last: null,
      receives: true,
    });
    // Une personne qui n'a plus accès au restaurant ne reçoit plus rien : la page ne dit pas le contraire (tour 28).
    const M = schema.memberships;
    const own = eq(M.userId, A.userId);
    await db.update(M).set({ allEstablishments: false }).where(own);
    expect((await monthlyReportSetting(A.ctx, est)).receives).toBe(false);
    await db.update(M).set({ allEstablishments: true }).where(own);
    // Rattrapage : ni la nuit ni le soir (C16-175).
    for (const t of ["00:05", "07:59", "20:00", "23:30"])
      expect((await runMonthlyMarketingReports("2026-12-02", t, null)).sent).toBe(0);
    // Le 1er avant 8 h : pas encore.
    expect((await runMonthlyMarketingReports("2026-12-01", "07:45", null)).sent).toBe(0);
    expect((await runMonthlyMarketingReports("2026-12-01", "08:00", "http://localhost:3000")).sent).toBe(1);
    expect((await runMonthlyMarketingReports("2026-12-02", "08:00", "http://localhost:3000")).sent).toBe(0);
    const sent = await mails();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.toEmail).toMatch(/^mois-\d+@test\.local$/);
    expect(sent[0]!.subject).toBe("Marketing de novembre 2026 · Le Mois");
    expect(sent[0]!.text).toContain("3 avis reçus");
    expect(sent[0]!.text).toContain("/marketing-aujourdhui/rapport?");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "marketing.monthly_report_sent"),
        ),
      );
    expect(audit).toHaveLength(1);
    await setMonthlyReport(A.ctx, est, false);
    expect((await monthlyReportSetting(A.ctx, est)).by).toBeNull();
    expect((await runMonthlyMarketingReports("2027-01-01", "09:00", null)).sent).toBe(0);
  });

  it("page restée ouverte : arrêter le résumé ne coupe pas celui qu'un collègue a repris depuis (tour 53)", async () => {
    const RS = schema.reputationSettings;
    await setMonthlyReport(A.ctx, est, true);
    await db.update(RS).set({ monthlyReportBy: B.userId }).where(eq(RS.establishmentId, est));
    await setMonthlyReport(A.ctx, est, false);
    expect((await monthlyReportSetting(A.ctx, est)).by).toBe(B.userId);
    await setMonthlyReport(A.ctx, est, true);
    await setMonthlyReport(A.ctx, est, false);
    expect((await monthlyReportSetting(A.ctx, est)).by).toBeNull();
  });

  it("la personne n'a plus ce restaurant : rien ne part, et ce n'est pas une panne à chaque passage (tour 31)", async () => {
    await setMonthlyReport(A.ctx, est, true);
    const M = schema.memberships;
    const mine = and(eq(M.organizationId, A.ctx.organizationId), eq(M.userId, A.userId));
    await db.update(M).set({ allEstablishments: false }).where(mine);
    expect(await runMonthlyMarketingReports("2027-01-01", "09:00", null)).toEqual({ sent: 0, skipped: 1 });
    await db.update(M).set({ allEstablishments: true }).where(mine);
    await setMonthlyReport(A.ctx, est, false);
  });

  it("compte bloqué : plus aucun chiffre ne lui part, et « Aujourd'hui » le dit (C04-363, C04-364)", async () => {
    const U = schema.users;
    const told = async () =>
      (await marketingToday(A.ctx, est, "2027-01-05")).alerts.filter((a) => a.text.startsWith("Résumé du mois"));
    const onHome = async () =>
      (await homeTodo(A.ctx, ["marketing"])).tasks.filter((t) => t.key.startsWith("marketing-resume-mois"));
    await setMonthlyReport(A.ctx, est, true);
    await db
      .update(schema.reputationSettings)
      .set({ monthlyReportLast: null })
      .where(eq(schema.reputationSettings.establishmentId, est));
    expect(await told()).toEqual([]);
    expect(await onHome()).toEqual([]);
    await db.update(U).set({ disabledAt: new Date() }).where(eq(U.id, A.userId));
    expect(await runMonthlyMarketingReports("2027-01-05", "09:00", null)).toEqual({ sent: 0, skipped: 1 });
    expect((await monthlyReportSetting(A.ctx, est)).receives).toBe(false);
    expect(await told()).toMatchObject([{ href: `/marketing-aujourdhui/rapport?e=${est}` }]);
    // L'accueil du site le dit aussi, avec la même page (C08-293).
    expect(await onHome()).toMatchObject([{ level: "temps", href: `/marketing-aujourdhui/rapport?e=${est}` }]);
    await db.update(U).set({ disabledAt: null }).where(eq(U.id, A.userId));
  });

  it("organisation de démonstration : jamais d'envoi", async () => {
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    await setMonthlyReport(A.ctx, est, true);
    const r = await runMonthlyMarketingReports("2027-01-01", "09:00", null);
    expect(r).toEqual({ sent: 0, skipped: 1 });
    await db
      .update(schema.organizations)
      .set({ isDemo: false })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
  });
});
