import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { runSchedulerSteps } from "@/lib/scheduler";
import { writeAudit } from "@/lib/services/core/audit";
import { connexionCommuneTenue } from "@/lib/services/core/sync-journal";
import { disconnectMail, MAIL_PROVIDER, saveMailSettings } from "@/lib/services/core/mail";
import { disconnectGoogleAccount, GOOGLE_ACCOUNT_PROVIDER } from "@/lib/services/account/google-account";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { renderPendingImages } from "@/lib/services/marketing/social-images";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { convertItemToContentUnit } from "@/lib/services/purchasing/product-content-unit";
import { cancelOrder, createOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { reorderOrder } from "@/lib/services/purchasing/orders-lecture";
import { submitCart } from "@/lib/services/purchasing/order-catalog";
import { addGroupEstablishment, createOrderGroup } from "@/lib/services/purchasing/order-groups";
import { prepareFromTemplate, saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { processPriceListMail } from "@/lib/services/purchasing/price-list-inbox-traitement";
import { type InboxMessage } from "@/lib/services/purchasing/price-list-inbox-commun";
import { runPaymentNoticesFor, setPaymentNoticesEnabled } from "@/lib/services/purchasing/supplier-payment-notices";
import { makeTenant, resetTestDatabase } from "./helpers";

// Contre-audit indépendant du 25/12/2026 (audit 360°, chantier 12, tour 28). Données fictives, aucun envoi réel.
let A: Awaited<ReturnType<typeof makeTenant>>;
let e1: string, e2: string, e3: string, brasseur: string, fut: string;
const auj = todayParis();
const LIVRAISON = addDays(auj, 3);
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));

/** `geste` commence pendant que `tenir` garde sa ligne ; `puis` va plus loin avant de tout rendre. */
async function croise<T>(
  tenir: (tx: DB) => Promise<unknown>,
  geste: () => Promise<T>,
  puis?: (tx: DB) => Promise<unknown>,
): Promise<PromiseSettledResult<T>> {
  let encours: Promise<PromiseSettledResult<T>[]> | null = null;
  await db.transaction(async (tx) => {
    await tenir(tx as unknown as DB);
    encours = Promise.allSettled([geste()]);
    await pause();
    await puis?.(tx as unknown as DB);
  });
  return (await encours!)[0]!;
}

/** Une écriture refusée par la base, comme un serveur arrêté à cet instant. */
async function arret(table: string, condition: string, geste: () => Promise<void>) {
  await pool.query(`CREATE FUNCTION essai_arret() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN
    IF ${condition} THEN RAISE EXCEPTION 'arrêt simulé'; END IF; RETURN NEW; END $$`);
  await pool.query(`CREATE TRIGGER essai_arret BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION essai_arret()`);
  try {
    await geste();
  } finally {
    await pool.query(`DROP TRIGGER essai_arret ON ${table}; DROP FUNCTION essai_arret()`);
  }
}

const futNeuf = async (name: string) => {
  const { id } = await createProduct(A.ctx, {
    name,
    unit: "fût",
    category: "beverage",
    defaultSupplierId: brasseur,
    catalogPriceHt: "51",
  });
  await db.update(schema.purchaseItems).set({ catalogPriceDate: "2026-11-01" }).where(eq(schema.purchaseItems.id, id));
  await saveOffer(A.ctx, {
    itemId: id,
    supplierId: brasseur,
    priceHt: "51",
    contentQuantity: "1",
    contentUnit: "fût",
    priceMode: "unite",
    packCount: "",
    packLabel: "",
  });
  return id;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour28", "owner", ["achats", "marketing", "rh"]);
  const co = await createCompany(A.ctx, { legalName: "Tour 28 SAS" });
  const est = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  [e1, e2, e3] = [await est("Un"), await est("Deux"), await est("Trois")];
  brasseur = (await createSupplier(A.ctx, { name: "Brasseur fictif", email: "commandes@brasseur.example" })).id;
  fut = await futNeuf("Fût bière blonde 30L");
  for (const e of [e1, e2, e3]) {
    const inv = (await createInventory(A.ctx, { establishmentId: e, countDate: addDays(auj, -1) })).id;
    await saveInventoryCounts(A.ctx, inv, [{ itemId: fut, quantity: "1" }]);
    await validateInventory(A.ctx, inv);
    await saveStockSettings(A.ctx, e, [{ itemId: fut, targetStock: "5" }]);
  }
});
afterAll(async () => {
  await pool.end();
});

