/**
 * Deux personnes agissent au même instant sur la même fiche : la seconde vérifiait l'état avant d'attendre, puis écrivait quand même
 * (tours 194 à 196, C12-380 à C12-392). Données fictives, aucun envoi réel.
 */
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { open, seal } from "@/lib/auth/secret-box";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { attachPostImage } from "@/lib/services/marketing/social-images";
import { cancelOrder, createOrder, rescheduleOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { emailOrderToSupplier } from "@/lib/services/purchasing/orders-envoi";
import { setAutoSync } from "@/lib/services/account/connect";
import { disconnectCashpad, saveCashpadAccess } from "@/lib/services/finance/cashpad";
import { acceptDpaeMandate, deleteDpaeLogin, revokeDpaeMandate, saveDpaeLogin } from "@/lib/services/team/dpae-login";
import { setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { createSensor } from "@/lib/services/haccp/haccp-sensors";
import { addExpiryLot } from "@/lib/services/haccp/stock-expiry";
import { readTrapPlan, saveContract, setTrapPlan } from "@/lib/services/haccp/pest-control";
import {
  addPriceRequestSupplier,
  createPriceRequest,
  sendPriceRequest,
} from "@/lib/services/purchasing/price-requests";
import { answerPriceRequest, recordPriceAnswer } from "@/lib/services/purchasing/price-requests-reponses";
import { awardPriceRequest, cancelPriceRequest, getPriceRequest } from "@/lib/services/purchasing/price-requests-suivi";
import { createProduct, setProductArchived } from "@/lib/services/purchasing/products";
import { createSupplier, setSupplierArchived } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { deleteSuppliers } from "@/lib/services/purchasing/supplier-deletion";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, fournisseur: string, produit: string;
const jour = todayParis();
const previousKey = process.env.SECRETS_ENCRYPTION_KEY;

async function pendant(premier: (tx: DB) => Promise<unknown>, second: () => Promise<unknown>) {
  let suite: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx) => {
    await premier(tx as unknown as DB);
    suite = Promise.allSettled([second()]);
    // Le bon en PDF prend un instant : le second doit être arrivé à l'écriture.
    await new Promise((r) => setTimeout(r, 1500));
  });
  const r = (await suite!)[0]!;
  return r.status === "rejected" ? String(r.reason?.message) : "accepté";
}
async function commande() {
  const o = (
    await createOrder(A.ctx, { establishmentId: est, supplierId: fournisseur, expectedDate: addDays(jour, 9) })
  ).id;
  await saveOrderDraft(A.ctx, o, {
    expectedDate: addDays(jour, 9),
    lines: [{ itemId: produit, amount: "3", unitPriceHt: "2" }],
  });
  await sendOrder(A.ctx, o);
  return o;
}
async function demande() {
  const id = await createPriceRequest(
    A.ctx,
    {
      establishmentId: est,
      replyBy: addDays(jour, 2),
      neededBy: addDays(jour, 5),
      lines: [{ itemId: produit, amount: "10" }],
      supplierIds: [fournisseur],
    } as never,
    jour,
  );
  const [lien] = await sendPriceRequest(A.ctx, id, "https://altair.test", { email: false });
  const ligne = (await getPriceRequest(A.ctx, id)).lines[0]!.id;
  return { id, ligne, jeton: decodeURIComponent(lien!.link.split("#jeton=")[1]!) };
}
const messages = () => db.$count(schema.emailOutbox, eq(schema.emailOutbox.kind, "commande_fournisseur"));

