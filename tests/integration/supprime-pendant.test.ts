/**
 * Une fiche supprimée, fusionnée ou effacée pendant qu'un collègue enregistre dessus (tour 190, C12-371 à C12-373). Chaque geste
 * seul est juste ; ensemble, le second écrivait sur une fiche disparue, ou recevait « Erreur technique ». Données fictives.
 */
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveAccount } from "@/lib/services/finance/bank";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { createAsset } from "@/lib/services/finance/fixed-assets";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { deleteAccount, importStatement } from "@/lib/services/finance/bank-releves";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { createCardForCustomer, ensureSignupCode, publicSignup } from "@/lib/services/marketing/loyalty-cards";
import { saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { createOrder } from "@/lib/services/purchasing/orders";
import { applyPriceList, importPriceList } from "@/lib/services/purchasing/price-import";
import { createProduct, updateProduct } from "@/lib/services/purchasing/products";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { deleteSuppliers } from "@/lib/services/purchasing/supplier-deletion";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { mergeCustomers } from "@/lib/services/reservations/customers-doublons";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, produit: string, code: string;
const jour = todayParis();
let n = 0;

/** `premier` écrit et garde sa transaction ouverte ; `second` part pendant ce temps, puis `premier` est validé. */
async function pendant(premier: (tx: DB) => Promise<unknown>, second: () => Promise<unknown>) {
  let suite: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx) => {
    await premier(tx as unknown as DB);
    suite = Promise.allSettled([second()]);
    await new Promise((r) => setTimeout(r, 400));
  });
  return (await suite!)[0]!;
}
const refus = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? String(r.reason?.message) : "accepté");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pendant", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Pendant SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  produit = (await createProduct(A.ctx, { name: "Farine fictive", unit: "kg", category: "food" } as never)).id;
  await saveProgram(A.ctx, {
    establishmentId: est,
    active: true,
    visitsPerReward: 5,
    rewardLabel: "Café",
    startsOn: jour,
  });
  code = await ensureSignupCode(A.ctx, est);
});
afterAll(async () => {
  await pool.end();
});