describe("commander pendant « Compter en litres » (C12-097)", () => {
  /** La conversion tient le produit, puis écrit au journal. */
  const pendant = <T>(geste: () => Promise<T>) =>
    croise(
      (tx) => tx.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, fut)).for("update"),
      geste,
      (tx) =>
        writeAudit(tx, {
          organizationId: A.org.id,
          userId: A.ctx.userId,
          action: "purchase_item.content_unit",
          entityType: "purchase_item",
          entityId: fut,
        }),
    );

  it("commande groupée, restaurant ajouté, récurrente, panier et « Commander à nouveau » : jamais bloqués", async () => {
    const groupe = await pendant(() =>
      createOrderGroup(A.ctx, { supplierId: brasseur, expectedDate: LIVRAISON, establishmentIds: [e1, e2] }),
    );
    expect(groupe).toMatchObject({ status: "fulfilled", value: { prefilled: 2 } });
    const gid = (groupe as PromiseFulfilledResult<{ id: string }>).value.id;
    expect((await pendant(() => addGroupEstablishment(A.ctx, gid, e3))).status).toBe("fulfilled");

    const modele = await saveOrderTemplate(A.ctx, null, {
      establishmentId: e1,
      supplierId: brasseur,
      name: "Bière du lundi",
      weekdays: [1],
      lines: [{ itemId: fut, amount: "2" }],
    });
    expect(await pendant(() => prepareFromTemplate(A.ctx, modele.id))).toMatchObject({
      status: "fulfilled",
      value: { created: true },
    });

    const panier = await pendant(() =>
      submitCart(
        A.ctx,
        { establishmentId: e1, lines: [{ itemId: fut, supplierId: brasseur, amount: "3" }], send: true },
        "Tour 28",
      ),
    );
    expect(panier.status).toBe("fulfilled");
    const source = (panier as PromiseFulfilledResult<{ orderId: string }[]>).value[0]!.orderId;
    expect(await pendant(() => reorderOrder(A.ctx, source, LIVRAISON))).toMatchObject({
      status: "fulfilled",
      value: { lines: 1 },
    });
    await cancelOrder(A.ctx, source, "essai");
  });

  it("3 fûts enregistrés pendant la conversion : 90 L, ou un refus si l'écran montrait des fûts ; jamais 3 L", async () => {
    const lignes = async (id: string) =>
      (await db.select().from(schema.purchaseOrderLines).where(eq(schema.purchaseOrderLines.orderId, id))).map((l) => [
        l.quantity,
        l.packs,
      ]);
    const bon = async () =>
      (await createOrder(A.ctx, { establishmentId: e1, supplierId: brasseur, expectedDate: LIVRAISON })).id;
    const convertit = (itemId: string) => (tx: DB) => convertItemToContentUnit(A.ctx, itemId, tx);
    const saisie = (itemId: string, shown?: { unit: string; packSize: string | null }) => ({
      expectedDate: LIVRAISON,
      lines: [{ itemId, amount: "3", unitPriceHt: "51", ...(shown ? { shown } : {}) }],
    });

    const ambree = await futNeuf("Fût bière ambrée 30L"),
      un = await bon();
    const r = await croise(convertit(ambree), () => saveOrderDraft(A.ctx, un, saisie(ambree)));
    expect(r.status).toBe("fulfilled");
    expect(await lignes(un)).toEqual([["90.0000", "3.0000"]]);

    const brune = await futNeuf("Fût bière brune 30L"),
      deux = await bon();
    const refus = await croise(convertit(brune), () =>
      saveOrderDraft(A.ctx, deux, saisie(brune, { unit: "fût", packSize: null })),
    );
    expect(refus).toMatchObject({ status: "rejected", reason: { message: expect.stringMatching(/changé d'unité/) } });
    expect(await lignes(deux)).toEqual([]);
  });
});

describe("images des publications (C12-098)", () => {
  it("une coupure de la base ou un visuel corrigé : l'image est dessinée au passage suivant", async () => {
    const V = schema.studioVisuals,
      P = schema.socialPosts;
    const visuel = async (content: Record<string, unknown>) =>
      (
        await db
          .insert(V)
          .values({
            organizationId: A.org.id,
            establishmentId: e1,
            template: "evenement",
            format: "carre",
            title: "Fictif",
            content,
            createdBy: A.ctx.userId,
          })
          .returning({ id: V.id })
      )[0]!.id;
    const publication = (visualId: string) =>
      db.insert(P).values({
        organizationId: A.org.id,
        establishmentId: e1,
        source: "manuel",
        mediaIds: [],
        networks: ["facebook"],
        caption: "Fictive",
        scheduledAt: new Date(Date.now() + 3_600_000),
        status: "planifie",
        publicToken: randomUUID(),
        imageFormat: "carre",
        visualId,
      });
    const muet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await publication(await visuel({ title: "Concert fictif" }));
      // La liste des images est lue, puis la base ne répond plus.
      let lectures = 0;
      const coupee = new Proxy(db, {
        get(t, k) {
          if (k === "select" && ++lectures > 1) throw new Error("base coupée (simulée)");
          const v = Reflect.get(t, k) as unknown;
          return typeof v === "function" ? v.bind(t) : v;
        },
      });
      expect(await renderPendingImages(coupee)).toBe(0);
      expect(lectures).toBeGreaterThan(1);
      expect(await renderPendingImages()).toBe(1);

      const abime = await visuel({ title: { ancien: "illisible" } });
      await publication(abime);
      expect(await renderPendingImages()).toBe(0);
      await db
        .update(V)
        .set({ content: { title: "Corrigé" }, updatedAt: new Date(Date.now() + 5) })
        .where(eq(V.id, abime));
      expect(await renderPendingImages()).toBe(1);
    } finally {
      muet.mockRestore();
    }
  });
});

describe("boîte d'envoi et compte Google (C12-099)", () => {
  const IC = schema.integrationConnections;
  const lignes = (provider: string) =>
    db
      .select()
      .from(IC)
      .where(and(eq(IC.organizationId, A.org.id), eq(IC.provider, provider), isNull(IC.establishmentId)));
  const url = "https://altair.test";

  it("renommer l'expéditeur pendant qu'un collègue relie une autre boîte : refusé, sa boîte reste", async () => {
    await saveMailSettings(
      A.ctx,
      { address: "ancienne@gmail.com", senderName: "Un", appPassword: "abcdabcdabcdabcd" },
      url,
    );
    const r = await croise(
      async (tx) => {
        await tx.transaction((t) => connexionCommuneTenue(t, A.org.id, MAIL_PROVIDER));
        await tx
          .update(IC)
          .set({ secretEnc: "neuf", publicConfig: { address: "nouvelle@gmail.com", senderName: "Deux", appUrl: url } })
          .where(and(eq(IC.organizationId, A.org.id), eq(IC.provider, MAIL_PROVIDER)));
      },
      () => saveMailSettings(A.ctx, { address: "ancienne@gmail.com", senderName: "Autre nom", appPassword: "" }, url),
    );
    expect(r).toMatchObject({ status: "rejected", reason: { code: "conflit" } });
    expect(await lignes(MAIL_PROVIDER)).toMatchObject([
      { secretEnc: "neuf", publicConfig: { address: "nouvelle@gmail.com" } },
    ]);
  });

  it("connexion en double d'avant : relier la retire, déconnecter efface tous les accès", async () => {
    const double = (provider: string) =>
      db.insert(IC).values({
        organizationId: A.org.id,
        provider,
        status: "connected",
        secretEnc: "double",
        publicConfig: { address: "double@gmail.com", account: "double@exemple.fr" },
      });
    await double(MAIL_PROVIDER);
    await disconnectMail(A.ctx);
    expect((await lignes(MAIL_PROVIDER)).map((l) => [l.status, l.secretEnc])).toEqual([
      ["disabled", null],
      ["disabled", null],
    ]);
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Un", appPassword: "abcdabcdabcdabcd" },
      url,
    );
    expect(await lignes(MAIL_PROVIDER)).toHaveLength(1);

    await double(GOOGLE_ACCOUNT_PROVIDER);
    await double(GOOGLE_ACCOUNT_PROVIDER);
    await disconnectGoogleAccount(A.ctx, db, async () => ({ ok: true, status: 200, json: async () => ({}) }));
    expect(await lignes(GOOGLE_ACCOUNT_PROVIDER)).toEqual([]);
  });
});

