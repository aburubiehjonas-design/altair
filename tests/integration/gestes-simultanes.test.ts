import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import type { Fetcher } from "@/lib/pennylane/client";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addQuote, decideQuote, releaseQuote } from "@/lib/services/compliance/maintenance-devis";
import { reportIssue } from "@/lib/services/compliance/maintenance";
import { disconnectCashpad, saveCashpadAccess, syncCashpad } from "@/lib/services/finance/cashpad";
import {
  disconnectPennylane,
  getPennylaneSettings,
  savePennylaneToken,
} from "@/lib/services/finance/pennylane-connexion";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import { regenerateSuggestion } from "@/lib/services/marketing/google-posts-brouillons";
import { setChosenKeyword } from "@/lib/services/marketing/keywords";
import { createCampaign, deleteCampaign } from "@/lib/services/marketing/marketing";
import { markWeeklyTask } from "@/lib/services/marketing/visibility";
import { applyPendingPriceLines } from "@/lib/services/purchasing/price-list-inbox";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createReservation, setReservationStatus, updateReservation } from "@/lib/services/reservations/reservations";
import { addToWaitlist, convertWaitlist, removeFromWaitlist } from "@/lib/services/reservations/waitlist";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° C12-017 et C12-018 : deux gestes différents au même moment (deux personnes, ou une lecture en cours) ne
// s'effacent pas l'un l'autre. Données fictives, aucun appel extérieur.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** `autre` change la ligne et la garde ; `geste` part pendant ce temps, puis la première écriture est validée. */
async function pendant(autre: (tx: Tx) => Promise<unknown>, geste: () => Promise<unknown>) {
  let suite: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx) => {
    await autre(tx);
    suite = Promise.allSettled([geste()]);
    await new Promise((r) => setTimeout(r, 300));
  });
  return (await suite!)[0]!;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Gestes simultanés");
  const co = await createCompany(A.ctx, { legalName: "Gestes simultanés SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("connexion coupée pendant une lecture", () => {
  const reponse = (body: unknown): Awaited<ReturnType<Fetcher>> => ({
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
  });

  it("Pennylane : rien n'est gardé, la connexion reste coupée", async () => {
    let couper = false;
    const faux: Fetcher = async (url) => {
      const path = new URL(url).pathname.replace(/^.*\/v2/, "");
      if (path === "/me") return reponse({ user: {}, company: { id: 1, name: "Fictive SAS" } });
      if (path === "/customer_invoices" && couper) {
        couper = false;
        await disconnectPennylane(A.ctx, est);
      }
      const items = /^\/(supplier|customer)_invoices$/.test(path)
        ? [{ id: 1, invoice_number: "F-1", date: "2026-12-01", amount: "10.00", payment_status: "to_be_paid" }]
        : [];
      return reponse({ has_more: false, next_cursor: null, items });
    };
    await savePennylaneToken(A.ctx, est, "pl_test_0123456789abcdefWXYZ", db, faux);
    const pieces = () =>
      db.$count(schema.pennylaneRecords, eq(schema.pennylaneRecords.organizationId, A.ctx.organizationId));
    expect(await pieces()).toBe(2);
    couper = true;
    await syncPennylane(A.ctx, est, db, faux);
    expect(await pieces()).toBe(0);
    expect(await getPennylaneSettings(A.ctx, est)).toMatchObject({
      status: "disabled",
      hasToken: false,
      lastSync: {},
      lastSyncAt: null,
    });
  });

  it("Cashpad : la connexion reste coupée, aucune vente ajoutée après", async () => {
    let couper = false;
    const faux = async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/archive_content") && couper) {
        couper = false;
        await disconnectCashpad(A.ctx, est);
      }
      const n = Number(u.searchParams.get("sequential_id") ?? 1);
      const taxe = [{ rate: 10000, amount: 1000, amount_without_taxes: 10000, amount_with_taxes: 11000 }];
      const data = u.pathname.endsWith("/archives")
        ? [{ sequential_id: 1, range_begin_date: "2026-12-17T10:00:00+01:00" }]
        : {
            sequential_id: n,
            range_begin_date: "2026-12-17T10:00:00+01:00",
            total: { total_with_taxes: 11000 },
            receipts: [],
            taxes: taxe,
          };
      return { status: 200, text: async () => JSON.stringify({ succeeded: true, version: "2.10", data }) };
    };
    const acces = { baseUrl: "", installationId: "INST42", email: "api@resto.example", token: "cle-api-cashpad-1234" };
    expect((await saveCashpadAccess(A.ctx, est, acces, db, faux)).ok).toBe(true);
    couper = true;
    await syncCashpad(A.ctx, est, db, faux);
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, A.ctx.organizationId),
          eq(schema.integrationConnections.provider, "cashpad"),
        ),
      );
    expect(c).toMatchObject({ status: "disabled", secretEnc: null, lastSyncAt: null, publicConfig: {} });
  });
});