describe("fournisseur supprimé pendant un enregistrement (C12-371)", () => {
  const fournisseur = async () =>
    (
      await db
        .insert(schema.suppliers)
        .values({ organizationId: A.org.id, name: `Fournisseur fictif ${++n}`, createdBy: A.userId })
        .returning({ id: schema.suppliers.id })
    )[0]!.id;
  const prix = (id: string) => ({
    fileName: "m.csv",
    effectiveDate: jour,
    lines: [{ itemId: produit, priceHt: "1.2", ref: `R${id.slice(0, 4)}` }],
  });
  const GESTES: Record<string, (id: string) => Promise<unknown>> = {
    "prix saisi à la main": (id) =>
      saveOffer(A.ctx, {
        itemId: produit,
        supplierId: id,
        priceHt: "2",
        contentQuantity: "1",
        contentUnit: "kg",
      } as never),
    "mercuriale appliquée": (id) => applyPriceList(A.ctx, id, prix(id)),
    "mercuriale importée avec un nouveau produit": (id) =>
      importPriceList(A.ctx, id, {
        ...prix(id),
        create: [{ name: `Nouveau ${n}`, unit: "kg", priceHt: "3", ref: "N1" }],
      }),
    "produit créé avec ce fournisseur": (id) =>
      createProduct(A.ctx, { name: `Nouveau ${n}`, unit: "kg", category: "food", defaultSupplierId: id } as never),
    "produit rattaché à ce fournisseur": (id) =>
      updateProduct(A.ctx, produit, {
        name: "Farine fictive",
        unit: "kg",
        category: "food",
        defaultSupplierId: id,
      } as never),
    "commande préparée": (id) => createOrder(A.ctx, { establishmentId: est, supplierId: id, expectedDate: jour }),
    "commande récurrente": (id) =>
      saveOrderTemplate(A.ctx, null, {
        establishmentId: est,
        supplierId: id,
        name: "Hebdo",
        weekdays: [1],
        lines: [{ itemId: produit, amount: "2" }],
      } as never),
  };
  for (const [nom, geste] of Object.entries(GESTES))
    for (const avecHistorique of [true, false])
      it(`${nom}, fournisseur ${avecHistorique ? "gardé pour ses pièces passées" : "sans historique"}`, async () => {
        const id = await fournisseur();
        if (avecHistorique)
          await createInvoice(A.ctx, {
            establishmentId: est,
            supplierId: id,
            invoiceNumber: `F-${n}`,
            invoiceDate: jour,
            lines: [{ label: "Farine", category: "food", quantity: "1", unit: "kg", unitPriceHt: "2", vatRate: "5.5" }],
          } as never);
        const r = await pendant(
          (tx) => deleteSuppliers(A.ctx, [id], { confirm: true }, tx),
          () => geste(id),
        );
        expect(refus(r)).toMatch(/^Fournisseur introuvable/);
        const O = schema.supplierOffers;
        expect(await db.$count(O, and(eq(O.supplierId, id), isNull(O.archivedAt)))).toBe(0);
        expect(await db.$count(schema.purchaseItems, eq(schema.purchaseItems.defaultSupplierId, id))).toBe(0);
        expect(await db.$count(schema.orderTemplates, eq(schema.orderTemplates.supplierId, id))).toBe(0);
        expect(await db.$count(schema.purchaseItems, eq(schema.purchaseItems.name, `Nouveau ${n}`))).toBe(0);
      });

  it("avoir, registre, immobilisation : « Fournisseur introuvable », rien d'écrit", async () => {
    const communs = (id: string) => ({ establishmentId: est, supplierId: id });
    const gestes: ((id: string) => Promise<unknown>)[] = [
      (id) =>
        createCreditRequest(A.ctx, {
          ...communs(id),
          requestDate: jour,
          lines: [{ label: "Farine", reason: "manquant", quantity: "1", unit: "kg", unitPriceHt: "2" }],
        } as never),
      (id) => addRegisterEntry(A.ctx, { ...communs(id), kind: "vigilance", topic: "urssaf", performedOn: jour }, jour),
      (id) =>
        createAsset(A.ctx, {
          ...communs(id),
          label: "Four fictif",
          category: "materiel_cuisine",
          financing: "achat",
          acquiredOn: jour,
          amountHt: "1000",
        } as never),
    ];
    const reponses: string[] = [];
    for (const geste of gestes) {
      const id = await fournisseur();
      const r = await pendant(
        (tx) => deleteSuppliers(A.ctx, [id], { confirm: true }, tx),
        () => geste(id),
      );
      reponses.push(refus(r).slice(0, 23));
    }
    expect(reponses).toEqual(gestes.map(() => "Fournisseur introuvable"));
  });
  it("contrôle de réception HACCP : gardé avec le nom du fournisseur, sans la fiche supprimée", async () => {
    const id = await fournisseur();
    const r = await pendant(
      (tx) => deleteSuppliers(A.ctx, [id], { confirm: true }, tx),
      () =>
        createReceptionControl(A.ctx, {
          establishmentId: est,
          supplierId: id,
          decision: "accepte",
          lines: [{ label: "Beurre fictif", category: "laitier", temperature: "3" }],
        } as never),
    );
    expect(refus(r)).toBe("accepté");
    const C = schema.receptionControls;
    const [c] = await db
      .select()
      .from(C)
      .where(eq(C.supplierName, `Fournisseur fictif ${n}`));
    expect(c).toMatchObject({ supplierId: null, decision: "accepte" });
  });

  it("facture : refusée si la fiche a disparu, gardée si le fournisseur reste sur ses pièces passées", async () => {
    const facture = (id: string) =>
      createInvoice(A.ctx, {
        establishmentId: est,
        supplierId: id,
        invoiceNumber: `G-${++n}`,
        invoiceDate: jour,
        lines: [{ label: "Farine", category: "food", quantity: "1", unit: "kg", unitPriceHt: "2", vatRate: "5.5" }],
      } as never);
    const [parti, garde] = [await fournisseur(), await fournisseur()];
    await facture(garde);
    const supprimer = (id: string) => (tx: DB) => deleteSuppliers(A.ctx, [id], { confirm: true }, tx);
    expect(refus(await pendant(supprimer(parti), () => facture(parti)))).toMatch(/^Fournisseur introuvable/);
    expect(refus(await pendant(supprimer(garde), () => facture(garde)))).toBe("accepté");
    expect(await db.$count(schema.purchaseInvoices, eq(schema.purchaseInvoices.supplierId, garde))).toBe(2);
  });
});

