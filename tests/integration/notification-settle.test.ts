import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases";
import { archiveChecklistTemplate, saveChecklistTemplate } from "@/lib/services/haccp/haccp-routines";
import { runHaccpLateAlerts } from "@/lib/services/haccp/haccp-now";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit 360°, chantier 16, tour 9 : une alerte dont le problème est réglé n'est plus « non lue ». Données fictives. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let org: string, est: string, est2: string, emp: string, sup: string;
const N = schema.notifications;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Regle");
  org = A.ctx.organizationId;
  const co = await createCompany(A.ctx, { legalName: "Réglé SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du Port" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot du Parc" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeur Test" })).id;
  emp = (
    await db
      .insert(schema.employees)
      .values({
        organizationId: org,
        establishmentId: est,
        firstName: "Lina",
        lastName: "Test",
        birthName: "Test",
        team: "Salle",
        registryNumber: 1,
        userId: A.userId,
      })
      .returning({ id: schema.employees.id })
  )[0]!.id;
});
beforeEach(async () => {
  await db.delete(schema.notificationDeliveries);
  await db.delete(N);
});
afterAll(async () => {
  await pool.end();
});

const put = (kind: string, href: string, title = kind) =>
  db.insert(N).values({ organizationId: org, userId: A.userId, kind, title, href });
