import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { ReviewError } from "@/lib/services/marketing/reputation-commun";
import { addReview, importReviews } from "@/lib/services/marketing/reputation";
import { assignReview } from "@/lib/services/marketing/reputation-attribution";
import { getReview, listReviews } from "@/lib/services/marketing/reputation-lecture";
import { reputationComparison, reputationMonthly } from "@/lib/services/marketing/reputation-comparaison";
import { saveReply } from "@/lib/services/marketing/reputation-reponses";
import {
  ReputationPolicyError,
  getReputationPolicy,
  reviewAssignees,
  saveReputationPolicy,
} from "@/lib/services/marketing/reputation-policy";
import { marketingMonthlyReport } from "@/lib/services/marketing/monthly-report";
import { seriousTopics } from "@/lib/reputation/avis-grave";
import { listAlerts } from "@/lib/services/core/alerts";
import { createRule, runAutomations } from "@/lib/services/steering/automations";
import { PermissionDeniedError, type AccessContext, type Role } from "@/lib/auth/permissions";
import { seal } from "@/lib/auth/secret-box";
import { db, pool, schema } from "@/lib/db/pool";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const TODAY = "2026-11-30";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est1: string, est2: string;
const u: Record<string, string> = {};
const ctxOf: Record<string, AccessContext> = {};
let n = 0;

async function member(org: string, name: string, role: Role, ests: string[] | null) {
  n++;
  const userId = await createUser({
    email: `${name}-${n}@test.local`,
    displayName: name,
    password: "MotDePasseTest-123",
  });
  const [m] = await db
    .insert(schema.memberships)
    .values({ userId, organizationId: org, role, allEstablishments: ests === null })
    .returning();
  if (ests)
    await db
      .insert(schema.membershipEstablishments)
      .values(ests.map((e) => ({ membershipId: m!.id, establishmentId: e })));
  return { userId, ctx: { userId, organizationId: org, role, establishmentIds: ests } as AccessContext };
}
const bell = (userId: string, kind?: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), kind ? eq(schema.notifications.kind, kind) : undefined))
    .orderBy(schema.notifications.createdAt);
const mails = (org: string) =>
  db
    .select()
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.organizationId, org), eq(schema.emailOutbox.kind, "avis_alerte")));
const review = (id: string) =>
  db
    .select()
    .from(schema.reviews)
    .where(eq(schema.reviews.id, id))
    .then((r) => r[0]!);
const connectMailbox = (org: string) =>
  db.insert(schema.integrationConnections).values({
    organizationId: org,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "salle@example.com", senderName: "Le Comptoir", appUrl: "http://localhost:3000" },
  });
const days = (k: number) => new Date(Date.parse(`${TODAY}T12:00:00Z`) - k * 86_400_000).toISOString().slice(0, 10);

// Alertes 1 ★ / transmissions 2 ★ retirées par défaut (v0.329) : testées ici avec leur interrupteur de rétablissement.
process.env.ALTAIR_REVIEW_ALERTS = "1";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Regles", "owner", ["marketing"]);
  B = await makeTenant("Autre", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Regles SAS" });
  est1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  const org = A.ctx.organizationId;
  for (const [k, role, ests] of [
    ["director", "director", null],
    ["directorR", "director", [est2]],
    ["manager", "manager", [est1]],
    ["manager2", "manager", [est2]],
    ["viewer", "viewer", null],
    ["staff", "staff", null],
    ["resp", "manager", null],
  ] as const) {
    const m = await member(org, k, role, ests ? [...ests] : null);
    u[k] = m.userId;
    ctxOf[k] = m.ctx;
  }
  u.owner = A.ctx.userId;
  ctxOf.owner = A.ctx;
});
afterAll(async () => {
  await pool.end();
});

