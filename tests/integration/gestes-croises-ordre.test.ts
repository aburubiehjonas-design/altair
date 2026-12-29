import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { ensembleAuRalenti } from "../aides/ralentir";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelIntervention, recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import {
  cancelRegisterEntry,
  correctRegisterEntry,
  restoreRegisterEntry,
} from "@/lib/services/compliance/registers-corrections";
import { cancelTrace } from "@/lib/services/haccp/haccp-trace";
import { cancelKitchenLabel, printKitchenLabel } from "@/lib/services/haccp/kitchen-labels";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { applyPriceList } from "@/lib/services/purchasing/price-import";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import { createReservation, setReservationStatus, updateReservation } from "@/lib/services/reservations/reservations";
import { assignTables } from "@/lib/services/reservations/reservations-salle";
import { moveCleaning, saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { createCardForCustomer, stampCard } from "@/lib/services/marketing/loyalty-cards";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { createProduct } from "@/lib/services/purchasing/products";
import { createPriceRequest, sendPriceRequest } from "@/lib/services/purchasing/price-requests";
import { recordPriceAnswer } from "@/lib/services/purchasing/price-requests-reponses";
import { awardPriceRequest } from "@/lib/services/purchasing/price-requests-suivi";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createCustomer } from "@/lib/services/reservations/customers";
import { mergeCustomers } from "@/lib/services/reservations/customers-doublons";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { decideAbsenceRequest } from "@/lib/services/team/employee-demandes";
import { rectifyContract } from "@/lib/services/team/employee-file";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { createEmployee } from "@/lib/services/team/team";
import { correctContract, deleteContract, endContract } from "@/lib/services/team/team-contrats";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° C12-365 : deux gestes de deux personnes, au même instant, sur les mêmes fiches. Chacun réserve les fiches dans le
// même ordre que l'autre : aucun n'est arrêté par PostgreSQL. Données fictives, aucun envoi.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const contrat = {
  kind: "cdi",
  startDate: "2026-01-05",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "13",
};
let n = 0;
async function salarie() {
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: `Fictif${++n}`,
    birthName: "Exemple",
    contract: contrat,
  } as never);
  const [c] = await db
    .select({ id: schema.employeeContracts.id })
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, e.id));
  return { id: e.id, contrat: c!.id };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Gestes croisés");
  const co = await createCompany(A.ctx, { legalName: "Gestes croisés SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("congé accepté par l'un, posé au planning par l'autre", async () => {
  const e = await salarie();
  const jour = addDays(todayParis(), 20);
  const [d] = await db
    .insert(schema.absenceRequests)
    .values({
      organizationId: A.ctx.organizationId,
      employeeId: e.id,
      kind: "conge_paye",
      startDate: jour,
      endDate: jour,
      createdBy: A.ctx.userId,
    } as never)
    .returning();
  expect(
    await ensembleAuRalenti([
      () => decideAbsenceRequest(A.ctx, d!.id, true),
      () => setAbsence(A.ctx, { employeeId: e.id, date: jour, kind: "conge_paye" }),
    ]),
  ).toEqual([]);
  const [r] = await db.select().from(schema.absenceRequests).where(eq(schema.absenceRequests.id, d!.id));
  expect(r!.status).toBe("acceptee");
});

