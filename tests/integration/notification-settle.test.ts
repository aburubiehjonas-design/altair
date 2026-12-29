import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { archiveChecklistTemplate, saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { runHaccpLateAlerts } from "@/lib/services/haccp/haccp-now";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { deleteShift, updateShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { REVIEW_GONE } from "@/lib/google/moderation";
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

/** Service du jour dont l'oubli de pointage vient d'être annoncé. */
const missedShift = async (at = new Date()) =>
  (
    await db
      .insert(schema.shifts)
      .values({
        organizationId: org,
        establishmentId: est,
        employeeId: emp,
        team: "Salle",
        date: day(0),
        startTime: "10:00",
        endTime: "15:00",
        missedClockAlertAt: at,
        createdBy: A.userId,
      })
      .returning({ id: schema.shifts.id })
  )[0]!.id;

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
      "absence_demande",
      "/equipe/demandes",
      async () => {
        const T = schema.absenceRequests,
          E = schema.employees;
        await db.insert(T).values({
          organizationId: org,
          employeeId: emp,
          kind: "conge_paye",
          startDate: day(20),
          endDate: day(21),
          createdBy: A.userId,
        });
        // Salarié parti avant les jours demandés : plus rien à décider (C16-203).
        return () => db.update(E).set({ archivedAt: new Date() }).where(eq(E.id, emp));
      },
    ],
    [
      "acompte_demande",
      "/rh/acomptes",
      async () => {
        const T = schema.payrollDeductions;
        await db.update(schema.employees).set({ archivedAt: null }).where(eq(schema.employees.id, emp));
        await db.insert(T).values({
          organizationId: org,
          establishmentId: est,
          employeeId: emp,
          kind: "acompte",
          status: "demande",
          monthFrom: day(0).slice(0, 7),
          monthTo: day(0).slice(0, 7),
          amount: "150.00",
          requestedByEmployee: true,
        });
        return () => db.delete(T);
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
    await put("releve_saisi_en_retard", `/haccp?e=${est}`, "autre sujet");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["autre sujet", "ici", "sans restaurant"]);
    await solve();
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["autre sujet"]);
  });

  it("réservations, groupe, demande de prix, commentaires, fermeture annulée : réglés une fois traités (C16-134)", async () => {
    const L = schema.leads,
      Q = schema.priceRequests,
      X = schema.xiaohongshuPosts,
      O = schema.organizations,
      R = schema.reservations;
    const scope = { organizationId: org, establishmentId: est };
    const [lead] = await db
      .insert(L)
      .values({ ...scope, title: "Repas", contactName: "Client Test", createdBy: A.userId })
      .returning({ id: L.id });
    const [q] = await db
      .insert(Q)
      .values({ ...scope, number: "DP-1", title: "Légumes", replyBy: day(2), status: "envoyee", createdBy: A.userId })
      .returning({ id: Q.id });
    await db.insert(X).values({
      ...scope,
      kind: "plat",
      label: "Photo",
      title: "Titre",
      body: "Texte",
      mediaIds: [crypto.randomUUID()],
      scheduledAt: new Date(),
      status: "publiee",
      commentsDue: true,
    });
    await db.insert(R).values({
      ...scope,
      day: day(1),
      time: "20:00",
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 90_000_000),
      covers: 2,
      name: "Client",
      status: "en_attente",
      createdBy: A.userId,
    });
    await db.update(O).set({ closureRequestedAt: new Date() }).where(eq(O.id, org));
    await put("groupe_en_ligne", `/groupes?e=${est}&demande=${lead!.id}#demande-${lead!.id}`, "groupe");
    await put("demande_prix_reponse", `/achats/demandes-de-prix/${q!.id}`, "prix");
    await put("xiaohongshu_commentaires", `/xiaohongshu/commentaires?e=${est}`, "commentaires");
    await put("fermeture_rappel", "/administration/fermer", "fermeture");
    const asked = "Bistrot : Réservation en ligne à confirmer : Client, 2 pers.";
    await put("reservation_en_ligne", `/reservations?e=${est}&d=${day(1)}`, asked);
    await put("reservation_en_ligne", `/reservations-google?e=${est}&j=${day(0)}#jour-${day(0)}`, "aujourd'hui");
    await put("reservation_en_ligne", `/reservations-google?e=${est}&j=${day(-1)}#jour-${day(-1)}`, "hier");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(
      ["groupe", "prix", "commentaires", "fermeture", asked, "aujourd'hui"].sort(),
    );
    await db.update(L).set({ stage: "contacte" });
    await db.update(Q).set({ status: "annulee" });
    await db.update(X).set({ commentsDue: false });
    await db.update(R).set({ status: "confirmee" });
    await db.update(O).set({ closureRequestedAt: null }).where(eq(O.id, org));
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["aujourd'hui"]);
  });

  it("campagne du groupe : le lien vers une seule publication ou actualité ne regarde qu'elle (C04-260)", async () => {
    const G = schema.googlePosts,
      S = schema.socialPosts;
    const own = { organizationId: org, establishmentId: est, source: "manuel" };
    const google = (n: number) => ({
      ...own,
      generator: "humain",
      summary: "Menu fictif",
      publicToken: `campagne-google-${n}`,
      scheduledFor: new Date(),
      status: "brouillon",
    });
    const social = (n: number) => ({
      ...own,
      networks: ["instagram"],
      caption: "Menu fictif",
      publicToken: `campagne-social-${n}`,
      scheduledAt: new Date(),
      status: "a_valider",
    });
    const g = await db
      .insert(G)
      .values([google(1), google(2)])
      .returning({ id: G.id });
    const s = await db
      .insert(S)
      .values([social(1), social(2)])
      .returning({ id: S.id });
    for (const [i, r] of g.entries()) await put("google_post_a_valider", `/reputation/actualites/${r.id}`, `g${i}`);
    for (const [i, r] of s.entries()) await put("social_a_valider", `/reseaux-sociaux/${r.id}`, `s${i}`);
    await db.update(G).set({ status: "planifie" }).where(eq(G.id, g[0]!.id));
    await db.update(S).set({ status: "planifie" }).where(eq(S.id, s[0]!.id));
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["g1", "s1"]);
    await db.delete(G);
    await db.delete(S);
  });

  it("alertes groupées sur les avis : réglées quand plus aucun de ces avis n'attend (C04-425)", async () => {
    const V = schema.reviews,
      Q = schema.reviewPublications;
    const avis = async (establishmentId: string, rating: number, v: Partial<typeof V.$inferInsert> = {}) =>
      (
        await db
          .insert(V)
          .values({
            organizationId: org,
            establishmentId,
            source: "google",
            rating,
            text: "Avis fictif",
            reviewedOn: day(-2),
            fingerprint: crypto.randomUUID(),
            createdBy: A.userId,
            ...v,
          })
          .returning({ id: V.id })
      )[0]!.id;
    const envoi = (reviewId: string, status: string, lastError: string | null = null) =>
      db.insert(Q).values({
        organizationId: org,
        establishmentId: est,
        reviewId,
        status,
        lastError,
        rating: 4,
        text: "Merci",
        scheduledFor: new Date(),
        requestedBy: A.userId,
      });
    const vieux = { createdAt: new Date(Date.now() - 5 * 86_400_000) };
    const retenu = await avis(est, 4, vieux);
    await envoi(retenu, "blocked");
    const annule = await avis(est, 4, vieux);
    await envoi(annule, "cancelled");
    // Annulée il y a longtemps, jamais reprise : elle ne retient pas l'alerte d'aujourd'hui (C04-427).
    const oubliee = await avis(est, 4, vieux);
    await envoi(oubliee, "cancelled");
    await db.update(Q).set({ updatedAt: vieux.createdAt }).where(eq(Q.reviewId, oubliee));
    const recu = await avis(est, 1);
    // Ceux-là n'ont aucune de ces alertes : autre restaurant, autre note, ancien.
    await avis(est2, 1);
    await avis(est, 5);
    await avis(est, 1, vieux);
    const seul = await avis(est, 2, vieux);
    const liste = `/reputation?e=${est}&f=a_repondre`;
    await put("avis_alerte", liste, "Anciens avis : 1 réponse à relire");
    await put("avis_alerte", liste, "Réponses aux avis annulées : la personne n'a plus accès");
    await put("avis_alerte", liste, "2 avis 1 ★ importés : Bistrot du Port");
    await put("avis_transmis", liste, "2 avis 1 ★ à prendre en charge : Bistrot du Port");
    await put("avis_alerte", `/reputation/${seul}`, "un seul avis");
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(5);
    const repondre = (id: string) =>
      db.update(V).set({ replyText: "Merci", repliedAt: new Date() }).where(eq(V.id, id));
    await repondre(retenu);
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(4);
    await repondre(annule);
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(3);
    await repondre(recu);
    // Supprimé chez Google : plus personne ne peut y répondre.
    await envoi(seul, "cancelled", REVIEW_GONE);
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
    await db.delete(Q);
    await db.delete(V);
  });

  it("publications en échec : la liste d'un restaurant ne regarde que les siennes (C04-425)", async () => {
    const S = schema.socialPosts;
    const echec = (establishmentId: string) => ({
      organizationId: org,
      establishmentId,
      source: "manuel",
      networks: ["facebook"],
      caption: "Plat fictif",
      publicToken: `echec-${establishmentId}`,
      scheduledAt: new Date(),
      status: "echec",
    });
    await db.insert(S).values([echec(est), echec(est2)]);
    await put("social_echec", `/facebook?e=${est}#en-echec`, "port");
    await put("social_echec", `/facebook?e=${est2}#en-echec`, "parc");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["parc", "port"]);
    await db.update(S).set({ status: "publie" }).where(eq(S.establishmentId, est));
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["parc"]);
    await db.delete(S);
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
    await missedShift();
    await put("oubli_pointage", "/mon-planning", "pointer");
    await put("oubli_pointage", `/pointeuse/emargement?e=${est}`, "équipe");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["pointer", "signer", "équipe"]);
    // Délai de signature passé : le salarié ne peut plus rien faire, son rappel s'éteint.
    await db.update(T).set({ expiresAt: new Date(Date.now() - 60_000) });
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["pointer", "équipe"]);
    await put("document_a_signer", "/mon-planning/documents", "signer");
    await db.update(T).set({ expiresAt: new Date(Date.now() + 86_400_000) });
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

  it("« Pensez à pointer » d'un service passé ne compte plus, celui du responsable reste", async () => {
    const N = schema.notifications;
    const old = new Date(Date.now() - 25 * 3_600_000);
    await missedShift(old);
    await missedShift();
    await put("oubli_pointage", "/mon-planning/pointer", "hier");
    await put("oubli_pointage", `/pointeuse/emargement?e=${est}`, "équipe");
    await db.update(N).set({ createdAt: old });
    await put("oubli_pointage", "/mon-planning/pointer", "aujourd'hui");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["aujourd'hui", "équipe"]);
  });

  it("service décalé, supprimé, ou absence notée après l'alerte : « Pensez à pointer » ne demande plus rien (C16-284)", async () => {
    const S = schema.shifts,
      P = schema.planningAbsences;
    const told = async () => {
      await db.delete(S);
      await db.delete(P);
      await db.delete(N);
      const id = await missedShift();
      await put("oubli_pointage", "/mon-planning/pointer", "salarié");
      await put("oubli_pointage", `/pointeuse/emargement?e=${est}`, "équipe");
      await settleSolvedAlerts();
      expect((await unread()).sort()).toEqual(["salarié", "équipe"]);
      return id;
    };
    const annulerPointages = () =>
      db
        .update(schema.clockEvents)
        .set({ status: "annule", cancelReason: "Fin de l'essai" })
        .where(ne(schema.clockEvents.status, "annule"));
    // Arrivée pointée « maintenant » par un essai précédent : après 8 h, elle comptait pour ce service de 10 h.
    await annulerPointages();
    const id = await told();
    await updateShift(A.ctx, id, {
      establishmentId: est,
      employeeId: emp,
      date: day(0),
      startTime: "18:00",
      endTime: "23:00",
      breakMinutes: 0,
    });
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
    await deleteShift(A.ctx, await told());
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
    // Borne sans réseau : l'arrivée pointée à l'heure n'arrive qu'après l'alerte (C16-326). Celle du midi ne vaut pas pour le soir.
    const shift = await told();
    const at = async (minutesFromStart: number) => {
      await db.execute(sql`insert into clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, status, created_by)
        select organization_id, establishment_id, employee_id, 'in',
          ((date + start_time::time) at time zone 'Europe/Paris') + ${minutesFromStart} * interval '1 minute', date, 'hors_ligne', 'a_valider', ${A.userId}
        from shifts where id = ${shift}`);
      await db.execute(
        sql`update shifts set missed_clock_alert_at = ((date + start_time::time) at time zone 'Europe/Paris') + interval '20 minutes' where id = ${shift}`,
      );
      await db.execute(sql`update notifications set created_at = (select missed_clock_alert_at from shifts where id = ${shift})
        where organization_id = ${org}`);
      await settleSolvedAlerts();
      return unread();
    };
    expect(await at(-300)).toContain("équipe");
    expect(await at(40)).toContain("équipe");
    expect(await at(-5)).toEqual([]);
    await annulerPointages();
    await told();
    await setAbsence(A.ctx, { employeeId: emp, date: day(0), kind: "maladie" });
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
    await db.delete(S);
    await db.delete(P);
  });

  it.each([
    ["temperature_hors_plage", "releve_hors_plage", "huile"],
    ["temperature_hors_plage", "sonde_hors_plage", "sonde_muette"],
    ["huile_non_conforme", "huile", "manuel"],
    ["temperature_produit_non_conforme", "temperature_produit", "manuel"],
    ["refroidissement_non_conforme", "refroidissement", "manuel"],
    ["liste_controle_non_conforme", "liste_controle", "manuel"],
    ["rappel_produit", "rappel_produit", "manuel"],
    ["rappel_fournisseur", "rappel_fournisseur", "manuel"],
    ["tiac", "tiac", "manuel"],
    ["nuisibles_activite", "nuisibles", "manuel"],
  ])("%s : réglée quand l'écart « %s » est clos, même si un autre reste ouvert", async (kind, source, other) => {
    const T = schema.haccpCorrectiveActions;
    const open = async (src: string) =>
      (
        await db
          .insert(T)
          .values({ organizationId: org, establishmentId: est, source: src, title: "Écart" })
          .returning({ id: T.id })
      )[0]!.id;
    const [id] = [await open(source), await open(other)];
    await put(kind, `/haccp?e=${est}`);
    await settleSolvedAlerts();
    expect(await unread()).toEqual([kind]);
    await db.update(T).set({ closedAt: new Date(), closedBy: A.userId, actionTaken: "Fait" }).where(eq(T.id, id));
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
    await db.update(T).set({ closedAt: new Date(), closedBy: A.userId, actionTaken: "Fait" }).where(isNull(T.closedAt));
  });

  it("planning à signer : réglé par la signature de cette période, pas d'une autre, et l'annonce du planning reste", async () => {
    const T = schema.planningSignatures;
    const sign = (period: string, weekStart: string, periodEnd: string) =>
      db.insert(T).values({
        organizationId: org,
        establishmentId: est,
        employeeId: emp,
        period,
        weekStart,
        periodEnd,
        contentHash: "h",
        signaturePng: Buffer.from("x"),
        userId: A.userId,
      });
    await put("planning", "/mon-planning/signer?periode=semaine&debut=2026-12-14", "semaine");
    await put("planning", "/mon-planning/signer?periode=mois&debut=2026-11-01", "novembre");
    await put("planning", "/mon-planning?semaine=2026-12-14", "publié");
    await sign("semaine", "2026-12-07", "2026-12-13");
    await sign("semaine", "2026-11-02", "2026-11-08");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["novembre", "publié", "semaine"]);
    await sign("mois", "2026-12-01", "2026-12-31");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["novembre", "publié"]);
  });

  it("titre de transport demandé : réglé par le dépôt ou par « je n'ai pas d'abonnement »", async () => {
    const ask = () => put("justificatif_transport", "/mon-planning/transport");
    await ask();
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(1);
    await db.insert(schema.employeeTransportPasses).values({
      organizationId: org,
      employeeId: emp,
      kind: "navigo_mois",
      amount: "90.80",
      coverStart: "2027-01-01",
      coverEnd: "2027-01-31",
      source: "salarie",
      createdBy: A.userId,
    });
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
    await ask();
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(1);
    await db.insert(schema.employeeTransportRequests).values({
      organizationId: org,
      employeeId: emp,
      month: "2027-02",
      reason: "manquant",
      answer: "sans_abonnement",
      answeredAt: new Date(),
    });
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
  });

  it("brouillon de commande et demande au site : réglés une fois traités", async () => {
    const T = schema.purchaseOrders,
      F = schema.feedbackItems;
    const [o] = await db
      .insert(T)
      .values({
        organizationId: org,
        establishmentId: est,
        supplierId: sup,
        expectedDate: day(2),
        status: "draft",
        createdBy: A.userId,
      })
      .returning({ id: T.id });
    const [f] = await db
      .insert(F)
      .values({
        organizationId: org,
        number: 1,
        kind: "idee",
        title: "Idée",
        appVersion: "0.1",
        authorRole: "owner",
        authorId: A.userId,
      })
      .returning({ id: F.id });
    await put("commande_recurrente", `/achats/commandes/${o!.id}`, "brouillon");
    await put("commande_recurrente", "/achats/commandes/recurrentes", "non préparée");
    await put("feedback_nouveau", `/plateforme/demandes/${f!.id}`, "demande");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["brouillon", "demande", "non préparée"]);
    await db.update(T).set({ approvalRequestedAt: new Date() }).where(eq(T.id, o!.id));
    await db.update(F).set({ firstResponseAt: new Date() });
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["non préparée"]);
  });

  it("accès à retirer : réglé quand cette personne n'a plus d'accès", async () => {
    const [u] = await db
      .insert(schema.users)
      .values({ email: "marc@test.local", displayName: "Marc Sorti", passwordHash: "x" })
      .returning({ id: schema.users.id });
    await db
      .insert(schema.memberships)
      .values({ organizationId: org, userId: u!.id, role: "manager", allEstablishments: true });
    await db.insert(schema.employees).values({
      organizationId: org,
      establishmentId: est,
      firstName: "Marc",
      lastName: "",
      birthName: "Sorti",
      team: "Salle",
      registryNumber: 2,
      userId: u!.id,
    });
    await put("acces_conserve", "/administration/membres", "Accès à retirer : Marc Sorti");
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(1);
    await db.delete(schema.memberships).where(eq(schema.memberships.userId, u!.id));
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
  });

  it("mercuriale à vérifier et brouillon d'automatisation : réglés une fois relus", async () => {
    const [inbox] = await db
      .insert(schema.priceListInboxes)
      .values({ establishmentId: est, token: "tarif001", createdBy: A.userId })
      .returning({ id: schema.priceListInboxes.id });
    const [mail] = await db
      .insert(schema.priceListMails)
      .values({ inboxId: inbox!.id, messageId: "m1", receivedAt: new Date(), status: "traite" })
      .returning({ id: schema.priceListMails.id });
    const R = schema.priceListMailResults;
    const [r] = await db
      .insert(R)
      .values({ organizationId: org, mailId: mail!.id, status: "a_verifier" })
      .returning({ id: R.id });
    await put("mercuriale_recue", `/achats/mercuriales/recues#r-${r!.id}`, "mercuriale");
    await put("automatisation", "/achats/commandes", "information");
    await put("automatisation", `/automatisations/brouillons/${crypto.randomUUID()}`, "brouillon disparu");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["information", "mercuriale"]);
    await db.update(R).set({ reviewedAt: new Date() });
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["information"]);
  });

  it("thermomètres et préavis : le nouveau remplace l'ancien même si le nombre change dans le titre", async () => {
    const at = (kind: string, title: string, href: string, days: number) =>
      db.insert(N).values({
        organizationId: org,
        userId: A.userId,
        kind,
        title,
        href,
        createdAt: new Date(Date.now() - days * 86_400_000),
      });
    const th = `/haccp/thermometres?e=${est}`;
    await at("thermometre_a_verifier", "Bistrot : thermomètre « Bar » à vérifier", th, 8);
    await at("thermometre_a_verifier", "Thermomètre « Bar » non fiable : écart de 3 °C", th, 7);
    await at("thermometre_a_verifier", "Bistrot : 2 thermomètres à vérifier", th, 1);
    await at("conservation_preavis", "3 fiches arrivent", "/administration/donnees/conservation#cv", 8);
    await at("conservation_preavis", "4 fiches arrivent", "/administration/donnees/conservation#cv", 1);
    await at("conservation_preavis", "1 fiche arrive", "/administration/donnees/conservation#paie", 8);
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual([
      "1 fiche arrive",
      "4 fiches arrivent",
      "Bistrot : 2 thermomètres à vérifier",
      "Thermomètre « Bar » non fiable : écart de 3 °C",
    ]);
  });

  it("rappel de la semaine : le nouveau remplace l'ancien, pas celui d'un autre restaurant", async () => {
    const at = (title: string, days: number) =>
      db.insert(N).values({
        organizationId: org,
        userId: A.userId,
        kind: "entretien_a_suivre",
        title,
        body: `il y a ${days} jours`,
        createdAt: new Date(Date.now() - days * 86_400_000),
      });
    await at("Bistrot du Port : pannes et entretien à suivre", 7);
    await at("Bistrot du Port : pannes et entretien à suivre", 0);
    await at("Bistrot du Parc : pannes et entretien à suivre", 7);
    await settleSolvedAlerts();
    const left = (await db.select().from(N)).filter((n) => !n.readAt).map((n) => `${n.title.slice(0, 15)} ${n.body}`);
    expect(left.sort()).toEqual(["Bistrot du Parc il y a 7 jours", "Bistrot du Port il y a 0 jours"]);
  });

  it("compte Google relié de nouveau : son alerte s'éteint, celle d'un avis reste", async () => {
    const T = schema.integrationConnections;
    await db
      .insert(T)
      .values({ organizationId: org, provider: "google_account", status: "error", lastError: "Retiré" });
    await put("avis_alerte", "/administration/connexions", "google");
    await put("avis_alerte", `/reputation?e=${est}`, "avis");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["avis", "google"]);
    await db.update(T).set({ status: "connected", lastError: null });
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["avis"]);
  });

  it("avis : l'alerte s'éteint pour tous quand un collègue a répondu, ou quand l'avis a disparu", async () => {
    const V = schema.reviews;
    const review = async (rating: number, repliedAt: Date | null = null) =>
      (
        await db
          .insert(V)
          .values({
            organizationId: org,
            establishmentId: est,
            source: "google",
            reviewedOn: day(0),
            rating,
            fingerprint: `avis-${rating}`,
            repliedAt,
            createdBy: A.userId,
          })
          .returning({ id: V.id })
      )[0]!.id;
    const toAnswer = await review(1);
    const forwarded = await review(2);
    // Réponse déjà en ligne avant l'alerte (note changée par le client) : elle est à relire, l'alerte reste.
    const reread = await review(3, new Date(Date.now() - 86_400_000));
    await put("avis_alerte", `/reputation/${toAnswer}`, "à répondre");
    await put("avis_transmis", `/reputation/${forwarded}`, "transmis");
    await put("avis_alerte", `/reputation/${reread}`, "à relire");
    await put("avis_alerte", "/reputation/00000000-0000-4000-8000-000000000000", "effacé");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["transmis", "à relire", "à répondre"]);
    await db
      .update(V)
      .set({ repliedAt: new Date() })
      .where(inArray(V.id, [toAnswer, forwarded]));
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["à relire"]);
  });

  it("Xiaohongshu : « prêtes » reste à lire tant qu'elle n'est pas publiée, « à valider » suit la validation (C04-254)", async () => {
    const T = schema.xiaohongshuPosts;
    const [x] = await db
      .insert(T)
      .values({
        organizationId: org,
        establishmentId: est,
        kind: "plat",
        source: "manuel",
        status: "prete",
        label: "Plat du jour",
        title: "测试",
        body: "测试",
        mediaIds: ["00000000-0000-4000-8000-000000000001"],
        scheduledAt: new Date(),
      })
      .returning({ id: T.id });
    await put("xiaohongshu_a_valider", `/xiaohongshu?e=${est}`, "1 publication Xiaohongshu prête");
    await put("xiaohongshu_a_valider", `/xiaohongshu?e=${est}`, "1 publication Xiaohongshu à valider");
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["1 publication Xiaohongshu prête"]);
    await db.update(T).set({ status: "publiee" }).where(eq(T.id, x!.id));
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
  });

  it("actualité Google et réponses automatiques : éteintes une fois corrigées, remises en marche ou reparties (C04-255)", async () => {
    const P = schema.googlePosts,
      S = schema.googlePostSettings,
      A2 = schema.reviewAutopublish,
      R = schema.reviewPublications,
      old = new Date(Date.now() - 60_000);
    const [p] = await db
      .insert(P)
      .values({
        organizationId: org,
        establishmentId: est,
        source: "manuel",
        generator: "humain",
        summary: "Plat du jour",
        publicToken: "jeton-actualite",
        scheduledFor: new Date(),
        status: "bloque",
      })
      .returning({ id: P.id });
    const [v] = await db
      .insert(schema.reviews)
      .values({
        organizationId: org,
        establishmentId: est,
        source: "google",
        reviewedOn: day(0),
        rating: 5,
        fingerprint: "avis-attente",
        createdBy: A.userId,
      })
      .returning({ id: schema.reviews.id });
    await db.insert(S).values({ organizationId: org, establishmentId: est, enabled: true, updatedAt: old });
    await db
      .insert(A2)
      .values({ organizationId: org, establishmentId: est, levels: {} as never, pausedReason: "Personne partie" });
    await db.insert(R).values({
      organizationId: org,
      establishmentId: est,
      reviewId: v!.id,
      status: "failed",
      rating: 5,
      text: "Merci",
      lastError: "Accès refusé",
      nextAttemptAt: new Date(),
    });
    await put("avis_alerte", `/reputation/actualites/${p!.id}`, "actualité");
    await put("avis_alerte", `/reputation/actualites/reglages?e=${est}`, "préparation");
    await put("avis_alerte", `/reputation/reponses?e=${est}`, "pause");
    await put("avis_alerte", `/reputation?e=${est}`, "Réponses aux avis en attente : accès refusé par Google");
    await put("avis_alerte", `/reputation/reponses?e=${est2}`, "pause ailleurs");
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(4);
    await db.update(P).set({ status: "planifie" });
    await db.update(S).set({ updatedAt: new Date(Date.now() + 60_000) });
    await db.update(A2).set({ pausedReason: null });
    await db.update(R).set({ status: "published", nextAttemptAt: null, lastError: null });
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
  });

  it("publication non parue : éteinte une fois reprogrammée, celle d'une autre publication reste", async () => {
    const T = schema.socialPosts;
    const post = async (n: number) =>
      (
        await db
          .insert(T)
          .values({
            organizationId: org,
            establishmentId: est,
            source: "manuel",
            networks: ["facebook"],
            caption: "Plat du jour",
            scheduledAt: new Date(),
            status: "echec",
            publicToken: `jeton-echec-${n}`,
          })
          .returning({ id: T.id })
      )[0]!.id;
    const [a, b] = [await post(1), await post(2)];
    await put("social_echec", `/reseaux-sociaux/${a}`, "a");
    await put("social_echec", `/reseaux-sociaux/${b}`, "b");
    await put("social_echec", "/facebook#en-echec", "liste");
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(3);
    await db.update(T).set({ status: "planifie" }).where(eq(T.id, a));
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["b", "liste"]);
    await db.delete(T).where(eq(T.id, b));
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
  });

  it("« C'est l'heure de publier » : éteinte une fois la publication faite", async () => {
    const T = schema.xiaohongshuPosts;
    const [p] = await db
      .insert(T)
      .values({
        organizationId: org,
        establishmentId: est,
        kind: "plat",
        label: "Photo",
        title: "Titre",
        body: "Texte",
        mediaIds: [crypto.randomUUID()],
        scheduledAt: new Date(),
        status: "prete",
      })
      .returning({ id: T.id });
    await put("xiaohongshu_publier", `/xiaohongshu/publier/${p!.id}`);
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(1);
    await db.update(T).set({ status: "publiee", publishedAt: new Date() }).where(eq(T.id, p!.id));
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
  });

  it("situation à valider : réglée une fois décidée", async () => {
    const [rule] = await db
      .insert(schema.automationRules)
      .values({ organizationId: org, name: "Règle", trigger: "alertes", createdBy: A.userId })
      .returning({ id: schema.automationRules.id });
    const T = schema.automationApprovals;
    await db.insert(T).values({
      organizationId: org,
      ruleId: rule!.id,
      approverId: A.userId,
      day: day(0),
      itemKey: "k",
      title: "Situation",
      href: "/alertes",
    });
    await put("automatisation_a_valider", "/automatisations/validations");
    await settleSolvedAlerts();
    expect(await unread()).toHaveLength(1);
    await db.update(T).set({ status: "approved", decidedAt: new Date(), decidedBy: A.userId });
    await settleSolvedAlerts();
    expect(await unread()).toEqual([]);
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
    expect(all.map((x) => x.body).sort()).toEqual(
      [
        "À faire avant 13 h 00, pas encore noté. Touchez pour ouvrir la page HACCP.",
        "Après-midi (16 h 00) · Midi (13 h 00)",
      ].sort(),
    );
  });

  it("HACCP en retard : fermeture notée après le rappel, il ne reste pas « non lu » (C16-280)", async () => {
    await db.delete(N);
    const day = "2026-12-16";
    const at = (h: string) => new Date(`${day}T${h}:00Z`);
    expect((await runHaccpLateAlerts(at("12:20"))).sent).toBe(1);
    await db.update(N).set({ createdAt: at("12:20") });
    const H = schema.haccpDaySettings;
    await db.update(H).set({ closures: [{ from: day, to: day, label: "Travaux" }] });
    await runHaccpLateAlerts(at("12:40"));
    expect(await unread()).toEqual([]);
    await db.update(H).set({ closures: [] });
  });

  it("restaurant supprimé ou accès retiré : l'alerte ne reste pas « non lue » (C16-121)", async () => {
    await db.delete(N);
    const M = schema.memberships,
      ME = schema.membershipEstablishments;
    await put("tresorerie_alerte", `/banque?e=${est}`, "ouvert");
    await put("tresorerie_alerte", `/banque?e=${est2}`, "retiré");
    await put("tresorerie_alerte", "/banque?e=11111111-1111-4111-8111-111111111111", "supprimé");
    await put("echeance_rh", "/rh?e=all", "tous");
    await put("feedback_reponse", "/idees", "sans restaurant");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["ouvert", "retiré", "sans restaurant", "tous"]);
    const [m] = await db.select().from(M).where(eq(M.userId, A.userId));
    await db.update(M).set({ allEstablishments: false }).where(eq(M.id, m!.id));
    await db.insert(ME).values({ membershipId: m!.id, establishmentId: est });
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["ouvert", "sans restaurant", "tous"]);
    expect(await db.$count(N)).toBe(5);
    await db.delete(ME).where(eq(ME.membershipId, m!.id));
    await db.update(M).set({ allEstablishments: true }).where(eq(M.id, m!.id));
  });

  it("fiche ou document du salarié supprimé : l'alerte du responsable ne reste pas « non lue » (C16-259)", async () => {
    const E = schema.employees,
      F = schema.employeeFiles;
    const [e] = await db
      .insert(E)
      .values({
        organizationId: org,
        establishmentId: est,
        firstName: "Ana",
        lastName: "Doublon",
        birthName: "Doublon",
        team: "Salle",
        registryNumber: 77,
      })
      .returning({ id: E.id });
    const [f] = await db
      .insert(F)
      .values({
        organizationId: org,
        employeeId: emp,
        category: "autre",
        title: "Diplôme",
        fileName: "d.pdf",
        mime: "application/pdf",
        size: 1,
        sha256: "0".repeat(64),
        data: Buffer.from("x"),
        uploadedBy: A.userId,
      })
      .returning({ id: F.id });
    await put("fiche_completee", `/equipe/${e!.id}`, "coordonnées");
    await put("fiche_correction", `/equipe/${e!.id}`, "correction");
    await put("fiche_correction", `/equipe/${emp}`, "autre salarié");
    await put("document_salarie", `/equipe/${emp}?onglet=documents`, "document");
    await settleSolvedAlerts();
    expect((await unread()).sort()).toEqual(["autre salarié", "coordonnées", "correction", "document"]);
    await db.delete(E).where(eq(E.id, e!.id));
    await db.delete(F).where(eq(F.id, f!.id));
    await settleSolvedAlerts();
    expect(await unread()).toEqual(["autre salarié"]);
  });
});