describe("fiches enregistrées au même instant (C12-100)", () => {
  it("salarié : la case changée par un collègue reste", async () => {
    const E = schema.employees;
    const base = { establishmentId: e1, team: "Salle", firstName: "Yann", birthName: "Exemple" };
    const { id } = await createEmployee(A.ctx, base);
    const r = await croise(
      (tx) => tx.update(E).set({ phone: "+33611223344" }).where(eq(E.id, id)),
      () =>
        updateEmployee(
          A.ctx,
          id,
          { ...base, phone: "", emergencyContact: "Lou, sœur" },
          undefined,
          e1,
          new Set(["phone"]),
        ),
    );
    expect(r.status).toBe("fulfilled");
    expect((await db.select().from(E).where(eq(E.id, id)))[0]).toMatchObject({
      phone: "+33611223344",
      emergencyContact: "Lou, sœur",
    });
  });

  it("fournisseur : la case changée par un collègue reste", async () => {
    const F = schema.suppliers;
    const { id } = await createSupplier(A.ctx, { name: "Maraîcher fictif" });
    const r = await croise(
      (tx) => tx.update(F).set({ phone: "+33611223344" }).where(eq(F.id, id)),
      () =>
        updateSupplier(
          A.ctx,
          id,
          { name: "Maraîcher fictif", phone: "", notes: "Quai arrière" },
          undefined,
          new Set(["phone"]),
        ),
    );
    expect(r.status).toBe("fulfilled");
    expect((await db.select().from(F).where(eq(F.id, id)))[0]).toMatchObject({
      phone: "+33611223344",
      notes: "Quai arrière",
    });
  });
});