describe("compte bancaire supprimé pendant l'import d'un relevé (C12-372)", () => {
  const compte = async () =>
    (
      await saveAccount(A.ctx, null, {
        establishmentId: est,
        name: `Compte ${++n}`,
        openingBalance: "0",
        openingDate: jour,
      })
    ).id;
  const releve = (id: string, dbx?: DB) =>
    importStatement(
      A.ctx,
      {
        accountId: id,
        fileName: "r.csv",
        content: `Date;Libellé;Montant;Solde\n${jour.split("-").reverse().join("/")};CARTE;10,00;10,00`,
      },
      dbx,
    );
  it("l'import arrive après la suppression : refus compréhensible", async () => {
    const id = await compte();
    expect(
      refus(
        await pendant(
          (tx) => deleteAccount(A.ctx, id, tx),
          () => releve(id),
        ),
      ),
    ).toMatch(/^Compte introuvable/);
  });
  it("la suppression arrive pendant l'import : elle emporte aussi ce relevé", async () => {
    const id = await compte();
    expect(
      refus(
        await pendant(
          (tx) => releve(id, tx),
          () => deleteAccount(A.ctx, id),
        ),
      ),
    ).toBe("accepté");
    expect(await db.$count(schema.bankAccounts, eq(schema.bankAccounts.id, id))).toBe(0);
    expect(await db.$count(schema.bankTransactions, eq(schema.bankTransactions.accountId, id))).toBe(0);
  });
});

describe("carte de fidélité pendant une fusion ou un effacement (C12-373)", () => {
  const client = async () => {
    const email = `client${++n}@example.test`;
    const [c] = await db
      .insert(schema.customers)
      .values({ organizationId: A.org.id, firstName: "Inès", lastName: "Fictive", email })
      .returning();
    return { ...c!, email };
  };
  const inscrire = (email: string) =>
    publicSignup(code, { firstName: "Inès", lastName: "Fictive", email }, { ip: null });
  const cartes = (id: string) => db.$count(schema.loyaltyCards, eq(schema.loyaltyCards.customerId, id));
  const messages = (email: string) => db.$count(schema.emailOutbox, eq(schema.emailOutbox.toEmail, email));

  it("inscription pendant la fusion : la carte va sur la fiche gardée", async () => {
    const [garde, part] = [await client(), await client()];
    await db.update(schema.customers).set({ email: null }).where(eq(schema.customers.id, garde.id));
    const r = await pendant(
      (tx) => mergeCustomers(A.ctx, garde.id, part.id, tx),
      () => inscrire(part.email),
    );
    expect(refus(r)).toBe("accepté");
    expect(await cartes(garde.id)).toBe(1);
  });
  it("inscription pendant l'effacement : une fiche neuve, rien n'est envoyé d'après l'ancienne", async () => {
    const c = await client();
    const r = await pendant(
      (tx) => anonymizeCustomer(A.ctx, c.id, new Date(), tx),
      () => inscrire(c.email),
    );
    expect(refus(r)).toBe("accepté");
    expect(await cartes(c.id)).toBe(0);
    expect(await messages(c.email)).toBe(0);
  });
  it("carte créée par l'équipe pendant la fusion ou l'effacement : client introuvable", async () => {
    const carte = (id: string) => () => createCardForCustomer(A.ctx, { customerId: id, establishmentId: est });
    const [garde, part, efface] = [await client(), await client(), await client()];
    expect(refus(await pendant((tx) => mergeCustomers(A.ctx, garde.id, part.id, tx), carte(part.id)))).toMatch(
      /introuvable/,
    );
    expect(refus(await pendant((tx) => anonymizeCustomer(A.ctx, efface.id, new Date(), tx), carte(efface.id)))).toMatch(
      /introuvable/,
    );
    expect(await cartes(efface.id)).toBe(0);
  });
});