describe("deux personnes au même moment", () => {
  it("mots-clés et tâches de la semaine : aucun choix perdu", async () => {
    const mots = ["brunch paris", "terrasse chauffée", "menu du midi", "cave à vin"];
    await Promise.all(mots.map((keyword) => setChosenKeyword(A.ctx, { establishmentId: est, keyword, on: true })));
    const taches = ["photos", "avis", "horaires"];
    await Promise.all(
      taches.map((code) => markWeeklyTask(A.ctx, { establishmentId: est, code, done: true }, "2026-12-24")),
    );
    const [p] = await db.select().from(schema.seoProfiles).where(eq(schema.seoProfiles.establishmentId, est));
    expect([...p!.keywords].sort()).toEqual([...mots].sort());
    expect([...p!.weeklyDone.done!].sort()).toEqual([...taches].sort());
  });

  it("deux devis de la même panne : un seul validé", async () => {
    const [eq1] = await db
      .insert(schema.equipment)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        name: "Four fictif",
        kind: "autre",
        createdBy: A.userId,
      })
      .returning({ id: schema.equipment.id });
    const panne = await reportIssue(
      A.ctx,
      { equipmentId: eq1!.id, title: "Ne chauffe plus", severity: "genant" },
      null,
    );
    const devis = await Promise.all(
      ["Réparateur A", "Réparateur B"].map((repairer) =>
        addQuote(A.ctx, { issueId: panne.id, repairer, amountHt: "100" }, null),
      ),
    );
    const r = await Promise.allSettled(devis.map((d) => decideQuote(A.ctx, { id: d.id, decision: "valide" })));
    const refus = r.filter((x) => x.status === "rejected");
    expect(refus).toHaveLength(1);
    expect(String(refus[0]!.reason)).toMatch(/déjà/);
    const Q = schema.maintenanceQuotes;
    expect(await db.$count(Q, and(eq(Q.issueId, panne.id), eq(Q.status, "valide")))).toBe(1);
    // Devis abandonné au moment où la panne est réparée : l'autre devis ne redevient pas à valider (C12-044).
    const retenu = devis[r.findIndex((x) => x.status === "fulfilled")]!;
    const P = schema.maintenanceIssues;
    const abandon = await pendant(
      (tx) => tx.update(P).set({ status: "resolu", resolvedAt: new Date() }).where(eq(P.id, panne.id)),
      () => releaseQuote(A.ctx, { id: retenu.id, reason: "Le réparateur ne vient plus" }),
    );
    expect(abandon).toMatchObject({ status: "fulfilled", value: { reopened: 0 } });
    expect(await db.$count(Q, and(eq(Q.issueId, panne.id), eq(Q.status, "a_valider")))).toBe(0);
  });

  it("panne réparée au même moment : son devis n'est plus validé, aucun autre n'est ajouté (C12-044)", async () => {
    const [e] = await db.select({ id: schema.equipment.id }).from(schema.equipment).limit(1);
    const panne = await reportIssue(A.ctx, { equipmentId: e!.id, title: "Fuite", severity: "genant" }, null);
    const d = await addQuote(A.ctx, { issueId: panne.id, repairer: "Réparateur C", amountHt: "80" }, null);
    const P = schema.maintenanceIssues;
    const reparer = (status: string) => (tx: Tx) =>
      tx
        .update(P)
        .set({ status, resolvedAt: status === "resolu" ? new Date() : null })
        .where(eq(P.id, panne.id));
    const refus = {
      status: "rejected",
      reason: expect.objectContaining({ message: expect.stringMatching(/déjà réparée/) }),
    };
    expect(await pendant(reparer("resolu"), () => decideQuote(A.ctx, { id: d.id, decision: "valide" }))).toMatchObject(
      refus,
    );
    await db.transaction((tx) => reparer("en_cours")(tx));
    expect(
      await pendant(reparer("resolu"), () =>
        addQuote(A.ctx, { issueId: panne.id, repairer: "Réparateur D", amountHt: "90" }, null),
      ),
    ).toMatchObject(refus);
    const Q = schema.maintenanceQuotes;
    expect(await db.select({ s: Q.status }).from(Q).where(eq(Q.issueId, panne.id))).toEqual([{ s: "a_valider" }]);
  });

  it("mercuriale vérifiée à deux : chaque ligne quitte la liste, le compte est juste", async () => {
    const fournisseur = await createSupplier(A.ctx, { name: "Marée fictive" } as never);
    const produits = await Promise.all(
      ["Bar", "Sole"].map((name) => createProduct(A.ctx, { name, category: "food", unit: "kg" } as never)),
    );
    const [boite] = await db
      .insert(schema.priceListInboxes)
      .values({ establishmentId: est, token: "fictive1" })
      .returning({ id: schema.priceListInboxes.id });
    const [mail] = await db
      .insert(schema.priceListMails)
      .values({ inboxId: boite!.id, messageId: "m1", receivedAt: new Date(), status: "traite" })
      .returning({ id: schema.priceListMails.id });
    const [r] = await db
      .insert(schema.priceListMailResults)
      .values({
        organizationId: A.org.id,
        mailId: mail!.id,
        supplierId: fournisseur.id,
        status: "a_verifier",
        pending: produits.map((p, i) => ({
          line: i + 1,
          ref: null,
          name: `Ligne ${i + 1}`,
          rawPrice: "10",
          itemId: p.id,
          itemName: null,
          newPrice: "10",
          oldPrice: null,
          variation: null,
          reason: "nouveau" as const,
        })),
      })
      .returning({ id: schema.priceListMailResults.id });
    await Promise.all([1, 2].map((l) => applyPendingPriceLines(A.ctx, r!.id, [l])));
    const [fin] = await db.select().from(schema.priceListMailResults).where(eq(schema.priceListMailResults.id, r!.id));
    expect(fin).toMatchObject({ pending: [], applied: 2, status: "appliquee" });
  });

  it("actualité Google validée pendant qu'un autre texte se prépare : le texte validé reste", async () => {
    const G = schema.googlePosts;
    const [p] = await db
      .insert(G)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "meilleures_ventes",
        generator: "modele",
        facts: { source: "meilleures_ventes", key: "fictif", items: ["Blanquette", "Tarte"] },
        summary: "Texte relu par la direction.",
        publicToken: "jeton-fictif",
        scheduledFor: new Date(Date.now() + 86_400_000),
        status: "brouillon",
      })
      .returning({ id: G.id });
    const r = await pendant(
      (tx) => tx.update(G).set({ status: "planifie", approvedBy: A.userId }).where(eq(G.id, p!.id)),
      () => regenerateSuggestion(A.ctx, p!.id),
    );
    const [apres] = await db.select().from(G).where(eq(G.id, p!.id));
    expect(apres).toMatchObject({ status: "planifie", summary: "Texte relu par la direction." });
    expect(String((r as PromiseRejectedResult).reason)).toMatch(/changé entre-temps/);
  });

  it("campagne envoyée pendant sa suppression : elle reste dans l'historique", async () => {
    const C = schema.marketingCampaigns;
    const c = await createCampaign(A.ctx, {
      establishmentId: est,
      title: "Hiver",
      segment: "accord",
      subject: "Notre carte d'hiver",
      body: "Bonjour {prénom},\n\nNouvelle carte vendredi.",
    } as never);
    const r = await pendant(
      (tx) => tx.update(C).set({ status: "envoyee", sentAt: new Date() }).where(eq(C.id, c.id)),
      () => deleteCampaign(A.ctx, c.id),
    );
    expect(await db.$count(C, eq(C.id, c.id))).toBe(1);
    expect(r.status).toBe("rejected");
  });
});