describe("mercuriale reçue pendant un arrêt du serveur (C12-101)", () => {
  const R = schema.priceListMailResults;
  let recue: InboxMessage, saumon: string;
  const t0 = new Date();
  const plusTard = (n: number) => new Date(t0.getTime() + n * 31 * 60_000);
  const resultats = async (messageId: string) =>
    db
      .select({ status: R.status, applied: R.applied, increases: R.increases })
      .from(R)
      .innerJoin(schema.priceListMails, eq(schema.priceListMails.id, R.mailId))
      .where(eq(schema.priceListMails.messageId, messageId));
  const alertes = () => db.$count(schema.notifications, eq(schema.notifications.kind, "mercuriale_recue"));

  beforeAll(async () => {
    const peche = (await createSupplier(A.ctx, { name: "Pêcherie Martin", email: "contact@martin-mer.fr" })).id;
    saumon = (
      await createProduct(A.ctx, {
        name: "Saumon",
        unit: "kg",
        category: "food",
        defaultSupplierId: peche,
        catalogPriceHt: "20",
      })
    ).id;
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceDate: "2026-11-01" })
      .where(eq(schema.purchaseItems.id, saumon));
    await db
      .insert(schema.priceListInboxes)
      .values({ establishmentId: e1, token: "tour2823", createdBy: A.ctx.userId });
    recue = {
      messageId: "<un@martin-mer.fr>",
      from: "Pêcherie Martin <commandes@martin-mer.fr>",
      senderVerified: true,
      subject: "Mercuriale",
      date: new Date(t0.getTime() - 3_600_000),
      recipients: ["boite+m-tour2823@gmail.com"],
      attachments: [
        {
          fileName: "mercuriale.csv",
          mime: "text/csv",
          size: 30,
          content: new TextEncoder().encode("Produit;Prix HT\nSaumon;20,60\n"),
        },
      ],
    };
  });

  it("arrêté entre les prix et le compte rendu : la reprise annonce la hausse, elle ne dit pas « 0 prix »", async () => {
    await arret("price_list_mail_results", "true", async () => {
      await expect(processPriceListMail(recue, t0)).rejects.toThrow();
    });
    const O = schema.supplierOffers;
    expect(await db.select().from(O).where(eq(O.itemId, saumon))).toEqual([]);
    const avant = await alertes();
    await processPriceListMail(recue, plusTard(1));
    expect(await resultats(recue.messageId)).toEqual([{ status: "appliquee", applied: 1, increases: 1 }]);
    expect(await alertes()).toBeGreaterThan(avant);
  });

  it("interrompue trois fois : le restaurant est prévenu, l'e-mail n'est plus repris", async () => {
    const m = { ...recue, messageId: "<deux@martin-mer.fr>" };
    await arret("price_list_mail_results", "true", async () => {
      for (const n of [0, 1, 2]) await expect(processPriceListMail(m, plusTard(n))).rejects.toThrow();
    });
    expect(await resultats(m.messageId)).toEqual([]);
    const avant = await alertes();
    await processPriceListMail(m, plusTard(3));
    expect(await resultats(m.messageId)).toMatchObject([{ status: "erreur", applied: 0 }]);
    expect(await alertes()).toBeGreaterThan(avant);
    await processPriceListMail(m, plusTard(4));
    expect(await resultats(m.messageId)).toHaveLength(1);
  });
});

