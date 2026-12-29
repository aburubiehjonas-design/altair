/** Audit 360°, chantier 08, tour 23 : thermomètres et Marketing en attente dans « À faire ». Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { recurringDrafts } from "@/lib/services/purchasing/order-templates";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { marketingToday } from "@/lib/services/marketing/today";
import { GOOGLE_PROVIDER } from "@/lib/services/marketing/google-connection";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { postsToApprove } from "@/lib/services/marketing/social-suivi";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T10:00:00Z");
const day = 86_400_000;
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, estB: string;

/** Commande récurrente préparée, mercuriale reçue, publication Xiaohongshu et document à signer pour la personne elle-même. */
async function prepared(t: Tenant, establishmentId: string) {
  const own = { organizationId: t.ctx.organizationId, establishmentId };
  const [supplier] = await db
    .insert(schema.suppliers)
    .values({ organizationId: own.organizationId, name: "Crèmerie fictive", createdBy: t.ctx.userId })
    .returning();
  const [template] = await db
    .insert(schema.orderTemplates)
    .values({ ...own, supplierId: supplier!.id, name: "Crèmerie du lundi", createdBy: t.ctx.userId })
    .returning();
  const order = (expectedDate: string, extra: object) => ({
    ...own,
    supplierId: supplier!.id,
    expectedDate,
    createdBy: t.ctx.userId,
    ...extra,
  });
  const from = { templateId: template!.id };
  const orders = await db
    .insert(schema.purchaseOrders)
    .values([
      order("2026-12-24", from),
      // Déjà envoyée, livraison passée, brouillon fait à la main : pas de ligne.
      order("2026-12-28", { ...from, status: "sent", number: "BC-FICTIF-1" }),
      order("2026-12-20", from),
      order("2026-12-28", {}),
    ])
    .returning({ id: schema.purchaseOrders.id });
  const [inbox] = await db
    .insert(schema.priceListInboxes)
    .values({ token: establishmentId.slice(0, 8), establishmentId })
    .returning();
  const mail = async (n: number, reviewedAt: Date | null) => {
    const [m] = await db
      .insert(schema.priceListMails)
      .values({ inboxId: inbox!.id, messageId: `fictif-${n}`, receivedAt: now, status: "traite" })
      .returning();
    const [r] = await db
      .insert(schema.priceListMailResults)
      .values({
        organizationId: own.organizationId,
        mailId: m!.id,
        supplierId: supplier!.id,
        status: "a_verifier",
        reviewedAt,
        pending: [
          {
            line: 1,
            ref: null,
            name: "Beurre fictif",
            rawPrice: "9,90",
            itemId: null,
            itemName: null,
            newPrice: null,
            oldPrice: null,
            variation: null,
            reason: "non_reconnu",
          },
        ],
      })
      .returning();
    return r!.id;
  };
  const list = await mail(1, null);
  await mail(2, now);
  const xhs = (at: number, status: string) => ({
    ...own,
    kind: "plat",
    label: "Plat fictif",
    title: "Titre",
    body: "Texte",
    mediaIds: ["00000000-0000-4000-8000-000000000001"],
    scheduledAt: new Date(now.getTime() + at),
    status,
  });
  await db.insert(schema.xiaohongshuPosts).values([xhs(day, "a_valider"), xhs(-day, "a_valider"), xhs(day, "prete")]);
  const e = await createEmployee(t.ctx, { establishmentId, team: "Salle", firstName: "Lina", birthName: "Exemple" });
  await db.update(schema.employees).set({ userId: t.ctx.userId }).where(eq(schema.employees.id, e.id));
  const sign = (title: string, status: string, expiresAt: string) => ({
    ...own,
    employeeId: e.id,
    kind: "avenant",
    createdBy: t.ctx.userId,
    title,
    status,
    fileName: "avenant.pdf",
    documentPdf: Buffer.from("fictif"),
    documentSha256: "0".repeat(64),
    signerEmail: "lina@exemple.test",
    employerName: "Employeur fictif",
    tokenHash: `${title}-${establishmentId}`,
    expiresAt: new Date(expiresAt),
  });
  await db
    .insert(schema.signatureRequests)
    .values([
      sign("Avenant", "en_attente", "2027-01-05"),
      sign("Expiré", "en_attente", "2026-12-01"),
      sign("Refusé", "refuse", "2027-01-05"),
    ]);
  return { order: orders[0]!.id, list };
}