it("contrat corrigé par l'un, rectifié ou terminé par l'autre", async () => {
  const demande = async (contractId: string, employeeId: string) =>
    db.insert(schema.signatureRequests).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId,
      contractId,
      kind: "contrat",
      title: "Contrat fictif",
      fileName: "contrat.pdf",
      employerName: "Gestes croisés SAS",
      tokenHash: contractId.replaceAll("-", "").padEnd(64, "0"),
      documentPdf: Buffer.from("%PDF-1.4"),
      documentSha256: "b".repeat(64),
      signerEmail: "fictif@exemple.test",
      expiresAt: new Date(Date.now() + 5 * 86_400_000),
      createdBy: A.ctx.userId,
    } as never);
  const rectifie = {
    position: "Chef de rang",
    category: "employe",
    timeMeasure: "heures",
    reason: "Erreur de poste",
  } as never;
  const corriger = (id: string) => () =>
    correctContract(A.ctx, id, { ...contrat, weeklyHours: "39", reason: "Erreur de saisie" } as never);
  const a = await salarie();
  await demande(a.contrat, a.id);
  expect(await ensembleAuRalenti([corriger(a.contrat), () => rectifyContract(A.ctx, a.contrat, rectifie)])).toEqual([]);
  // Même contrat supprimé par un troisième.
  const c = await salarie();
  await demande(c.contrat, c.id);
  expect(
    await ensembleAuRalenti([
      () => deleteContract(A.ctx, c.contrat, "Saisi en double"),
      () => rectifyContract(A.ctx, c.contrat, rectifie),
    ]),
  ).toEqual([]);
  // Salarié sorti par erreur : la correction le fait revenir pendant qu'un collègue enregistre une autre date de fin.
  const b = await salarie();
  await endContract(A.ctx, b.contrat, { endDate: addDays(todayParis(), -3), endReason: "demission" });
  expect(
    await ensembleAuRalenti(
      [
        corriger(b.contrat),
        () => endContract(A.ctx, b.contrat, { endDate: addDays(todayParis(), -2), endReason: "demission" }),
      ],
      100,
    ),
  ).toEqual([]);
});

it("commande reçue pendant que son produit passe en litres", async () => {
  const jour = todayParis();
  const sup = (await createSupplier(A.ctx, { name: "Brasseur fictif", email: "commandes@brasseur.example" })).id;
  const id = (await createProduct(A.ctx, { name: "Fût fictif 30 L", unit: "fût", category: "beverage" })).id;
  await db.update(schema.purchaseItems).set({ netQuantity: "30", netUnit: "L" }).where(eq(schema.purchaseItems.id, id));
  const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: jour })).id;
  await saveOrderDraft(A.ctx, o, { expectedDate: jour, lines: [{ itemId: id, amount: "3", unitPriceHt: "40" }] });
  await sendOrder(A.ctx, o);
  const { line } = (await getOrder(A.ctx, o))!.lines[0]!;
  const messages = await ensembleAuRalenti([
    () =>
      receiveOrder(A.ctx, o, {
        receivedDate: jour,
        lines: [
          {
            lineId: line.id,
            receivedQuantity: "3",
            receivedUnitPriceHt: "40",
            orderedQuantity: line.quantity,
            expiresOn: addDays(jour, 60),
            expiryKind: "dlc",
          },
        ],
      } as never),
    () => convertItemToContentUnit(A.ctx, id),
  ]);
  // Selon qui arrive le premier, la réception passe ou demande de revérifier les quantités, avec une phrase claire.
  expect(messages.filter((m) => !/a changé d'unité pendant votre saisie/.test(m))).toEqual([]);
});

it("deux postes de nettoyage déplacés à deux : aucun blocage, places toutes différentes", async () => {
  const zone = await saveZone(A.ctx, null, { establishmentId: est, name: "Cuisine" });
  const postes: string[] = [];
  for (const name of ["Plan", "Four", "Sol", "Hotte"])
    postes.push((await saveCleaningTask(A.ctx, null, { zoneId: zone.id, name, frequency: "jour" })).id);
  expect(
    await ensembleAuRalenti([
      () => moveCleaning(A.ctx, "task", postes[1]!, "up"),
      () => moveCleaning(A.ctx, "task", postes[2]!, "up"),
    ]),
  ).toEqual([]);
  const places = await db
    .select({ p: schema.cleaningTasks.position })
    .from(schema.cleaningTasks)
    .where(eq(schema.cleaningTasks.zoneId, zone.id));
  expect(new Set(places.map((x) => x.p)).size).toBe(4);
});