describe("règles de réponse : réglages", () => {
  it("droits, niveau organisation refusé à un accès restreint, responsable validé, audit", async () => {
    await expect(saveReputationPolicy(ctxOf.viewer!, { establishmentId: est1, tone: "formel" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(saveReputationPolicy(ctxOf.manager!, { establishmentId: null, tone: "formel" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(saveReputationPolicy(ctxOf.manager!, { establishmentId: est2, tone: "formel" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await saveReputationPolicy(ctxOf.manager!, {
      establishmentId: est1,
      tone: "formel",
      levels: { "4": { action: "remercier" } },
    });
    await expect(saveReputationPolicy(A.ctx, { establishmentId: est1, escalateTo: u.viewer })).rejects.toThrow(
      ReputationPolicyError,
    );
    await expect(saveReputationPolicy(A.ctx, { establishmentId: est1, escalateTo: B.ctx.userId })).rejects.toThrow(
      /Responsable invalide/,
    );
    // Gérant limité à l'établissement 1 : pas responsable possible pour l'établissement 2 ni pour l'organisation.
    await expect(saveReputationPolicy(A.ctx, { establishmentId: est2, escalateTo: u.manager })).rejects.toThrow(
      /Responsable invalide/,
    );
    await expect(saveReputationPolicy(A.ctx, { establishmentId: null, escalateTo: u.manager })).rejects.toThrow(
      /Responsable invalide/,
    );
    await expect(saveReputationPolicy(A.ctx, { establishmentId: null, signature: "X" })).rejects.toThrow(
      /par établissement/,
    );
    await saveReputationPolicy(A.ctx, { establishmentId: null, language: "fr", emailAlerts: true });
    const p = await getReputationPolicy(ctxOf.manager!, est1);
    expect(p.effective).toMatchObject({ tone: "formel", language: "fr" });
    expect(p.effective.levels[4]).toMatchObject({ action: "remercier", origin: "etablissement" });
    expect(p.effective.levels[1]).toMatchObject({ action: "alerte", origin: "defaut" });
    await expect(getReputationPolicy(B.ctx, est1)).rejects.toThrow(PermissionDeniedError);
    await expect(getReputationPolicy(ctxOf.manager!, est2)).rejects.toThrow(PermissionDeniedError);
    expect((await reviewAssignees(A.ctx, est1)).map((x) => x.displayName).sort()).toEqual([
      "Regles",
      "director",
      "manager",
      "resp",
    ]);
    expect((await reviewAssignees(A.ctx, null)).map((x) => x.displayName).sort()).toEqual([
      "Regles",
      "director",
      "resp",
    ]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "review.policy")),
      );
    expect(audit.map((x) => x.entityType).sort()).toEqual(["establishment", "organization"]);
    // On revient au ton par défaut pour la suite.
    await saveReputationPolicy(A.ctx, { establishmentId: est1, levels: {} });
  });
});

describe("alerte immédiate 1 ★", () => {
  let first: string;
  it("cloche pour la direction de l'établissement (pas pour la personne qui saisit), règle copiée, audit ; pas d'e-mail sans boîte", async () => {
    const r = await addReview(
      ctxOf.manager!,
      {
        establishmentId: est1,
        source: "google",
        reviewedOn: TODAY,
        rating: 1,
        author: "Jean Fictif",
        text: "Plat froid, service lent",
      },
      TODAY,
    );
    first = r.id;
    expect(r).toMatchObject({ ruleAction: "alerte" });
    expect(r.alertedAt).not.toBeNull();
    expect(await bell(u.owner!, "avis_alerte")).toHaveLength(1);
    expect(await bell(u.director!, "avis_alerte")).toMatchObject([
      { title: "Avis 1 ★ reçu : Brasserie", href: `/reputation/${r.id}` },
    ]);
    for (const k of ["manager", "viewer", "directorR", "staff"])
      expect(await bell(u[k]!, "avis_alerte")).toHaveLength(0);
    expect(await mails(A.ctx.organizationId)).toHaveLength(0);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, r.id), eq(schema.auditLog.action, "review.rule")));
    expect(audit[0]!.after).toMatchObject({ action: "alerte", notified: 2, emailed: 0 });
  });

  it("boîte d'envoi active : e-mail sans le texte ni l'auteur de l'avis ; option coupée : rien", async () => {
    await connectMailbox(A.ctx.organizationId);
    await addReview(
      ctxOf.manager!,
      {
        establishmentId: est1,
        source: "tripadvisor",
        reviewedOn: days(1),
        rating: 1,
        author: "Paul Secret",
        text: "Texte confidentiel",
      },
      TODAY,
    );
    const m = await mails(A.ctx.organizationId);
    expect(m).toHaveLength(2);
    for (const x of m) {
      expect(x.subject).toBe("Avis 1 ★ reçu : Brasserie");
      expect(x.text).not.toMatch(/Paul|confidentiel/);
      expect(x.text).toContain("Aucune réponse n'est partie");
    }
    // Chaque personne coupe ces e-mails dans ses notifications, là où l'e-mail l'envoie ; l'autre continue de les recevoir.
    expect(m[0]!.text).toContain("/notifications/preferences");
    const mail = (enabled: boolean) => setPreference(A.ctx, { category: "avis", channel: "email", enabled });
    await mail(false);
    await addReview(
      ctxOf.manager!,
      { establishmentId: est1, source: "google", reviewedOn: days(1), rating: 1, author: "Troisième", text: "Bof" },
      TODAY,
    );
    const next = (await mails(A.ctx.organizationId)).filter((x) => !m.some((y) => y.id === x.id));
    expect(next).toHaveLength(1);
    expect(m.map((x) => x.toEmail)).toContain(next[0]!.toEmail);
    await mail(true);
    await saveReputationPolicy(A.ctx, { establishmentId: est1, emailAlerts: false });
    await addReview(
      ctxOf.manager!,
      { establishmentId: est1, source: "google", reviewedOn: days(1), rating: 1, author: "Autre", text: "Bof" },
      TODAY,
    );
    expect(await mails(A.ctx.organizationId)).toHaveLength(3);
    await saveReputationPolicy(A.ctx, { establishmentId: est1, levels: {} });
  });

  it("avis arrivé la nuit : l'e-mail attend 7 h, sauf si la personne a coupé ce silence (audit notifications, tour 22)", async () => {
    const org = A.ctx.organizationId;
    const before = new Set((await mails(org)).map((m) => m.id));
    await db
      .insert(schema.notificationPreferences)
      .values({ organizationId: org, userId: u.director!, category: "nuit", channel: "push", enabled: false });
    process.env.ALTAIR_PUSH_NIGHT = "on";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-30T01:00:00Z") });
    try {
      await addReview(
        ctxOf.manager!,
        { establishmentId: est1, source: "google", reviewedOn: TODAY, rating: 1, author: "Nuit", text: "Froid" },
        TODAY,
      );
    } finally {
      vi.useRealTimers();
      process.env.ALTAIR_PUSH_NIGHT = "off";
    }
    const added = (await mails(org)).filter((m) => !before.has(m.id));
    expect(added.map((m) => m.nextAttemptAt?.toISOString() ?? null).sort()).toEqual(
      [null, "2026-11-30T06:00:00.000Z"].sort(),
    );
    await db.delete(schema.emailOutbox).where(
      inArray(
        schema.emailOutbox.id,
        added.map((m) => m.id),
      ),
    );
  });

  it("organisation de démonstration : jamais d'e-mail", async () => {
    const D = await makeTenant("Demo", "owner", ["marketing"]);
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, D.ctx.organizationId));
    const co = await createCompany(D.ctx, { legalName: "Demo SAS" });
    const e = (await createEstablishment(D.ctx, { companyId: co.id, name: "Démo" })).id;
    const dir = await member(D.ctx.organizationId, "demo-dir", "director", null);
    await connectMailbox(D.ctx.organizationId);
    await addReview(
      D.ctx,
      { establishmentId: e, source: "google", reviewedOn: TODAY, rating: 1, author: "X", text: "Y" },
      TODAY,
    );
    expect(await bell(dir.userId, "avis_alerte")).toHaveLength(1);
    expect(await mails(D.ctx.organizationId)).toHaveLength(0);
  });

  it("centre d'alertes : signalée dès le jour même, puis une seule fois quand elle est en retard", async () => {
    const at = (day: string) =>
      listAlerts(A.ctx, [est1], day).then((xs) => xs.filter((x) => x.href === `/reputation/${first}`));
    expect(await at(TODAY)).toMatchObject([
      { kind: "avis", severity: "danger", title: "Avis 1 ★ sans réponse (Jean Fictif)" },
    ]);
    expect((await at(TODAY))[0]!.detail).toContain("alerte immédiate");
    expect(await at("2026-12-03")).toHaveLength(1);
    expect(await at("2026-12-01")).toHaveLength(1);
  });
});

describe("alerte sujet sensible (v0.698)", () => {
  it("un avis 3 ★ qui parle d'intoxication alerte tout de suite, une seule fois ; un 3 ★ ordinaire non", async () => {
    const before = (await bell(u.director!, "avis_alerte")).length;
    const r = await addReview(
      ctxOf.manager!,
      {
        establishmentId: est1,
        source: "tripadvisor",
        reviewedOn: TODAY,
        rating: 3,
        author: "Paul Fictif",
        text: "Bon accueil mais intoxication alimentaire le soir même.",
      },
      TODAY,
    );
    expect(r.ruleAction).toBe("demander_retour");
    const after = await bell(u.director!, "avis_alerte");
    expect(after).toHaveLength(before + 1);
    expect(after.find((x) => x.href === `/reputation/${r.id}`)?.title).toMatch(/^Avis sensible \(.+\) : Brasserie$/);
    const [row] = await db
      .select({ a: schema.reviews.alertedAt })
      .from(schema.reviews)
      .where(eq(schema.reviews.id, r.id));
    expect(row!.a).not.toBeNull();
    await addReview(
      ctxOf.manager!,
      {
        establishmentId: est1,
        source: "google",
        reviewedOn: TODAY,
        rating: 3,
        author: "Lou",
        text: "Correct, sans plus.",
      },
      TODAY,
    );
    expect(await bell(u.director!, "avis_alerte")).toHaveLength(before + 1);
    expect(await bell(u.manager!, "avis_alerte")).toHaveLength(0);
  });
});

describe("alerte sujet sensible à toute note et dans toutes les langues (C21-233)", () => {
  it.each([
    [5, "Très bon. Ma fille a fait une réaction allergique dans la soirée.", 1],
    [3, "Buena comida. Mi bolso desapareció durante la cena.", 1],
    [5, "Super repas, équipe attentive à mon allergie, merci !", 0],
    [3, "The waiter was a bit rude and slow.", 0],
    [5, "Parfait, jamais malade en dix ans.", 0],
    [5, "Délicieux, mais mon mari a été malade toute la nuit.", 1],
  ])("%i ★ « %s » : %i alerte", async (rating, text, expected) => {
    const before = (await bell(u.director!, "avis_alerte")).length;
    await addReview(
      ctxOf.manager!,
      { establishmentId: est1, source: "google", reviewedOn: TODAY, rating, author: `Fictif ${text.length}`, text },
      TODAY,
    );
    expect(await bell(u.director!, "avis_alerte")).toHaveLength(before + expected);
  });

  it("le rapport du mois compte les mêmes avis", async () => {
    const report = await marketingMonthlyReport({ ...ctxOf.director! }, est1, TODAY.slice(0, 7));
    const rows = await db
      .select({ rating: schema.reviews.rating, text: schema.reviews.text })
      .from(schema.reviews)
      .where(
        and(
          eq(schema.reviews.establishmentId, est1),
          sql`to_char(${schema.reviews.reviewedOn}, 'YYYY-MM') = '2026-11'`,
        ),
      );
    expect(report.reviews!.sensitive).toBe(rows.filter((r) => seriousTopics(r.rating, r.text).length).length);
    expect(report.reviews!.sensitive).toBeGreaterThanOrEqual(3);
  });
});

describe("e-mail d'alerte : ce que devient la réponse (tour 69)", () => {
  it("« part seule » seulement si c'est vrai ; un avis sensible sans règle d'alerte envoie aussi un e-mail, sans citer le sujet", async () => {
    const E = await makeTenant("Tour 69", "owner", ["marketing"]);
    const org = E.ctx.organizationId;
    const co = await createCompany(E.ctx, { legalName: "E SAS" });
    const est = (await createEstablishment(E.ctx, { companyId: co.id, name: "Le Zinc" })).id;
    await member(org, "dir69", "director", null);
    await connectMailbox(org);
    const level = { enabled: true, delayMinutes: 60 };
    await db.insert(schema.reviewAutopublish).values({
      establishmentId: est,
      organizationId: org,
      levels: { 1: level, 2: level, 3: level, 4: level, 5: level } as never,
      enabledBy: E.userId,
      enabledAt: new Date(),
      updatedBy: E.userId,
    });
    let seen = 0;
    const next = async (rating: number, text: string) => {
      await addReview(
        E.ctx,
        { establishmentId: est, source: "google", reviewedOn: TODAY, rating, author: `Avis ${seen}`, text },
        TODAY,
      );
      const all = (await mails(org)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      const added = all.slice(seen);
      seen = all.length;
      return added;
    };
    expect((await next(1, "Service lent et plat froid."))[0]!.text).toContain("partent seules sur Google");
    const grave = await next(1, "Intoxication alimentaire le soir même.");
    expect(grave).toHaveLength(1);
    expect(grave[0]!.text).toContain("ne part pas seule");
    expect(grave[0]!.text).not.toMatch(/partent seules|intoxication/i);

    const two = await next(2, "Toute la famille malade après le repas.");
    expect(two).toHaveLength(1);
    expect(two[0]!.subject).toBe("Avis sensible à lire : Le Zinc");
    expect(two[0]!.text).not.toMatch(/malade|hygiène|santé/i);
    expect(await next(2, "Service lent.")).toHaveLength(0);

    await db
      .update(schema.reviewAutopublish)
      .set({ pausedReason: "Compte Google déconnecté." })
      .where(eq(schema.reviewAutopublish.establishmentId, est));
    expect((await next(1, "Service lent et plat tiède."))[0]!.text).toContain("Aucune réponse n'est partie");
  });
});

describe("transmission 2 ★", () => {
  it("responsable désigné : avis attribué et prévenu ; sinon les gérants ; avis ancien : règle notée seulement", async () => {
    await saveReputationPolicy(A.ctx, { establishmentId: est1, escalateTo: u.resp });
    const r = await addReview(
      A.ctx,
      { establishmentId: est1, source: "google", reviewedOn: days(2), rating: 2, author: "Lucie", text: "Attente" },
      TODAY,
    );
    expect(r).toMatchObject({ ruleAction: "transmettre", assignedTo: u.resp, assignedBy: null });
    expect(await bell(u.resp!, "avis_transmis")).toMatchObject([{ title: "Avis 2 ★ transmis : Brasserie" }]);
    expect(await bell(u.manager!, "avis_transmis")).toHaveLength(0);
    const g = await getReview(A.ctx, r.id);
    expect(g.assignee).toMatchObject({ id: u.resp });

    const r2 = await addReview(
      A.ctx,
      { establishmentId: est2, source: "google", reviewedOn: days(1), rating: 2, author: "Marc", text: "Bruyant" },
      TODAY,
    );
    expect(r2.assignedTo).toBeNull();
    expect(await bell(u.manager2!, "avis_transmis")).toMatchObject([
      { title: "Avis 2 ★ à prendre en charge : Bistrot" },
    ]);
    expect(await bell(u.manager!, "avis_transmis")).toHaveLength(0);

    const before = (
      await db.select().from(schema.notifications).where(eq(schema.notifications.organizationId, A.ctx.organizationId))
    ).length;
    const old = await addReview(
      A.ctx,
      { establishmentId: est1, source: "google", reviewedOn: days(30), rating: 2, author: "Ancien", text: null },
      TODAY,
    );
    expect(old).toMatchObject({ ruleAction: "transmettre", assignedTo: null, alertedAt: null });
    const old1 = await addReview(
      A.ctx,
      { establishmentId: est1, source: "google", reviewedOn: days(30), rating: 1, author: "Ancien 1", text: null },
      TODAY,
    );
    expect(old1).toMatchObject({ ruleAction: "alerte", alertedAt: null });
    expect(
      (
        await db
          .select()
          .from(schema.notifications)
          .where(eq(schema.notifications.organizationId, A.ctx.organizationId))
      ).length,
    ).toBe(before);

    // Responsable rétrogradé en lecture seule : retour aux gérants de l'établissement.
    const respBefore = (await bell(u.resp!, "avis_transmis")).length; // r, et r2 (gérant de tous les établissements)
    await db.update(schema.memberships).set({ role: "viewer" }).where(eq(schema.memberships.userId, u.resp!));
    const r3 = await addReview(
      A.ctx,
      { establishmentId: est1, source: "google", reviewedOn: TODAY, rating: 2, author: "Zoé", text: null },
      TODAY,
    );
    expect(r3.assignedTo).toBeNull();
    expect(await bell(u.manager!, "avis_transmis")).toHaveLength(1);
    expect(await bell(u.resp!, "avis_transmis")).toHaveLength(respBefore);
    await db.update(schema.memberships).set({ role: "manager" }).where(eq(schema.memberships.userId, u.resp!));

    // Responsable désigné dont le compte est désactivé (adhésion conservée) : ni proposé, ni attribué ; retour aux gérants.
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, u.resp!));
    expect((await reviewAssignees(A.ctx, est1)).map((x) => x.id)).not.toContain(u.resp);
    const r4 = await addReview(
      A.ctx,
      { establishmentId: est1, source: "google", reviewedOn: TODAY, rating: 2, author: "Inès", text: null },
      TODAY,
    );
    expect(r4.assignedTo).toBeNull();
    expect(await bell(u.manager!, "avis_transmis")).toHaveLength(2);
    expect(await bell(u.resp!, "avis_transmis")).toHaveLength(respBefore);
    await expect(assignReview(A.ctx, r4.id, u.resp!)).rejects.toThrow(ReviewError);
    await db.update(schema.users).set({ disabledAt: null }).where(eq(schema.users.id, u.resp!));
  });

  it("import : une notification récapitulative par destinataire, règle notée sur chaque ligne", async () => {
    const before = await bell(u.directorR!, "avis_alerte");
    const csv = `date;note;auteur;texte\n${days(0)};1;I1;Froid\n${days(1)};1;I2;Lent\n${days(3)};1;I3;Sale\n${days(60)};1;I4;Ancien\n`;
    expect(await importReviews(A.ctx, est2, csv, "google", TODAY)).toMatchObject({ added: 4 });
    const after = await bell(u.directorR!, "avis_alerte");
    expect(after.length - before.length).toBe(1);
    expect(after.at(-1)!.title).toBe("3 avis 1 ★ importés : Bistrot");
    expect(await bell(u.owner!, "avis_alerte").then((x) => x.filter((n) => n.title.includes("importés")))).toHaveLength(
      0,
    ); // la personne qui importe
    const rows = await db
      .select()
      .from(schema.reviews)
      .where(and(eq(schema.reviews.establishmentId, est2), inArray(schema.reviews.author, ["I1", "I2", "I3", "I4"])));
    expect(rows.map((r) => r.ruleAction)).toEqual(["alerte", "alerte", "alerte", "alerte"]);
    expect(rows.filter((r) => r.alertedAt).length).toBe(3);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, est2), eq(schema.auditLog.action, "review.import")));
    expect(audit.at(-1)!.after).toMatchObject({ added: 4, alerted: 3 });
  });
});