describe("tâches automatiques", () => {
  it("avis de paiement : un restaurant en échec n'arrête pas les suivants (C12-102)", async () => {
    const facture = (e: string, n: number) =>
      db.execute(sql`INSERT INTO pennylane_records
        (organization_id, establishment_id, kind, external_id, number, third_party, date, amount, remaining, payment_status, raw)
        VALUES (${A.org.id}, ${e}, 'supplier_invoice', ${`t28-${n}`}, ${`F-${n}`}, 'Brasseur fictif', ${addDays(auj, -20)}, 120.5, 0, 'paid', '{}'::jsonb)`);
    for (const [i, e] of [e1, e2, e3].entries()) await facture(e, i);
    await setPaymentNoticesEnabled(A.ctx, true);
    await arret("supplier_payment_notices", `NEW.establishment_id = '${e1}'`, async () => {
      await expect(runPaymentNoticesFor(A.org.id, new Date(), db, null)).rejects.toThrow(/en échec/);
    });
    const N = schema.supplierPaymentNotices;
    const ranges = await db.select({ e: N.establishmentId }).from(N).where(eq(N.organizationId, A.org.id));
    expect(new Set(ranges.map((r) => r.e))).toEqual(new Set([e2, e3]));
  });

  it("étape détachée finie en erreur il y a longtemps : l'incident réglé n'est pas rouvert (C12-103)", async () => {
    let finir!: () => void;
    const journal = () => ({ error: vi.fn(), warn: vi.fn() });
    const lente = {
      name: "étape lente (tour 28)",
      run: () => new Promise<void>((_ok, ko) => (finir = () => ko(new Error("panne d'hier")))),
    };
    await runSchedulerSteps([lente], journal(), { limiteMs: 20 });
    finir();
    await pause(20);
    const vrai = Date.now();
    const heure = vi.spyOn(Date, "now").mockReturnValue(vrai + 2 * 3_600_000);
    try {
      const r = await runSchedulerSteps([{ ...lente, run: async () => {} }], journal(), { limiteMs: 500 });
      expect(r.failed).toEqual([]);
    } finally {
      heure.mockRestore();
    }
  });
});