it("carte tamponnée en caisse pendant la fusion de deux fiches du même client", async () => {
  await saveProgram(A.ctx, {
    establishmentId: est,
    active: true,
    visitsPerReward: 10,
    rewardLabel: "Café offert",
    startsOn: "2026-12-01",
  });
  const fiche = async (lastName: string) => (await createCustomer(A.ctx, { firstName: "Nina", lastName })).id;
  const [garde, retire] = [await fiche("Fictive"), await fiche("Fictive bis")];
  const carte = await createCardForCustomer(A.ctx, { customerId: retire, establishmentId: est });
  expect(
    await ensembleAuRalenti([() => stampCard(A.ctx, carte, todayParis()), () => mergeCustomers(A.ctx, garde, retire)]),
  ).toEqual([]);
  const [c] = await db
    .select()
    .from(schema.loyaltyCards)
    .where(and(eq(schema.loyaltyCards.organizationId, A.ctx.organizationId), eq(schema.loyaltyCards.code, carte)));
  expect(c!.customerId).toBe(garde);
});

it("prix corrigé à la main pendant l'import de la mercuriale du même fournisseur", async () => {
  const sup = (await createSupplier(A.ctx, { name: "Maraîcher fictif" })).id;
  const item = (await createProduct(A.ctx, { name: "Tomate fictive", unit: "kg", category: "food" })).id;
  await db.update(schema.purchaseItems).set({ defaultSupplierId: sup }).where(eq(schema.purchaseItems.id, item));
  const offre = {
    itemId: item,
    supplierId: sup,
    priceHt: "2",
    contentQuantity: "1",
    contentUnit: "kg" as const,
    priceDate: addDays(todayParis(), -5),
  };
  const { id } = await saveOffer(A.ctx, offre);
  const messages = await ensembleAuRalenti([
    () => saveOffer(A.ctx, { ...offre, id, priceHt: "2.5", priceDate: todayParis() }),
    () =>
      applyPriceList(A.ctx, sup, {
        fileName: "m.csv",
        effectiveDate: todayParis(),
        lines: [{ itemId: item, priceHt: "3" }],
      }),
  ]);
  expect(messages).toEqual([]);
});

it("table changée par l'un, client noté parti par l'autre : la table est libre à la fin", async () => {
  const room = await createRoom(A.ctx, { establishmentId: est, name: "Salle" });
  const table = (label: string, x: number) =>
    ({ kind: "table", shape: "square", label, seats: 4, x, y: 200, w: 80, h: 80, rotation: 0 }) as const;
  await saveLayout(A.ctx, room.id, {
    version: room.version,
    name: "Salle",
    widthCm: 1200,
    heightCm: 800,
    items: [table("1", 100), table("2", 300)],
  });
  const [t1, t2] = await db
    .select()
    .from(schema.floorItems)
    .where(eq(schema.floorItems.establishmentId, est))
    .orderBy(schema.floorItems.label);
  const { reservation } = await createReservation(A.ctx, {
    establishmentId: est,
    day: todayParis(),
    time: "20:00",
    covers: 2,
    name: "Client fictif",
    status: "confirmee",
    tableIds: [t1!.id],
    force: true,
  } as never);
  const messages = await ensembleAuRalenti([
    () => assignTables(A.ctx, reservation.id, [t2!.id]),
    () => setReservationStatus(A.ctx, reservation.id, "annulee", { reason: "Client malade" }),
  ]);
  // Selon qui arrive le premier, le changement de table est fait ou refusé avec une phrase claire.
  expect(messages.filter((m) => !/a changé entre-temps/.test(m))).toEqual([]);
  const prises = await db
    .select()
    .from(schema.reservationTables)
    .where(eq(schema.reservationTables.reservationId, reservation.id));
  expect(prises.filter((x) => !x.releasedAt)).toEqual([]);
});

it("étiquette de cuisine annulée depuis la cuisine et depuis la traçabilité", async () => {
  const k = await printKitchenLabel(A.ctx, {
    establishmentId: est,
    kind: "production",
    productLabel: "Sauce fictive",
    days: "3",
    noAllergen: true,
  } as never);
  const [row] = await db.select().from(schema.kitchenLabels).where(eq(schema.kitchenLabels.id, k.id));
  expect(row!.traceLabelId).toBeTruthy();
  const messages = await ensembleAuRalenti([
    () => cancelKitchenLabel(A.ctx, k.id, "Mauvais bac"),
    () => cancelTrace(A.ctx, row!.traceLabelId!, "Mauvais bac"),
  ]);
  expect(messages.filter((m) => !/déjà annulé/.test(m))).toEqual([]);
});