describe("réservations", () => {
  const jour = "2027-03-12";
  const saisie = (name: string) => ({
    establishmentId: est,
    day: jour,
    time: "20:00",
    covers: 2,
    name,
    phone: "0600000001",
    source: "telephone" as const,
    status: "confirmee" as const,
    force: true,
  });
  const inscrire = (name: string) =>
    addToWaitlist(
      A.ctx,
      { establishmentId: est, day: jour, timeFrom: "19:00", timeTo: "21:00", covers: 2, name, phone: "0600000002" },
      "2026-12-24",
    );

  it("liste d'attente : une inscription ne donne qu'une réservation", async () => {
    const w = await inscrire("Alice Exemple");
    const placer = () => convertWaitlist(A.ctx, w.id, { time: "20:00", force: true });
    const r = await Promise.allSettled([placer(), placer()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.$count(schema.reservations, eq(schema.reservations.name, "Alice Exemple"))).toBe(1);
  });

  it("liste d'attente : placée pendant qu'on la retire, elle reste placée", async () => {
    const W = schema.reservationWaitlist;
    const w = await inscrire("Bruno Exemple");
    const r = await pendant(
      (tx) => tx.update(W).set({ status: "convertie", closedAt: new Date() }).where(eq(W.id, w.id)),
      () => removeFromWaitlist(A.ctx, w.id, "A trouvé ailleurs"),
    );
    expect((await db.select().from(W).where(eq(W.id, w.id)))[0]!.status).toBe("convertie");
    expect(r.status).toBe("rejected");
  });

  it("annulée pendant une modification : elle reste annulée ; un double appui ne prévient qu'une fois", async () => {
    const R = schema.reservations;
    const { reservation } = await createReservation(A.ctx, saisie("Chloé Exemple") as never);
    const r = await pendant(
      (tx) =>
        tx
          .update(R)
          .set({ status: "annulee", cancelledAt: new Date(), cancelReason: "Client malade" })
          .where(eq(R.id, reservation.id)),
      () => updateReservation(A.ctx, reservation.id, { ...saisie("Chloé Exemple"), covers: 4 } as never),
    );
    expect((await db.select().from(R).where(eq(R.id, reservation.id)))[0]).toMatchObject({
      status: "annulee",
      covers: 2,
    });
    expect(r.status).toBe("rejected");

    const deux = await createReservation(A.ctx, saisie("Denis Exemple") as never);
    const annuler = () => setReservationStatus(A.ctx, deux.reservation.id, "annulee", { reason: "Client malade" });
    await Promise.allSettled([annuler(), annuler()]);
    const L = schema.auditLog;
    expect(await db.$count(L, and(eq(L.entityId, deux.reservation.id), eq(L.action, "reservation.status")))).toBe(1);
  });
});