beforeAll(async () => {
  process.env.SECRETS_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  await resetTestDatabase();
  A = await makeTenant("Deux", "owner", ["haccp", "rh", "achats", "marketing"]);
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "cuisine@bistrot.example", senderName: "Bistrot", appUrl: "https://altair.example" },
  });
  const co = await createCompany(A.ctx, { legalName: "Deux SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  fournisseur = (
    await createSupplier(A.ctx, {
      name: "Primeur fictif",
      email: "commandes@primeur.example",
      deliveryDays: [1, 2, 3, 4, 5, 6, 7],
    })
  ).id;
  produit = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food" } as never)).id;
  await saveOffer(A.ctx, {
    itemId: produit,
    supplierId: fournisseur,
    priceHt: "2",
    contentQuantity: "1",
    contentUnit: "kg",
  } as never);
});
afterAll(async () => {
  if (previousKey === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
  else process.env.SECRETS_ENCRYPTION_KEY = previousKey;
  await pool.end();
});

it("commande annulée pendant la préparation de son e-mail : rien ne part chez le fournisseur", async () => {
  const [o, avant] = [await commande(), await messages()];
  const r = await pendant(
    (tx) => cancelOrder(A.ctx, o, "Erreur de saisie", tx),
    () => emailOrderToSupplier(A.ctx, o, "Deux"),
  );
  expect(r).toMatch(/vient d'être modifiée/);
  expect(await messages()).toBe(avant);
});
it("livraison repoussée pendant la préparation de l'e-mail : l'ancienne date ne part pas", async () => {
  const [o, avant] = [await commande(), await messages()];
  const r = await pendant(
    (tx) => rescheduleOrder(A.ctx, o, addDays(jour, 12), tx),
    () => emailOrderToSupplier(A.ctx, o, "Deux"),
  );
  expect(r).toMatch(/date de livraison vient d'être modifiée/);
  expect(await messages()).toBe(avant);
});
it("réponse saisie pendant l'annulation de la demande de prix : refusée", async () => {
  const d = await demande();
  const r = await pendant(
    (tx) => cancelPriceRequest(A.ctx, d.id, tx),
    () => recordPriceAnswer(A.ctx, d.id, fournisseur, { [d.ligne]: "3" }),
  );
  expect(r).toMatch(/close/);
  expect((await getPriceRequest(A.ctx, d.id)).prices.size).toBe(0);
});
it("prix changé par le fournisseur pendant l'attribution : pas de bon à l'ancien prix", async () => {
  const d = await demande();
  await recordPriceAnswer(A.ctx, d.id, fournisseur, { [d.ligne]: "3" });
  const r = await pendant(
    (tx) => answerPriceRequest(d.jeton, { name: "Primeur", prices: { [d.ligne]: "4" }, note: "" } as never, tx),
    () => awardPriceRequest(A.ctx, d.id, { plan: "par_ligne", expectedDate: addDays(jour, 5) }, jour),
  );
  expect(r).toMatch(/vient de changer ses prix/);
  expect(await db.$count(schema.purchaseOrders, eq(schema.purchaseOrders.priceRequestId, d.id))).toBe(0);
});
it("fournisseur remis dans les listes pendant sa suppression : il reste supprimé", async () => {
  const id = (await createSupplier(A.ctx, { name: "Boucher fictif" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: id,
    invoiceNumber: "F-1",
    invoiceDate: jour,
    lines: [{ label: "Bœuf", category: "food", quantity: "1", unit: "kg", unitPriceHt: "2", vatRate: "5.5" }],
  } as never);
  const r = await pendant(
    (tx) => deleteSuppliers(A.ctx, [id], { confirm: true }, tx),
    () => setSupplierArchived(A.ctx, id, false),
  );
  expect(r).toMatch(/supprimé/);
  const [s] = await db.select().from(schema.suppliers).where(eq(schema.suppliers.id, id));
  expect(s!.archivedAt).not.toBeNull();
});
it("image déposée pendant la parution : l'image parue ne change plus", async () => {
  const P = schema.socialPosts;
  const [p] = await db
    .insert(P)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "manuel",
      networks: ["facebook"],
      caption: "En cuisine",
      scheduledAt: new Date(),
      status: "planifie",
      imageFormat: "carre",
      image: Buffer.from("parue"),
      imageMime: "image/png",
      publicToken: crypto.randomUUID(),
    } as never)
    .returning({ id: P.id });
  const octets = new Uint8Array(40);
  octets.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(octets.buffer).setUint32(16, 1080);
  new DataView(octets.buffer).setUint32(20, 1080);
  const r = await pendant(
    (tx) => tx.update(P).set({ status: "publie" }).where(eq(P.id, p!.id)),
    () => attachPostImage(A.ctx, p!.id, octets),
  );
  expect(r).toMatch(/n'est plus modifiable/);
  const [lu] = await db
    .select({ image: P.image })
    .from(P)
    .where(and(eq(P.id, p!.id)));
  expect(lu!.image!.toString()).toBe("parue");
});
it("contrat nuisibles remplacé au même instant : l'ancien ne reçoit ni plan ni modification", async () => {
  const contrat = (nom: string) => ({ establishmentId: est, providerName: nom }) as never;
  const plan = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 1]), mime: "image/jpeg" };
  const un = await saveContract(A.ctx, null, contrat("Anti Fictif"));
  expect(
    await pendant(
      (tx) => saveContract(A.ctx, null, contrat("Nouveau Fictif"), tx),
      () => setTrapPlan(A.ctx, un.id, plan),
    ),
  ).toMatch(/a été remplacé/);
  expect(await readTrapPlan(A.ctx, un.id)).toBeNull();
  const deux = await db
    .select()
    .from(schema.pestControlContracts)
    .where(eq(schema.pestControlContracts.providerName, "Nouveau Fictif"));
  expect(
    await pendant(
      (tx) => saveContract(A.ctx, null, contrat("Troisième Fictif"), tx),
      () => saveContract(A.ctx, deux[0]!.id, contrat("Nom modifié")),
    ),
  ).toMatch(/a été remplacé/);
});
it("lecture automatique activée pendant la déconnexion du service : elle reste coupée", async () => {
  const IC = schema.integrationConnections;
  const [c] = await db
    .insert(IC)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      provider: "pennylane",
      status: "connected",
      secretEnc: seal("fictif"),
    })
    .returning({ id: IC.id });
  const r = await pendant(
    (tx) => tx.update(IC).set({ status: "disabled", secretEnc: null, autoSync: false }).where(eq(IC.id, c!.id)),
    () => setAutoSync(A.ctx, "pennylane", est, { enabled: true, intervalHours: 6 }),
  );
  expect(r).toMatch(/Connectez d'abord/);
  const [lu] = await db.select({ auto: IC.autoSync }).from(IC).where(eq(IC.id, c!.id));
  expect(lu!.auto).toBe(false);
});
it("fournisseur ajouté pendant l'annulation de la demande de prix : refusé", async () => {
  const d = await demande();
  const autre = (await createSupplier(A.ctx, { name: "Second fictif" })).id;
  const r = await pendant(
    (tx) => cancelPriceRequest(A.ctx, d.id, tx),
    () => addPriceRequestSupplier(A.ctx, d.id, autre),
  );
  expect(r).toMatch(/close/);
  expect((await getPriceRequest(A.ctx, d.id)).suppliers).toHaveLength(1);
});
it("lot à date limite saisi pendant l'archivage du produit : refusé", async () => {
  const p = (await createProduct(A.ctx, { name: "Crème", unit: "kg", category: "food" } as never)).id;
  const r = await pendant(
    (tx) => setProductArchived(A.ctx, p, true, tx),
    () =>
      addExpiryLot(A.ctx, {
        establishmentId: est,
        itemId: p,
        kind: "dlc",
        expiresOn: addDays(jour, 3),
        receivedOn: jour,
        quantity: "1",
        lotNumber: "",
      } as never),
  );
  expect(r).toMatch(/archivé/);
  expect(await db.$count(schema.stockExpiryLots, eq(schema.stockExpiryLots.itemId, p))).toBe(0);
});
it("sonde ajoutée pendant l'archivage du frigo : refusée", async () => {
  const [frigo] = await db
    .insert(schema.equipment)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      name: "Frigo fictif",
      kind: "refrigerateur",
      tempTracked: true,
      createdBy: A.ctx.userId,
    } as never)
    .returning({ id: schema.equipment.id });
  const r = await pendant(
    (tx) => setEquipmentArchived(A.ctx, frigo!.id, true, tx),
    () => createSensor(A.ctx, { equipmentId: frigo!.id, name: "Sonde fictive" }),
  );
  expect(r).toMatch(/non archivé/);
});
const connexion = async (provider: string) => {
  const IC = schema.integrationConnections;
  const [c] = await db
    .select()
    .from(IC)
    .where(and(eq(IC.provider, provider), eq(IC.organizationId, A.org.id)));
  return c;
};
it("accès DPAE retiré ou mot de passe changé pendant qu'un collègue corrige le nom : l'ancien ne revient pas", async () => {
  const acces = { siret: "73282932000074", nom: "Resto", prenom: "Zoé", mode: "essai" };
  await saveDpaeLogin(A.ctx, est, { ...acces, password: "ancien-fictif" });
  const corrige = () => saveDpaeLogin(A.ctx, est, { ...acces, nom: "Corrigé" });
  expect(
    await pendant((tx) => saveDpaeLogin(A.ctx, est, { ...acces, password: "nouveau-fictif" }, tx), corrige),
  ).toMatch(/vient de changer/);
  expect(open((await connexion("urssaf_dpae"))!.secretEnc!)).toBe("nouveau-fictif");
  expect(await pendant((tx) => deleteDpaeLogin(A.ctx, est, tx), corrige)).toMatch(/vient de changer/);
  expect(await connexion("urssaf_dpae")).toBeUndefined();
});
it("autorisation DPAE redonnée pendant son retrait : la nouvelle est retirée, sa trace reste", async () => {
  await db.update(schema.establishments).set({ siret: "73282932000074" }).where(eq(schema.establishments.id, est));
  // Identifiants fictifs : seule leur présence est contrôlée, rien ne part.
  const env = {
    DPAE_URSSAF_SIRET: "73282932000074",
    DPAE_URSSAF_NOM: "Fictif",
    DPAE_URSSAF_PRENOM: "Test",
    DPAE_URSSAF_MOTDEPASSE: "fictif",
  };
  const m = { prenom: "Zoé", mode: "essai", accepted: true };
  await acceptDpaeMandate(A.ctx, est, { ...m, nom: "Premier" }, db, env);
  await pendant(
    (tx) => acceptDpaeMandate(A.ctx, est, { ...m, nom: "Second" }, tx, env),
    () => revokeDpaeMandate(A.ctx, est),
  );
  const c = await connexion("urssaf_dpae_mandat");
  expect(c).toMatchObject({ status: "disabled", publicConfig: { nom: "Second" } });
});
it("caisse Cashpad déconnectée pendant qu'un collègue corrige l'e-mail : sa clé ne revient pas", async () => {
  const cashpad = (async () => new Response("[]", { headers: { "content-type": "application/json" } })) as never;
  const acces = { baseUrl: "https://www6.cashpad.net", installationId: "INST42", email: "a@bistrot.example" };
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    establishmentId: est,
    provider: "cashpad",
    status: "error",
    secretEnc: seal("cle-fictive-1234"),
    publicConfig: { ...acces, tokenHint: "1234", closures: [] },
  });
  const r = await pendant(
    (tx) => disconnectCashpad(A.ctx, est, tx),
    () => saveCashpadAccess(A.ctx, est, { ...acces, email: "b@bistrot.example", token: "" }, db, cashpad),
  );
  expect(r).toMatch(/vient de changer/);
  expect(await connexion("cashpad")).toMatchObject({ status: "disabled", secretEnc: null });
});