async function waiting(t: Tenant, establishmentId: string) {
  const own = { organizationId: t.ctx.organizationId, establishmentId };
  const post = (status: string, at: number, n: number) => ({
    ...own,
    source: "manuel",
    networks: ["instagram"],
    caption: `Publication fictive ${n}`,
    scheduledAt: new Date(now.getTime() + at),
    status,
    publicToken: `jeton-fictif-${establishmentId}-${n}`,
  });
  const posts = await db
    .insert(schema.socialPosts)
    .values([
      post("a_valider", 3 * day, 1),
      post("a_valider", day, 2),
      post("a_valider", -90 * day, 3),
      post("echec", -day, 4),
      post("echec", -20 * day, 5),
    ])
    .returning({ id: schema.socialPosts.id });
  await db.insert(schema.groupBookings).values({
    ...own,
    externalRef: `REF-${establishmentId}`,
    day: "2027-01-10",
    time: "12:30",
    service: "dejeuner",
    state: "confirmee",
    toValidate: true,
    origin: "pdf",
    pax: 40,
  });
  // Deux actualités Google arrêtées, une troisième qu'ALTAIR relancera seul (C08-173).
  const news = (n: number, status: string, nextAttemptAt: Date | null = null) => ({
    ...own,
    source: "manuel",
    generator: "ia",
    summary: `Actualité fictive ${n}`,
    scheduledFor: new Date(now.getTime() - day),
    status,
    nextAttemptAt,
    publicToken: `actu-fictive-${establishmentId}-${n}`,
  });
  await db
    .insert(schema.googlePosts)
    .values([
      news(1, "echec"),
      news(2, "bloque"),
      news(3, "echec", new Date(now.getTime() + day)),
      news(4, "brouillon"),
      news(5, "brouillon"),
    ]);
  await db
    .insert(schema.haccpThermometers)
    .values({ ...own, name: "Sonde fictive", createdAt: new Date("2026-11-01") });
  return posts.map((p) => p.id);
}

beforeAll(async () => {
  await resetTestDatabase();
  const make = async (name: string) => {
    const t = await makeTenant(name, "owner", ["haccp", "rh", "achats", "marketing"]);
    const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
    return { t, id: (await createEstablishment(t.ctx, { companyId: co.id, name })).id };
  };
  ({ t: A, id: est } = await make("Accueil Fictif"));
  ({ t: B, id: estB } = await make("Voisin"));
});
afterAll(async () => {
  await pool.end();
});

const KEYS = [
  "haccp-thermometre-",
  "marketing-groupes-",
  "marketing-echecs-",
  "marketing-a-valider-",
  "marketing-actualites-",
];
const mine = async (ctx: AccessContext) =>
  (await homeTodo(ctx, ["haccp", "marketing"], now)).tasks.filter((t) => KEYS.some((k) => t.key.startsWith(k)));