describe("mots interdits et transmission manuelle", () => {
  it("brouillon signalé, réponse refusée, retrait accepté", async () => {
    await saveReputationPolicy(A.ctx, { establishmentId: est2, forbiddenWords: "désolés\ngratuit" });
    await expect(
      saveReputationPolicy(A.ctx, {
        establishmentId: est2,
        forbiddenWords: "gratuit",
        levels: { "5": { action: "remercier", template: "Café gratuit !" } },
      }),
    ).rejects.toThrow(/mot interdit/);
    const r = await addReview(
      A.ctx,
      { establishmentId: est2, source: "google", reviewedOn: days(5), rating: 1, author: "Interdit", text: null },
      TODAY,
    );
    const g = await getReview(A.ctx, r.id);
    expect(g.draftBlocked).toEqual(["désolés"]);
    expect(g).toMatchObject({
      draftMethod: "modele",
      aiActive: false,
      action: "alerte",
      forbiddenWords: ["désolés", "gratuit"],
    });
    await expect(saveReply(A.ctx, r.id, "Merci, un dessert GRATUIT vous attend.")).rejects.toThrow(ReviewError);
    await saveReply(A.ctx, r.id, "Merci pour votre retour, contactez-nous.");
    await saveReply(A.ctx, r.id, "");
    expect((await review(r.id)).replyText).toBeNull();
    // Modèle personnalisé enregistré, puis mot interdit ajouté ensuite par l'organisation : le brouillon est signalé.
    await saveReputationPolicy(A.ctx, {
      establishmentId: est2,
      forbiddenWords: null,
      levels: { "1": { action: "alerte", template: "Un café offert ?" } },
    });
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: "offert" });
    await expect(
      saveReputationPolicy(A.ctx, {
        establishmentId: est2,
        forbiddenWords: null,
        levels: { "1": { action: "alerte", template: "Un café offert ?" } },
      }),
    ).rejects.toThrow(/mot interdit/);
    const g2 = await getReview(A.ctx, r.id);
    expect(g2.draftBlocked).toEqual(["offert"]);
    expect(g2.draft).toBe("Un café offert ?"); // v0.329 : la réponse écrite est publiée telle quelle
    await saveReputationPolicy(A.ctx, { establishmentId: null, forbiddenWords: null });
    await saveReputationPolicy(A.ctx, { establishmentId: est2, levels: {} });
  });

  it("« Je m'en occupe », transmettre à un membre sans droit refusé, filtre « transmis »", async () => {
    const r = await addReview(
      A.ctx,
      { establishmentId: est1, source: "google", reviewedOn: days(10), rating: 3, author: "Manu", text: null },
      TODAY,
    );
    await expect(assignReview(A.ctx, r.id, u.viewer!)).rejects.toThrow(ReviewError);
    await expect(assignReview(A.ctx, r.id, u.manager2!)).rejects.toThrow(ReviewError); // pas d'accès à l'établissement 1
    await expect(assignReview(ctxOf.viewer!, r.id, u.viewer!)).rejects.toThrow(PermissionDeniedError);
    await expect(assignReview(B.ctx, r.id, B.ctx.userId)).rejects.toThrow(ReviewError);
    await assignReview(A.ctx, r.id, u.owner!);
    expect((await listReviews(A.ctx, { selection: "all", filter: "transmis" }, TODAY)).rows.map((x) => x.id)).toContain(
      r.id,
    );
    await assignReview(A.ctx, r.id, u.manager!);
    expect(await bell(u.manager!, "avis_transmis").then((x) => x.at(-1)!.href)).toBe(`/reputation/${r.id}`);
    expect(
      (await listReviews(ctxOf.manager!, { selection: est1, filter: "transmis" }, TODAY)).rows.map((x) => x.id),
    ).toEqual([r.id]);
    expect(
      (await listReviews(A.ctx, { selection: "all", filter: "transmis" }, TODAY)).rows.map((x) => x.id),
    ).not.toContain(r.id);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, r.id), eq(schema.auditLog.action, "review.assign")));
    expect(audit).toHaveLength(2);
    // Ordre des lignes du journal non garanti (même instant) : la seconde transmission garde l'ancien destinataire.
    expect(audit.map((a) => (a.before as { assignedTo?: string } | null)?.assignedTo)).toContain(u.owner);
    // Double appui : ni seconde notification, ni seconde ligne au journal.
    const cloches = (await bell(u.manager!, "avis_transmis")).length;
    await assignReview(A.ctx, r.id, u.manager!);
    expect(await bell(u.manager!, "avis_transmis")).toHaveLength(cloches);
    // La page montrait encore « personne » : l'avis déjà pris n'est pas repris sans le dire.
    await expect(assignReview(A.ctx, r.id, u.owner!, undefined, undefined, "")).rejects.toThrow(/s'occupe déjà/);
    await assignReview(A.ctx, r.id, u.owner!, undefined, undefined, u.manager!);
    expect((await getReview(A.ctx, r.id)).review.assignedTo).toBe(u.owner);
  });
});

