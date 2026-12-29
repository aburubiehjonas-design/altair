import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { hashToken } from "@/lib/services/core/auth";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { deleteEstablishment } from "@/lib/services/account/establishment-deletion";
import { RESTAURANT_GONE } from "@/lib/services/account/establishment-deletion-suites";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { createCampaign, sendCampaign } from "@/lib/services/marketing/marketing";
import { deleteEquipment, saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { haccpHistory } from "@/lib/services/haccp/haccp-history";
import { todayParis } from "@/lib/web/scope";
import { serviceDay } from "@/lib/haccp/service-time";
import { makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

/** Élément supprimé dans les réglages : plus aucun envoi en son nom, et son historique reste lisible (tours 141 et 142). Données fictives. */
const O = schema.emailOutbox;
let A: Awaited<ReturnType<typeof makeTenant>>;
let co: string, sup: string;
beforeEach(markArchivesTaken);
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suppression");
  co = (await createCompany(A.ctx, { legalName: "Suppression SAS" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Essai", appUrl: "https://altair.example" },
  });
  for (const k of ["ana", "bob"]) {
    const c = await createCustomer(A.ctx, { lastName: `Test ${k}`, firstName: k, email: `${k}.test@example.com` });
    await setConsent(A.ctx, c.id, { email: true, sms: false, tracking: false, source: "ecrit" });
  }
});
afterAll(async () => {
  await pool.end();
});

const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co, name })).id;
const remove = (id: string, name: string) => deleteEstablishment(A.ctx, { establishmentId: id, confirmName: name });
const minutes = (n: number) => new Date(Date.now() + n * 60_000);
const mail = async (kind: string, toEmail: string, text: string, nextAttemptAt: Date | null = null, attempts = 0) =>
  (
    await db
      .insert(O)
      .values({ organizationId: A.org.id, kind, toEmail, subject: "Objet", text, nextAttemptAt, attempts })
      .returning({ id: O.id })
  )[0]!.id;
const status = async (id: string) => (await db.select().from(O).where(eq(O.id, id)))[0]!.status;