describe("« À faire » : thermomètres et Marketing", () => {
  it("chaque chose en attente a sa tâche ; les vieux oublis et le voisin n'y sont pas", async () => {
    const ids = await waiting(A, est);
    await waiting(B, estB);
    const tasks = await mine(A.ctx);
    expect(Object.fromEntries(tasks.map((t) => [t.title, t.href]))).toEqual({
      "Thermomètre à vérifier": `/haccp/thermometres?e=${est}`,
      "Groupe à valider sous 48 h": `/groupes?e=${est}`,
      "2 actualités Google non parties": `/reputation/actualites?e=${est}#en-echec`,
      "2 actualités Google à valider": `/reputation/actualites?e=${est}`,
      "Publication en échec": `/reseaux-sociaux/${ids[3]}`,
      // La plus proche s'ouvre d'abord ; celle de 90 jours n'est pas comptée.
      "2 publications à valider": `/reseaux-sociaux/${ids[1]}`,
    });
    expect((await homeTodo(A.ctx, ["haccp", "marketing"], now)).failed).toEqual([]);
  });

  it("selon les droits : la lecture seule n'a aucune de ces tâches ; le restaurant d'un autre compte est refusé", async () => {
    expect(await mine({ ...A.ctx, role: "viewer" })).toEqual([]);
    expect((await mine({ ...A.ctx, role: "chef" })).map((t) => t.module)).toEqual(["haccp"]);
    await expect(postsToApprove(A.ctx, estB, now)).rejects.toThrow();
  });

  it("ce qui a été préparé tout seul et attend la personne : commande, prix reçus, Xiaohongshu, signature", async () => {
    const p = await prepared(A, est);
    await prepared(B, estB);
    const KEPT = ["achats-recurrente-", "achats-mercuriales", "marketing-xiaohongshu-", "rh-a-signer"];
    const of = async (ctx: AccessContext) =>
      (await homeTodo(ctx, ["achats", "rh", "marketing"], now)).tasks.filter((t) =>
        KEPT.some((k) => t.key.startsWith(k)),
      );
    const tasks = await of(A.ctx);
    expect(Object.fromEntries(tasks.map((t) => [t.title, [t.level, t.href]]))).toEqual({
      "Commande récurrente à envoyer : Crèmerie fictive": ["urgent", `/achats/commandes/${p.order}`],
      "Mercuriale reçue à vérifier": ["semaine", `/achats/mercuriales/recues#r-${p.list}`],
      "Publication Xiaohongshu à valider": ["semaine", `/xiaohongshu?e=${est}`],
      "Document à signer pour vous": ["semaine", "/mon-planning/documents"],
    });
    // Lecture seule : rien à faire chez les autres. Le comptable ne passe pas les commandes.
    expect((await of({ ...A.ctx, role: "viewer" })).map((t) => t.module)).not.toContain("achats");
    expect((await of({ ...A.ctx, role: "accountant" })).map((t) => t.module)).not.toContain("achats");
  });

  it("fournisseur archivé : son brouillon de commande récurrente n'est plus réclamé (C08-198)", async () => {
    const S = schema.suppliers;
    const archive = (at: Date | null) =>
      db.update(S).set({ archivedAt: at }).where(eq(S.organizationId, A.ctx.organizationId));
    const drafts = () => recurringDrafts(A.ctx, [est], "2026-12-23");
    expect((await drafts()).length).toBeGreaterThan(0);
    await archive(now);
    expect(await drafts()).toEqual([]);
    await archive(null);
  });

  it("marketing arrêté ou ouvert à tort : dit à l'accueil, puis parti une fois réglé (C08-255, C08-256)", async () => {
    const KEPT = [
      "marketing-ferme-reservable-",
      "marketing-page-coupee-",
      "marketing-google-ferme-",
      "marketing-xhs-",
      "marketing-pub-",
    ];
    const PAUSED = ["marketing-reponses-pause-", "marketing-actualites-pause-", "marketing-acces-meta-"];
    const of = async (ctx: AccessContext) => {
      const todo = await homeTodo(ctx, ["marketing"], now);
      expect(todo.failed).toEqual([]);
      return todo.tasks.filter((t) => [...KEPT, ...PAUSED].some((k) => t.key.startsWith(k))).map((t) => t.title);
    };
    expect(await of(A.ctx)).toEqual([]);
    const own = { organizationId: A.ctx.organizationId, establishmentId: est };
    await createDefaultServices(A.ctx, est, { serviceCapacity: 50 });
    const online = (enabled: boolean) =>
      saveOnlineSettings(A.ctx, {
        establishmentId: est,
        enabled,
        maxCovers: 8,
        autoConfirm: true,
        leadMinutes: 60,
        days: 60,
      });
    await online(true);
    const H = schema.haccpDaySettings,
      IC = schema.integrationConnections;
    const away = [{ from: "2026-12-23", to: "2027-01-03", label: "Congés" }];
    await db
      .insert(H)
      .values({ ...own, closures: away })
      .onConflictDoUpdate({ target: H.establishmentId, set: { closures: away } });
    const google = (openStatus: string) => ({ insights: { info: { openStatus } } });
    await db.insert(IC).values([
      { ...own, provider: GOOGLE_PROVIDER, status: "connected", publicConfig: google("CLOSED_TEMPORARILY") },
      {
        ...own,
        provider: "meta",
        status: "connected",
        secretEnc: "fictif",
        publicConfig: { igUserId: "1", expiry: { all: null, instagram: "2026-12-30T10:00:00Z" } },
      },
    ]);
    // La personne qui avait activé les actualités est partie.
    await db.insert(schema.googlePostSettings).values({ ...own, enabled: true, updatedBy: null });
    await db.insert(schema.reviewAutopublish).values({
      ...own,
      levels: { "5": { enabled: true } } as never,
      pausedReason: "compte parti",
    });
    await db.insert(schema.xiaohongshuProfiles).values({
      ...own,
      accountKey: "profil-fictif",
      accountName: "Profil fictif",
      linkedAt: now,
      linkedBy: A.ctx.userId,
    });
    await db
      .update(schema.xiaohongshuPosts)
      .set({ scheduledAt: new Date(now.getTime() - 3_600_000) })
      .where(and(eq(schema.xiaohongshuPosts.establishmentId, est), eq(schema.xiaohongshuPosts.status, "prete")));
    // « Fermé temporairement » sur Google pendant les congés : voulu, pas une tâche.
    expect((await of(A.ctx)).sort()).toEqual([
      "Accès à Instagram à renouveler",
      "Actualités Google en pause",
      "Publication Xiaohongshu jamais validée à temps",
      "Publication Xiaohongshu à publier",
      "Réponses automatiques aux avis en pause",
      "Réservable en ligne un jour de fermeture",
    ]);
    // Ouvrir l'accueil ne change pas la connexion Meta : une lecture à côté la passait « en erreur » et la tâche
    // disparaissait une fois sur quelques-unes (C04-405).
    const [meta] = await db
      .select({ status: IC.status, at: IC.lastSyncAt })
      .from(IC)
      .where(and(eq(IC.establishmentId, est), eq(IC.provider, "meta")));
    expect(meta).toEqual({ status: "connected", at: null });
    // Même liste que « Aujourd'hui » du module, et rien pour qui ne peut pas agir ou pour le voisin.
    const said = (await marketingToday(A.ctx, est, "2026-12-23", now)).alerts.map((a) => a.text).join("\n");
    for (const w of [
      "encore réservable en ligne",
      "avis en pause",
      "plus rien ne se prépare",
      "Instagram",
      "Xiaohongshu",
    ])
      expect(said).toContain(w);
    expect(await of({ ...A.ctx, role: "viewer" })).toEqual([]);
    expect(await of(B.ctx)).not.toContain("Réservable en ligne un jour de fermeture");
    await db
      .update(IC)
      .set({ publicConfig: google("CLOSED_PERMANENTLY") })
      .where(and(eq(IC.establishmentId, est), eq(IC.provider, GOOGLE_PROVIDER)));
    // La personne qui avait ouvert la page est partie : coupée, donc plus réservable (la cloche ne le disait qu'une fois).
    const RS = schema.reservationSettings;
    await db.update(RS).set({ onlineBy: null }).where(eq(RS.establishmentId, est));
    const cut = await of(A.ctx);
    expect(cut).toContain("Page de réservation coupée");
    expect(cut).not.toContain("Réservable en ligne un jour de fermeture");
    await online(false);
    const after = await of(A.ctx);
    expect(after).toContain("Google affiche « Fermé définitivement »");
    expect(after).not.toContain("Page de réservation coupée");
  });
});