const unread = async () => (await db.select().from(N)).filter((n) => !n.readAt).map((n) => n.title);
const day = (d: number) =>
  new Date(Date.now() + d * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

describe("alertes réglées", () => {
  /** Chaque cas : l'alerte, ce qui attend dans le restaurant, et le geste qui le règle. */
  const cases: [string, string, () => Promise<() => Promise<unknown>>][] = [
    [
      "ecart_en_retard",
      "/haccp/actions-correctives",
      async () => {
        const T = schema.haccpCorrectiveActions;
        await db.insert(T).values({ organizationId: org, establishmentId: est, source: "manuel", title: "Écart" });
        return () => db.update(T).set({ closedAt: new Date(), closedBy: A.userId, actionTaken: "Produits jetés" });
      },
    ],
    [
      "livraison_en_retard",
      "/achats/receptions",
      async () => {
        const T = schema.purchaseOrders;
        await db.insert(T).values({
          organizationId: org,
          establishmentId: est,
          supplierId: sup,
          expectedDate: day(-1),
          status: "sent",
          createdBy: A.userId,
        });
        return () => db.update(T).set({ status: "cancelled" });
      },
    ],
    [
      "social_a_valider",
      "/instagram",
      async () => {
        const T = schema.socialPosts;
        await db.insert(T).values({
          organizationId: org,
          establishmentId: est,
          source: "manuel",
          networks: ["instagram"],
          caption: "Plat du jour",
          scheduledAt: new Date(),
          status: "a_valider",
          publicToken: "jeton-social",
        });
        return () => db.update(T).set({ status: "annule" });
      },
    ],
    [
      "google_post_a_valider",
      "/reputation/actualites",
      async () => {
        const T = schema.googlePosts;
        await db.insert(T).values({
          organizationId: org,
          establishmentId: est,
          source: "manuel",
          generator: "humain",
          summary: "Plat du jour",
          publicToken: "jeton-google",
          scheduledFor: new Date(),
          status: "brouillon",
        });
        return () => db.delete(T);
      },
    ],
    [
      "xiaohongshu_a_valider",
      "/xiaohongshu",
      async () => {
        const T = schema.xiaohongshuPosts;
        await db.insert(T).values({
          organizationId: org,
          establishmentId: est,
          kind: "plat",
          label: "Photo",
          title: "Titre",
          body: "Texte",
          mediaIds: [crypto.randomUUID()],
          scheduledAt: new Date(),
          status: "a_valider",
        });
        return () => db.update(T).set({ status: "annulee" });
      },
    ],
    [
      "transport_depose",
      "/rh/transports",
      async () => {
        const T = schema.employeeTransportPasses;
        await db.insert(T).values({
          organizationId: org,
          employeeId: emp,
          kind: "navigo_mois",
          amount: "90.80",
          coverStart: "2026-12-01",
          coverEnd: "2026-12-31",
          source: "salarie",
          createdBy: A.userId,
        });
        return () => db.update(T).set({ review: "valide" });
      },
    ],
  ];
  it.each(cases)("%s : gardée tant que cela attend dans son restaurant, réglée ensuite", async (kind, path, open) => {
    const solve = await open();
    await put(kind, `${path}?e=${est}`, "ici");
    await put(kind, `${path}?e=${est2}`, "autre restaurant");
    await put(kind, path, "sans restaurant");
    await put("temperature_hors_plage", `/haccp?e=${est}`, "autre sujet");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["autre sujet", "ici", "sans restaurant"]);
    await solve();
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["autre sujet"]);
  });

  it("livraison : le lien vers une seule commande ne regarde qu'elle", async () => {
    const T = schema.purchaseOrders;
    const mk = async () =>
      (
        await db
          .insert(T)
          .values({
            organizationId: org,
            establishmentId: est,
            supplierId: sup,
            expectedDate: day(0),
            status: "sent",
            createdBy: A.userId,
          })
          .returning({ id: T.id })
      )[0]!.id;
    const [one, two] = [await mk(), await mk()];
    await put("livraison_du_jour", `/achats/commandes/${one}`, "une");
    await put("livraison_du_jour", `/achats/commandes/${two}`, "deux");
    await db.update(T).set({ status: "cancelled" }).where(eq(T.id, one));
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["deux"]);
  });

  it("document signé et pointage fait : le rappel du salarié s'éteint, celui du responsable reste", async () => {
    const T = schema.signatureRequests;
    await db.insert(T).values({
      organizationId: org,
      establishmentId: est,
      employeeId: emp,
      kind: "contrat",
      title: "Contrat",
      fileName: "contrat.pdf",
      documentPdf: Buffer.from("%PDF-1.4"),
      documentSha256: "0".repeat(64),
      signerEmail: "lina@test.local",
      employerName: "Réglé SAS",
      tokenHash: "h",
      expiresAt: new Date(Date.now() + 86_400_000),
      createdBy: A.userId,
    });
    await put("document_a_signer", "/mon-planning/documents", "signer");
    await put("oubli_pointage", "/mon-planning", "pointer");
    await put("oubli_pointage", `/pointeuse/emargement?e=${est}`, "équipe");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["pointer", "signer", "équipe"]);
    await db.update(T).set({ status: "annule" });
    await db.insert(schema.clockEvents).values({
      organizationId: org,
      establishmentId: est,
      employeeId: emp,
      kind: "in",
      at: new Date(),
      day: day(0),
      source: "borne",
      createdBy: A.userId,
    });
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["équipe"]);
  });

  it("réglée puis de nouveau : la seconde alerte arrive, même dans les dix minutes", async () => {
    const send = () =>
      dispatchNotification(db, org, [A.userId], {
        category: "hygiene",
        kind: "ecart_ouvert",
        title: "Livraison non conforme",
        href: `/haccp/actions-correctives?e=${est}`,
      });
    await send();
    expect(await unread()).toHaveLength(1);
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
    await send();
    expect(await unread()).toEqual(["Livraison non conforme"]);
  });

  it("HACCP en retard : réglé quand tout est rattrapé, jamais celui de la veille ni tant qu'un retard reste", async () => {
    const list = async (name: string, dueBy: string) =>
      (await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name, items: ["Lavabo"], dueBy })).id;
    const late = await list("Ouverture", "10:00");
    await list("Fermeture", "23:30");
    const at = (h: string) => new Date(`2026-12-14T${h}:00Z`);
    await db.insert(N).values(
      ["2026-12-13T10:00:00Z", "2026-12-14T10:00:00Z"].map((t) => ({
        organizationId: org,
        userId: A.userId,
        kind: "haccp_en_retard",
        title: t.slice(8, 10),
        href: `/haccp?e=${est}`,
        createdAt: new Date(t),
      })),
    );
    // Rappels coupés dans les réglages : le retard existe toujours, rien n'est réglé.
    await db
      .insert(schema.haccpDaySettings)
      .values({ organizationId: org, establishmentId: est, alertAfterMinutes: null });
    await runHaccpLateAlerts(at("10:05"));
    expect((await unread()).sort()).toEqual(["13", "14"]);
    await archiveChecklistTemplate(A.ctx, late, true);
    await runHaccpLateAlerts(at("10:20"));
    expect(await unread()).toEqual(["13"]);
  });

  it("HACCP en retard : le nouveau rappel dit tout ce qui reste et remplace le précédent du jour", async () => {
    await db.delete(N);
    const day = "2026-12-15";
    const at = (h: string) => new Date(`${day}T${h}:00Z`);
    await db.update(schema.haccpDaySettings).set({ alertAfterMinutes: 15 });
    for (const [name, dueBy] of [
      ["Midi", "13:00"],
      ["Après-midi", "16:00"],
    ] as const)
      await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name, items: ["Lavabo"], dueBy });
    await db.update(schema.checklistTemplates).set({ createdAt: new Date("2026-12-01") });
    expect((await runHaccpLateAlerts(at("12:20"))).sent).toBe(1);
    expect(await unread()).toEqual(["HACCP en retard à Bistrot du Port : Midi"]);
    await db.update(N).set({ createdAt: at("12:20") });
    expect((await runHaccpLateAlerts(at("15:20"))).sent).toBe(1);
    expect(await unread()).toEqual(["HACCP en retard à Bistrot du Port : Après-midi et 1 autre"]);
    const all = await db.select({ body: N.body }).from(N);
    expect(all.map((x) => x.body).sort()).toEqual(["Après-midi (16 h 00) · Midi (13 h 00)", "Midi (13 h 00)"]);
  });
});