describe("comparatif et courbe mensuelle", () => {
  let C: Awaited<ReturnType<typeof makeTenant>>, x: string, y: string, _z: string;
  beforeAll(async () => {
    C = await makeTenant("Cmp", "owner", ["marketing"]);
    const co = await createCompany(C.ctx, { legalName: "Cmp SAS" });
    x = (await createEstablishment(C.ctx, { companyId: co.id, name: "A Comptoir" })).id;
    y = (await createEstablishment(C.ctx, { companyId: co.id, name: "B Terrasse" })).id;
    _z = (await createEstablishment(C.ctx, { companyId: co.id, name: "C Vide" })).id;
    const base = { organizationId: C.ctx.organizationId, source: "google", createdBy: C.ctx.userId };
    await db.insert(schema.reviews).values([
      {
        ...base,
        establishmentId: x,
        reviewedOn: "2026-11-01",
        rating: 5,
        fingerprint: "a",
        repliedAt: new Date("2026-11-02T09:00:00Z"),
      },
      {
        ...base,
        establishmentId: x,
        reviewedOn: "2026-09-10",
        rating: 4,
        fingerprint: "b",
        repliedAt: new Date("2026-09-12T22:30:00Z"),
      }, // 13/09 à Paris : 3 jours
      { ...base, establishmentId: x, reviewedOn: "2026-09-20", rating: 2, fingerprint: "c" },
      { ...base, establishmentId: y, reviewedOn: "2026-11-15", rating: 3, fingerprint: "d" },
      { ...base, establishmentId: y, reviewedOn: "2024-01-01", rating: 1, fingerprint: "e" }, // hors période
    ]);
  });

  it("valeurs exactes, établissement sans avis = Donnée manquante (jamais 0), ligne Ensemble", async () => {
    const c = await reputationComparison(C.ctx, { selection: "all", preset: "12m" }, TODAY);
    expect(c.period).toMatchObject({ from: "2025-12-01", to: TODAY, code: "12m" });
    const [rx, ry, rz] = c.rows;
    expect([rx!.name, rx!.average.value, rx!.count.value, rx!.responseRate.value, rx!.responseDelay.value]).toEqual([
      "A Comptoir",
      "3.7",
      "3",
      "66.7",
      "2.0",
    ]);
    expect(rx!.responseDelay).toMatchObject({ reliability: "low" });
    expect(rx!.responseDelay.warnings[0]).toMatch(/enregistrée à la main/);
    expect([ry!.average.value, ry!.count.value, ry!.responseRate.value, ry!.responseDelay.value]).toEqual([
      "3.0",
      "1",
      "0.0",
      null,
    ]);
    expect(ry!.responseDelay.warnings[0]).toBe("Aucune réponse enregistrée sur la période.");
    for (const f of [rz!.average, rz!.count, rz!.responseRate, rz!.responseDelay]) {
      expect(f).toMatchObject({ value: null, status: "missing" });
      expect(f.warnings[0]).toBe("Aucun avis sur la période.");
    }
    expect([
      c.total!.average.value,
      c.total!.count.value,
      c.total!.responseRate.value,
      c.total!.responseDelay.value,
    ]).toEqual(["3.5", "4", "50.0", "2.0"]);
    expect(rx!.average.sources).toEqual(["Avis saisis ou importés à la main"]);
    expect((await reputationComparison(C.ctx, { selection: "all", preset: "90j" }, TODAY)).rows[0]!.count.value).toBe(
      "3",
    );
    await expect(
      reputationComparison(C.ctx, { selection: "all", from: "2026-12-01", to: "2026-01-01" }, TODAY),
    ).rejects.toThrow(/Période invalide/);
    await expect(
      reputationComparison(C.ctx, { selection: "all", from: "2020-01-01", to: "2026-01-01" }, TODAY),
    ).rejects.toThrow(/3 ans/);
  });

  it("fiche Google reliée : jamais annoncée « à la main », ni la date de réponse lue chez Google (C04-084)", async () => {
    const V = schema.reviews;
    const mine = eq(V.establishmentId, x);
    await db
      .update(V)
      .set({ externalId: sql`'g-' || ${V.fingerprint}`, replyOrigin: "google" })
      .where(mine);
    const c = await reputationComparison(C.ctx, { selection: "all", preset: "12m" }, TODAY);
    expect(c.rows[0]!.average).toMatchObject({ sources: ["Avis lus sur la fiche Google reliée"], warnings: [] });
    expect(c.rows[0]!.responseDelay.warnings).toEqual([]);
    expect(c.rows[1]!.average.warnings).toEqual(["Avis saisis ou importés à la main."]);
    expect(c.total!.average.warnings).toEqual(["Une partie des avis a été saisie ou importée à la main."]);
    const months = await reputationMonthly(C.ctx, { selection: x }, TODAY);
    expect(months.find((p) => p.month === "2026-11")!.figure.warnings).toEqual([]);
    await db.update(V).set({ externalId: null, replyOrigin: null }).where(mine);
  });

  it("périmètre : accès restreint, autre organisation", async () => {
    const m = await member(C.ctx.organizationId, "cmp-manager", "manager", [y]);
    const c = await reputationComparison(m.ctx, { selection: "all" }, TODAY);
    expect(c.rows.map((r) => r.name)).toEqual(["B Terrasse"]);
    expect(c.total).toBeNull();
    await expect(reputationComparison(m.ctx, { selection: x }, TODAY)).rejects.toThrow(PermissionDeniedError);
    expect((await reputationComparison(B.ctx, { selection: "all" }, TODAY)).rows).toEqual([]);
    await expect(reputationComparison(B.ctx, { selection: x }, TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(reputationMonthly(B.ctx, { selection: x }, TODAY)).rejects.toThrow(PermissionDeniedError);
  });

  it("courbe : 12 mois, mois sans avis = Donnée manquante", async () => {
    const pts = await reputationMonthly(C.ctx, { selection: "all" }, TODAY);
    expect(pts).toHaveLength(12);
    expect(pts.find((p) => p.month === "2026-11")).toMatchObject({
      count: 2,
      figure: { value: "4.0", period: { from: "2026-11-01", to: TODAY } },
    });
    expect(pts.find((p) => p.month === "2026-09")!.figure.value).toBe("3.0");
    const oct = pts.find((p) => p.month === "2026-10")!;
    expect(oct).toMatchObject({ count: 0, figure: { value: null, status: "missing" } });
    expect(oct.figure.warnings[0]).toBe("Aucun avis ce mois-ci.");
  });
});

describe("automatisation « avis_negatif »", () => {
  it("prévient une seule fois, selon les droits", async () => {
    const rule = await createRule(A.ctx, {
      name: "Avis négatifs",
      trigger: "avis_negatif",
      recipientIds: [u.owner!, u.staff!, u.manager!],
      minSeverity: "danger",
    });
    const r1 = await runAutomations(A.ctx.organizationId, TODAY, 10);
    expect(r1.notified).toBeGreaterThan(0);
    const auto = (id: string) => bell(id, "automatisation");
    const owner = await auto(u.owner!);
    expect(owner.length).toBeGreaterThan(0);
    expect(owner.every((x) => x.title.startsWith("Nouvel avis 1 ★"))).toBe(true); // « Urgentes seulement » : alerte (1 ★), pas la transmission
    // Avis anciens (saisis ou importés aujourd'hui, datés de plus de 7 jours) : jamais signalés, comme l'alerte immédiate.
    const notified = await db
      .select({ d: schema.reviews.reviewedOn })
      .from(schema.reviews)
      .where(
        inArray(
          schema.reviews.id,
          owner.map((x) => x.href!.split("/").pop()!),
        ),
      );
    expect(notified.length).toBe(owner.length);
    expect(notified.every((x) => x.d >= days(7))).toBe(true);
    const oldOnes = await db
      .select({ id: schema.reviews.id })
      .from(schema.reviews)
      .where(
        and(
          eq(schema.reviews.organizationId, A.ctx.organizationId),
          inArray(schema.reviews.author, ["Ancien 1", "I4"]),
        ),
      );
    expect(oldOnes).toHaveLength(2);
    expect(owner.some((x) => oldOnes.some((o) => x.href === `/reputation/${o.id}`))).toBe(false);
    expect(await auto(u.staff!)).toHaveLength(0);
    // Gérant limité à l'établissement 1 : seulement ses avis.
    const mine = await auto(u.manager!);
    const ids = mine.map((x) => x.href!.split("/").pop()!);
    const ests = await db
      .select({ e: schema.reviews.establishmentId })
      .from(schema.reviews)
      .where(inArray(schema.reviews.id, ids));
    expect(new Set(ests.map((e) => e.e))).toEqual(new Set([est1]));
    expect((await runAutomations(A.ctx.organizationId, TODAY, 11)).notified).toBe(0);
    expect((await runAutomations(A.ctx.organizationId, "2026-12-01", 9)).notified).toBe(0);
    expect(rule.trigger).toBe("avis_negatif");
  });

  it("destinataire en congé : cloche seule pour ce qu'un collègue présent reçoit aussi (audit notifications, tour 24)", async () => {
    const org = A.ctx.organizationId;
    const { notifications: N, notificationDeliveries: D, pushSubscriptions: S } = schema;
    await db.delete(schema.automationRuns);
    await db.delete(D);
    await db.delete(N);
    await db.delete(S);
    for (const id of [u.owner!, u.manager!])
      await db.insert(S).values({
        organizationId: org,
        userId: id,
        endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
        p256dh: "B".repeat(87),
        auth: "a".repeat(22),
      });
    const [e] = await db
      .insert(schema.employees)
      .values({
        organizationId: org,
        establishmentId: est1,
        team: "Direction",
        registryNumber: 9100,
        firstName: "Olga",
        birthName: "Test",
        lastName: "Test",
        userId: u.owner!,
      })
      .returning({ id: schema.employees.id });
    await db.insert(schema.planningAbsences).values({
      organizationId: org,
      employeeId: e!.id,
      date: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }),
      kind: "conge_paye",
      createdBy: u.owner!,
    });
    await runAutomations(org, TODAY, 10);
    const bells = async (id: string) => (await bell(id, "automatisation")).map((x) => x.href!).sort();
    const rang = async (id: string) =>
      (
        await db
          .select()
          .from(D)
          .where(and(eq(D.userId, id), eq(D.channel, "push"), eq(D.status, "en_attente")))
      )
        .map((d) => (d.payload as { href: string }).href)
        .sort();
    const [owner, manager] = [await bells(u.owner!), await bells(u.manager!)];
    expect(manager.length).toBeGreaterThan(0);
    expect(await rang(u.manager!)).toEqual(manager);
    // L'autre restaurant n'a personne d'autre : la personne en congé reste prévenue sur son téléphone.
    expect(owner.length).toBeGreaterThan(manager.length);
    expect(await rang(u.owner!)).toEqual(owner.filter((h) => !manager.includes(h)));
  });
});