it("intervention annulée pendant qu'une autre visite répare la même panne", async () => {
  const today = todayParis();
  const hotte = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Hotte",
      kind: "autre",
      location: "",
      tempTracked: false,
    })
  ).id;
  const issueId = (await reportIssue(A.ctx, { equipmentId: hotte, title: "Moteur bruyant", severity: "genant" }, null))
    .id;
  const visite = (description: string, o = {}) =>
    recordIntervention(A.ctx, { equipmentId: hotte, performedOn: today, kind: "curative", description, issueId, ...o });
  const v = await visite("Premier passage");
  expect(
    await ensembleAuRalenti([
      () => cancelIntervention(A.ctx, v.id, "Saisie en double"),
      () => visite("Second passage", { registerTopic: "hotte", resolveIssue: true }),
    ]),
  ).toEqual([]);
});

it("ligne du registre corrigée et remise par deux personnes", async () => {
  const today = todayParis();
  const ligne = {
    topic: "alarme",
    organism: "Contrôle fictif",
    performedOn: addDays(today, -2),
    result: "conforme" as const,
  };
  const { id } = await addRegisterEntry(A.ctx, { establishmentId: est, kind: "controle", ...ligne }, today);
  const messages = await ensembleAuRalenti(
    [
      () => correctRegisterEntry(A.ctx, id, { ...ligne, organism: "Autre contrôle fictif" }, today),
      () => restoreRegisterEntry(A.ctx, id),
    ],
    600,
  );
  expect(messages.filter((m) => !/pas annulée|existe déjà/.test(m))).toEqual([]);
  // Une seule ligne valable à la fin : jamais l'ancienne et la nouvelle ensemble.
  const E = schema.registerEntries;
  const lignes = await db
    .select()
    .from(E)
    .where(and(eq(E.establishmentId, est), eq(E.topic, "alarme")));
  expect(lignes.filter((x) => !x.cancelledAt)).toHaveLength(1);
  await expect(cancelRegisterEntry(A.ctx, id, "Essai")).rejects.toThrow(/déjà annulée/);
});