describe("restaurant supprimé : aucun envoi ne part plus en son nom", () => {
  it("newsletter en file : arrêtée pour lui, gardée pour l'autre restaurant", async () => {
    const gone = await place("Le Phare"),
      kept = await place("La Digue");
    for (const [establishmentId, subject] of [
      [gone, "Menu du Phare"],
      [kept, "Menu de la Digue"],
    ] as const) {
      const c = await createCampaign(A.ctx, {
        establishmentId,
        title: subject,
        segment: "accord",
        subject,
        body: "Bonjour {prénom}.",
      });
      await sendCampaign(A.ctx, c.id, todayParis());
    }
    const of = (subject: string) =>
      db
        .select({ status: O.status, why: O.lastError })
        .from(O)
        .where(and(eq(O.organizationId, A.org.id), eq(O.subject, subject)));
    expect(await of("Menu du Phare")).toHaveLength(2);
    await remove(gone, "Le Phare");
    expect(await of("Menu du Phare")).toEqual([
      { status: "echec", why: RESTAURANT_GONE },
      { status: "echec", why: RESTAURANT_GONE },
    ]);
    expect((await of("Menu de la Digue")).map((m) => m.status)).toEqual(["en_attente", "en_attente"]);
  });

  it("demande de prix et place libérée : arrêtées ; un client attendu aussi ailleurs garde son e-mail", async () => {
    const gone = await place("Le Môle"),
      kept = await place("Le Bassin");
    const ask = async (establishmentId: string, token: string) => {
      const [r] = await db
        .insert(schema.priceRequests)
        .values({
          organizationId: A.org.id,
          establishmentId,
          number: `DP-${token}`,
          title: "Légumes",
          replyBy: todayParis(),
          status: "envoyee",
          createdBy: A.userId,
        })
        .returning({ id: schema.priceRequests.id });
      await db
        .insert(schema.priceRequestSuppliers)
        .values({ organizationId: A.org.id, requestId: r!.id, supplierId: sup, tokenHash: hashToken(token) });
      return mail(
        "demande_prix",
        "grossiste@test.local",
        `https://altair.example/demande-de-prix#jeton=${token} merci`,
      );
    };
    const wait = (establishmentId: string, email: string) =>
      db.insert(schema.reservationWaitlist).values({
        organizationId: A.org.id,
        establishmentId,
        day: todayParis(),
        timeFrom: "19:00",
        timeTo: "21:00",
        covers: 2,
        name: "Client Exemple",
        email,
        createdBy: A.userId,
      });
    const askGone = await ask(gone, "jeton-mole"),
      askKept = await ask(kept, "jeton-bassin");
    await wait(gone, "seul@test.local");
    await wait(gone, "deux@test.local");
    await wait(kept, "deux@test.local");
    const one = await mail("reservation_liste_attente", "seul@test.local", "Une table s'est libérée."),
      both = await mail("reservation_liste_attente", "deux@test.local", "Une table s'est libérée.");
    await db.insert(schema.leads).values({
      organizationId: A.org.id,
      establishmentId: gone,
      title: "Repas d'équipe",
      contactName: "Contact Exemple",
      email: "groupe@test.local",
      createdBy: A.userId,
    });
    const group = await mail("groupe_demande", "groupe@test.local", "Votre demande est bien reçue.");
    await remove(gone, "Le Môle");
    expect([await status(askGone), await status(one), await status(group)]).toEqual(["echec", "echec", "echec"]);
    expect([await status(askKept), await status(both)]).toEqual(["en_attente", "en_attente"]);
  });

  it("bon de commande qui attend un nouvel essai : arrêté, même à une heure près (CA07-02)", async () => {
    const gone = await place("La Jetée");
    const ids = {
      now: await mail("commande_fournisseur", "g@test.local", "Bon"),
      retry: await mail("commande_fournisseur", "g@test.local", "Bon", minutes(15), 2),
      later: await mail("commande_fournisseur", "g@test.local", "Bon", minutes(240), 4),
      soon: await mail("commande_fournisseur", "g@test.local", "Bon", minutes(40), 3),
      sending: await mail("commande_fournisseur", "g@test.local", "Bon", minutes(58)),
    };
    await db.insert(schema.purchaseOrders).values({
      organizationId: A.org.id,
      establishmentId: gone,
      supplierId: sup,
      status: "sent",
      expectedDate: todayParis(),
      emailOutboxIds: Object.values(ids),
      createdBy: A.userId,
    });
    await remove(gone, "La Jetée");
    for (const [cas, id] of Object.entries(ids)) expect(await status(id), cas).toBe("echec");
  });

  it("restaurant supprimé pendant un envoi : les suivants ne partent plus, un refus ne remet rien en file (CA07-02)", async () => {
    const id = await mail("commande_fournisseur", "g@test.local", "Bon"),
      refuse = await mail("commande_fournisseur", "g@refus-temporaire.invalid", "Bon"),
      autre = await mail("commande_fournisseur", "autre@test.local", "Bon");
    const arreter = () =>
      db
        .update(O)
        .set({ status: "echec", nextAttemptAt: null, lastError: RESTAURANT_GONE })
        .where(inArray(O.id, [id, refuse]));
    // La suppression tombe juste après la réservation des e-mails par l'envoi.
    let reserves = false;
    const pendant = new Proxy(db, {
      get(cible, cle) {
        const v = Reflect.get(cible, cle) as unknown;
        if (cle !== "transaction") return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(cible) : v;
        return async (...a: Parameters<typeof db.transaction>) => {
          const r = (await cible.transaction(...a)) as unknown;
          const pris = Array.isArray(r) && r.some((m: { id?: string }) => m?.id === id);
          if (pris && !reserves) {
            reserves = true;
            await arreter();
          }
          return r;
        };
      },
    });
    await deliverOutbox(A.org.id, pendant);
    expect(reserves).toBe(true);
    expect([await status(id), await status(refuse), await status(autre)]).toEqual(["echec", "echec", "envoye"]);
  });
});

describe("frigo supprimé des réglages", () => {
  it("ses relevés restent dans l'historique HACCP, avec son nom", async () => {
    const est = await place("Le Port");
    const { id } = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo du passe",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
      readingsPerDay: 2,
    });
    await recordTemperatures(A.ctx, { establishmentId: est, entries: [{ equipmentId: id, temperature: "3" }] });
    expect(await deleteEquipment(A.ctx, id)).toBe("archived");
    // Journée HACCP : avant 4 h du matin, le relevé compte pour la veille.
    const day = serviceDay(new Date());
    const h = await haccpHistory(A.ctx, [est], "temperatures", { from: day, to: day });
    expect(JSON.stringify(h)).toContain("Frigo du passe");
  });
});