it("fiche client effacée à sa demande pendant une fusion", async () => {
  const fiche = async (lastName: string) => (await createCustomer(A.ctx, { firstName: "Ugo", lastName })).id;
  const [garde, retire] = [await fiche("Fictif"), await fiche("Fictif bis")];
  const { reservation } = await createReservation(A.ctx, {
    establishmentId: est,
    day: addDays(todayParis(), 1),
    time: "20:00",
    covers: 2,
    name: "Ugo Fictif",
    status: "confirmee",
    force: true,
  } as never);
  await db.update(schema.reservations).set({ customerId: retire }).where(eq(schema.reservations.id, reservation.id));
  const messages = await ensembleAuRalenti([
    () => anonymizeCustomer(A.ctx, retire),
    () => mergeCustomers(A.ctx, garde, retire),
  ]);
  // Effacée d'abord : la fusion est refusée. Fusionnée d'abord : la personne l'apprend, jamais « effacé » pour rien.
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatch(/anonymisée ne peut pas être fusionnée|vient d'être fusionnée/);
});

it("demande de prix attribuée pendant que son produit passe en litres : jamais « 2 fûts » commandés comme 2 L", async () => {
  const jour = todayParis();
  const sup = (await createSupplier(A.ctx, { name: "Caviste fictif", email: "caviste@exemple.test" })).id;
  const item = (await createProduct(A.ctx, { name: "Cidre fictif", unit: "fût", category: "beverage" })).id;
  await db
    .update(schema.purchaseItems)
    .set({ netQuantity: "30", netUnit: "L" })
    .where(eq(schema.purchaseItems.id, item));
  const dp = await createPriceRequest(
    A.ctx,
    {
      establishmentId: est,
      replyBy: addDays(jour, 2),
      neededBy: addDays(jour, 4),
      lines: [{ itemId: item, amount: "2" }],
      supplierIds: [sup],
    },
    jour,
  );
  await sendPriceRequest(A.ctx, dp, "https://altair.test", { email: false });
  const [ligne] = await db.select().from(schema.priceRequestLines).where(eq(schema.priceRequestLines.requestId, dp));
  await recordPriceAnswer(A.ctx, dp, sup, { [ligne!.id]: "51" });
  const messages = await ensembleAuRalenti([
    () => convertItemToContentUnit(A.ctx, item),
    () => awardPriceRequest(A.ctx, dp, { plan: "par_ligne", expectedDate: addDays(jour, 4) }, jour),
  ]);
  expect(messages.filter((m) => !/vient de changer/.test(m))).toEqual([]);
  const commandees = await db
    .select({ q: schema.purchaseOrderLines.quantity })
    .from(schema.purchaseOrderLines)
    .where(eq(schema.purchaseOrderLines.itemId, item));
  expect(commandees.filter((x) => x.q !== "60.0000")).toEqual([]);
});

it("réservation prise ou modifiée pendant la fusion de deux fiches du même client (C12-368)", async () => {
  const jour = addDays(todayParis(), 2);
  const deux = async (tel: string, nom: string) => {
    const retire = (await createCustomer(A.ctx, { firstName: "Mia", lastName: nom, phone: tel })).id;
    const garde = (await createCustomer(A.ctx, { firstName: "Mia", lastName: `${nom} bis` })).id;
    return { garde, retire };
  };
  const demande = (tel: string, time: string) =>
    ({
      establishmentId: est,
      day: jour,
      time,
      covers: 2,
      name: "Mia Fictive",
      phone: tel,
      status: "confirmee",
      force: true,
    }) as never;
  const lire = async (id: string) =>
    (await db.select().from(schema.reservations).where(eq(schema.reservations.id, id)))[0]!;

  // Nouvelle réservation : elle va à la fiche gardée.
  const a = await deux("0612345601", "Fictive un");
  let prise = "";
  expect(
    await ensembleAuRalenti(
      [
        () => mergeCustomers(A.ctx, a.garde, a.retire),
        async () => (prise = (await createReservation(A.ctx, demande("0612345601", "19:00"))).reservation.id),
      ],
      100,
    ),
  ).toEqual([]);
  expect((await lire(prise)).customerId).toBe(a.garde);

  // Heure changée : la réservation suit la fiche gardée.
  const b = await deux("0612345602", "Fictive deux");
  const { reservation: r } = await createReservation(A.ctx, demande("0612345602", "19:30"));
  expect(r.customerId).toBe(b.retire);
  expect(
    await ensembleAuRalenti(
      [
        () => mergeCustomers(A.ctx, b.garde, b.retire),
        () => updateReservation(A.ctx, r.id, demande("0612345602", "20:30")),
      ],
      100,
    ),
  ).toEqual([]);
  expect(await lire(r.id)).toMatchObject({ customerId: b.garde, time: "20:30" });

  // Fiche effacée au même instant : le téléphone ne revient pas dessus.
  const c = await deux("0612345603", "Fictive trois");
  await db.update(schema.customers).set({ email: null }).where(eq(schema.customers.id, c.retire));
  expect(
    await ensembleAuRalenti(
      [
        () => anonymizeCustomer(A.ctx, c.retire),
        async () =>
          (prise = (
            await createReservation(A.ctx, {
              ...(demande("0612345603", "21:00") as object),
              email: "mia@exemple.test",
            } as never)
          ).reservation.id),
      ],
      100,
    ),
  ).toEqual([]);
  const [effacee] = await db.select().from(schema.customers).where(eq(schema.customers.id, c.retire));
  expect(effacee).toMatchObject({ phone: null, email: null });
  expect((await lire(prise)).customerId).not.toBe(c.retire);
});
