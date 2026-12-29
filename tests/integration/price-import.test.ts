import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { createProduct, getProduct, setProductArchived } from "@/lib/services/purchasing/products";
import { saveStockSettings } from "@/lib/services/purchasing/stocks-niveaux";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import {
  applyPriceList,
  createItemsFromPriceList,
  importPriceList,
  previewPriceList,
  recentPriceChanges,
} from "@/lib/services/purchasing/price-import";
import { fillProductVat, productsWithoutVat } from "@/lib/services/purchasing/product-vat-fill";
import { extractPriceRows, readTable } from "@/lib/imports/price-list";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, beurre: string, creme: string, lait: string;
const csv = (s: string) => extractPriceRows(readTable("tarifs.csv", new TextEncoder().encode(s))).rows;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tarif");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Tarif SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tarif Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre doux",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      supplierRef: "B01",
    })
  ).id;
  creme = (
    await createProduct(A.ctx, {
      name: "Crème liquide 35 %",
      unit: "L",
      category: "food",
      packLabel: "Carton",
      packSize: "6",
    })
  ).id;
  lait = (await createProduct(A.ctx, { name: "Lait entier", unit: "L", category: "food", catalogPriceHt: "1,00" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "C1",
    invoiceDate: "2026-11-01",
    lines: [
      {
        label: "Beurre doux",
        category: "food",
        quantity: "5",
        unit: "kg",
        unitPriceHt: "8.00",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Import de mercuriale", () => {
  it("rapproche par référence puis par désignation, calcule les variations et signale > 20 %", async () => {
    const rows = csv(
      "Réf;Désignation;Prix HT\nB01;BEURRE DOUX AOP;10,00\n;crème liquide 35 %;5,40\n;Lait entier;1,05\nX9;Truffe;900\n",
    );
    const p = await previewPriceList(A.ctx, sup, rows, "unit");
    expect(
      p.map((l) => [
        l.item?.name ?? null,
        l.matchedBy,
        l.newPrice,
        l.oldPrice,
        l.variation?.toString() ?? null,
        l.status,
      ]),
    ).toEqual([
      ["Beurre doux", "ref", "10", "8.000000", "25", "hausse_forte"],
      ["Crème liquide 35 %", "name", "5.4", null, null, "nouveau"],
      ["Lait entier", "name", "1.05", "1.000000", "5", "hausse"],
      [null, null, "900", null, null, "non_reconnu"],
    ]);
    const packs = await previewPriceList(A.ctx, sup, rows, "pack");
    expect(packs[1]!.newPrice).toBe("0.9"); // 5,40 € le carton de 6 L
    expect(packs[0]!.status).toBe("sans_colis");
  });

  it("signale un prix donné dans une autre unité que la fiche (C03-220)", async () => {
    const p = await previewPriceList(
      A.ctx,
      sup,
      csv("Réf;Désignation;Prix HT;Unité\nB01;Beurre doux;48,00;Carton\n;Lait entier;0,98;Bidon\n;Safran;3,50;100 g\n"),
      "unit",
    );
    expect(p.map((l) => [l.newPrice, l.status, l.proposal?.unit ?? null, l.proposal?.priceHt ?? null])).toEqual([
      ["48", "unite_differente", null, null],
      ["0.98", "baisse", null, null],
      ["3.5", "non_reconnu", "kg", "35"],
    ]);
  });

  it("applique les prix, rattache le fournisseur, historise et recalcule les fiches au prix du jour", async () => {
    const r = await saveRecipe(A.ctx, null, {
      name: "Beurre blanc",
      course: "preparation",
      portions: "1",
      lines: [{ itemId: beurre, quantity: "1", unit: "kg" }],
    });
    expect((await getRecipe(A.ctx, r.id))!.cost.totalCost!.toFixed()).toBe("8.00");
    const res = await applyPriceList(A.ctx, sup, {
      fileName: "tarifs.csv",
      effectiveDate: "2026-11-20",
      lines: [
        { itemId: beurre, priceHt: "10", ref: "B01" },
        { itemId: creme, priceHt: "0.9", ref: "C35" },
      ],
    });
    expect(res).toEqual({
      applied: 2,
      increases: 1,
      strongIncreases: 1,
      outdated: 0,
      vatSet: 2,
      offerIds: [expect.any(String), expect.any(String)],
    });
    const c = (await getProduct(A.ctx, creme))!;
    expect(c.item.catalogPriceHt).toBe("0.900000");
    expect(c.item.defaultSupplierId).toBe(sup);
    expect(c.item.supplierRef).toBe("C35");
    expect((await getRecipe(A.ctx, r.id))!.cost.totalCost!.toFixed()).toBe("10.00"); // mercuriale plus récente que la facture
    const h = await recentPriceChanges(A.ctx, { since: "2026-01-01" });
    expect(h.find((x) => x.item.id === beurre)!.variation!.toString()).toBe("25");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "price_list.apply"));
    expect(audit.length).toBe(1);
  });

  it("crée puis met à jour l'offre du fournisseur (prix du colis et contenu si mercuriale au colis)", async () => {
    const offers = async () =>
      (
        await db
          .select()
          .from(schema.supplierOffers)
          .where(eq(schema.supplierOffers.organizationId, A.ctx.organizationId))
      )
        .map((o) => [
          o.itemId === beurre ? "beurre" : "creme",
          o.supplierRef,
          o.priceHt,
          o.contentQuantity,
          o.contentUnit,
          o.source,
          o.priceDate,
        ])
        .sort();
    expect(await offers()).toEqual([
      ["beurre", "B01", "10.000000", "1.0000", "kg", "import", "2026-11-20"],
      ["creme", "C35", "0.900000", "1.0000", "L", "import", "2026-11-20"],
    ]);
    const res = await applyPriceList(A.ctx, sup, {
      fileName: "cartons.csv",
      effectiveDate: "2026-11-22",
      basis: "pack",
      lines: [{ itemId: creme, priceHt: "0.95", offerPriceHt: "5.70", ref: "c35" }],
    });
    expect(res).toEqual({
      applied: 1,
      increases: 1,
      strongIncreases: 1,
      vatSet: 0,
      outdated: 0,
      offerIds: [expect.any(String)],
    }); // +5,6 % > 5 % (seuil par défaut)
    expect((await offers())[1]).toEqual(["creme", "C35", "5.700000", "6.0000", "L", "import", "2026-11-22"]);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "price_list.apply"))
      .orderBy(schema.auditLog.createdAt)
      .offset(1);
    expect(audit!.after).toMatchObject({
      thresholdPct: "5",
      basis: "pack",
      offers: [{ itemId: creme, created: false }],
    });
  });

  it("propose puis crée les produits absents (famille, unité devinées), sans doublon", async () => {
    const p = await previewPriceList(
      A.ctx,
      sup,
      csv("Désignation;Prix HT;Unité\nTomates grappe;3,20;KG\nCoca-Cola 33 cl;0,85;\n"),
      "unit",
    );
    expect(p.map((l) => l.proposal)).toEqual([
      { name: "Tomates grappe", family: "Fruits et légumes", category: "food", unit: "kg", priceHt: "3.2" },
      { name: "Coca-Cola 33 cl", family: "Boissons", category: "beverage", unit: "bouteille", priceHt: "0.85" },
    ]);
    const made = await createItemsFromPriceList(
      A.ctx,
      sup,
      p.map((l) => ({ name: l.proposal!.name, unit: l.proposal!.unit, ref: "T1", priceHt: l.proposal!.priceHt })),
    );
    expect(made.created).toBe(2);
    const res = await applyPriceList(A.ctx, sup, { fileName: "m.csv", effectiveDate: "2026-11-21", lines: made.lines });
    expect(res.applied).toBe(2);
    const t = (await getProduct(A.ctx, made.lines[0]!.itemId))!;
    expect([t.item.family, t.item.unit, t.item.defaultSupplierId, t.item.catalogPriceHt]).toEqual([
      "Fruits et légumes",
      "kg",
      sup,
      "3.200000",
    ]);
    const again = await createItemsFromPriceList(A.ctx, sup, [
      { name: "tomates grappe", unit: "kg", ref: null, priceHt: "3.3" },
    ]);
    expect(again.created).toBe(0);
    expect(again.lines[0]!.itemId).toBe(made.lines[0]!.itemId);
    await expect(
      createItemsFromPriceList(B.ctx, sup, [{ name: "Intrus", unit: "kg", priceHt: "1" }]),
    ).rejects.toThrow();
  });

  it("prix refusé : aucun produit de la même mercuriale n'est créé (C03-331)", async () => {
    const nomme = () =>
      db
        .select({ id: schema.purchaseItems.id })
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.organizationId, A.ctx.organizationId),
            eq(schema.purchaseItems.name, "Topinambour fictif"),
          ),
        );
    const input = {
      fileName: "t.csv",
      effectiveDate: "2026-11-21",
      basis: "unit" as const,
      create: [{ name: "Topinambour fictif", unit: "kg", ref: null, priceHt: "2.4" }],
    };
    // La fiche a changé d'unité depuis la lecture du fichier.
    await expect(
      importPriceList(A.ctx, sup, { ...input, lines: [{ itemId: beurre, priceHt: "7", unit: "bouteille" }] }),
    ).rejects.toThrow(/Aucun prix n'est enregistré/);
    expect(await nomme()).toHaveLength(0);
    const r = await importPriceList(A.ctx, sup, { ...input, lines: [] });
    expect([r.created, r.applied]).toEqual([1, 1]);
    expect(await nomme()).toHaveLength(1);
  });

  it("un produit écrit deux fois dans le fichier : la première ligne compte, la seconde n'est pas un nouveau produit", async () => {
    const read = async (text: string) =>
      (await previewPriceList(A.ctx, sup, csv(text), "unit")).map((l) => [l.status, l.proposal?.priceHt ?? null]);
    expect(await read("Désignation;Prix HT;Unité\nPanais;2,50;KG\nPANAIS;9,99;KG\nPanais;1;pièce\n")).toEqual([
      ["non_reconnu", "2.5"],
      ["doublon", null],
      ["non_reconnu", "1"],
    ]);
    // Première ligne sans prix lisible : la suivante garde sa chance.
    expect((await read("Désignation;Prix HT;Unité\nPanais;?;KG\nPanais;2;KG\n")).at(-1)).toEqual(["non_reconnu", "2"]);
  });

  it("isole les organisations et contrôle les droits", async () => {
    await expect(previewPriceList(B.ctx, sup, [], "unit")).rejects.toThrow(/Fournisseur introuvable/);
    const bSup = (await createSupplier(B.ctx, { name: "Pirate" })).id;
    await expect(
      applyPriceList(B.ctx, bSup, {
        fileName: "",
        effectiveDate: "2026-11-20",
        lines: [{ itemId: beurre, priceHt: "1" }],
      }),
    ).rejects.toThrow(/Produit introuvable/);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(previewPriceList(viewer, sup, [], "unit")).rejects.toThrow(PermissionDeniedError);
    await expect(applyPriceList(A.ctx, sup, { fileName: "", effectiveDate: "2026-11-20", lines: [] })).rejects.toThrow(
      /Aucune ligne/,
    );
  });

  it("v0.238 : reconnu par la référence de son offre ; référence changée = même prix repris, jamais doublé", async () => {
    // Le lait est acheté surtout ailleurs (fournisseur habituel différent) : seule l'offre de la Crèmerie porte sa référence.
    const other = (await createSupplier(A.ctx, { name: "Laiterie" })).id;
    await db
      .update(schema.purchaseItems)
      .set({ defaultSupplierId: other, supplierRef: "LAIT-AUTRE" })
      .where(eq(schema.purchaseItems.id, lait));
    await applyPriceList(A.ctx, sup, {
      fileName: "a.csv",
      effectiveDate: "2026-11-23",
      lines: [{ itemId: lait, priceHt: "1.1", ref: "L01" }],
    });
    const p = await previewPriceList(
      A.ctx,
      sup,
      csv("Réf;Désignation;Prix HT\nL01;LAIT ENTIER UHT BRIQUE;1,12\n"),
      "unit",
    );
    expect([p[0]!.item?.id, p[0]!.matchedBy]).toEqual([lait, "ref"]);
    // Nouvelle référence chez le fournisseur : l'offre existante est reprise.
    await applyPriceList(A.ctx, sup, {
      fileName: "b.csv",
      effectiveDate: "2026-11-24",
      lines: [{ itemId: lait, priceHt: "1.15", ref: "L02" }],
    });
    const laitOffers = (
      await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.itemId, lait))
    ).filter((o) => o.supplierId === sup && !o.archivedAt);
    expect(laitOffers.map((o) => [o.supplierRef, o.priceHt])).toEqual([["L02", "1.150000"]]);
  });

  it("un produit archivé du même nom est réactivé, l'import n'échoue plus (C12-024)", async () => {
    const { id } = await createProduct(A.ctx, { name: "Yuzu fictif", unit: "kg", category: "food" });
    await setProductArchived(A.ctx, id, true);
    const r = await createItemsFromPriceList(A.ctx, sup, [
      { name: "YUZU fictif", unit: "kg", priceHt: "18.5", ref: "Y1" },
      { name: "Kumquat fictif", unit: "kg", priceHt: "9", ref: "K1" },
    ]);
    expect(r).toMatchObject({ created: 1, restored: 1 });
    expect(r.lines[0]!.itemId).toBe(id);
    expect((await getProduct(A.ctx, id))!.item.archivedAt).toBeNull();
  });

  it("unité corrigée par l'import : jamais pour un produit réglé en stock ou commandé chaque semaine (tour 70)", async () => {
    const article = async (name: string) =>
      (await createProduct(A.ctx, { name, unit: "pièce", category: "food", defaultSupplierId: sup })).id;
    const importer = (name: string) => createItemsFromPriceList(A.ctx, sup, [{ name, unit: "kg", priceHt: "4" }]);
    const libre = await article("Panais fictif");
    expect(await importer("Panais fictif")).toMatchObject({ repaired: 1, created: 0 });
    expect((await getProduct(A.ctx, libre))!.item.unit).toBe("kg");

    const seuil = await article("Navet fictif");
    await saveStockSettings(A.ctx, est, [{ itemId: seuil, minStock: "3", unit: "pièce" }]);
    const recurrent = await article("Fenouil fictif");
    await saveOrderTemplate(A.ctx, null, {
      establishmentId: est,
      supplierId: sup,
      name: "Légumes",
      weekdays: [1],
      lines: [{ itemId: recurrent, amount: "3" }],
    });
    for (const [id, name] of [
      [seuil, "Navet fictif"],
      [recurrent, "Fenouil fictif"],
    ] as const) {
      expect(await importer(name)).toMatchObject({ repaired: 0, created: 1 });
      expect((await getProduct(A.ctx, id))!.item.unit).toBe("pièce");
    }
  });

  // Jonas, 25/12/2026 : « quand j'importe les mercuriale mettre les TVA, fruits légumes 5,5 %, viandes et volailles etc ».
  describe("TVA à l'import", () => {
    const vatOfItem = async (id: string) =>
      (await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, id)))[0]!.vatRate;
    const base = { fileName: "tva.csv", effectiveDate: "2026-12-20", basis: "unit" as const };

    it("nouveaux produits : taux du fichier d'abord, sinon celui de la famille, sinon à choisir", async () => {
      const s2 = (await createSupplier(A.ctx, { name: "Grossiste TVA" })).id;
      const rows = csv(
        "Désignation;Unité;Prix HT;Taux TVA\nCourgette verte;kg;2,10;\nFilet de poulet;kg;8,90;5,5\nMerlot rouge;Btl;6,20;20\nEssuie-mains;Pce;1,90;\nArticle 88X;Pce;3,00;\nGingembre confit bio;kg;9,00;10\n",
      );
      const p = await previewPriceList(A.ctx, s2, rows, "unit");
      expect(p.map((l) => [l.vat!.rate, l.vat!.from])).toEqual([
        ["0.0550", "famille"],
        ["0.0550", "fichier"],
        ["0.2000", "fichier"],
        ["0.2000", "famille"],
        [null, null],
        ["0.1000", "fichier"],
      ]);
      const made = await createItemsFromPriceList(
        A.ctx,
        s2,
        p.map((l) => ({
          name: l.proposal!.name,
          unit: l.proposal!.unit,
          priceHt: l.proposal!.priceHt,
          ...(l.vat!.from === "fichier" ? { vatRate: l.vat!.rate } : {}),
        })),
      );
      const r = await applyPriceList(A.ctx, s2, { ...base, lines: made.lines });
      expect(r.vatSet).toBe(0);
      expect(await Promise.all(made.lines.map((l) => vatOfItem(l.itemId)))).toEqual([
        "0.0550",
        "0.0550",
        "0.2000",
        "0.2000",
        null,
        "0.1000",
      ]);
    });

    it("produit connu : le fichier l'emporte, le taux de la fiche reste sinon, une case vide se remplit", async () => {
      const mk = async (name: string, vatRate: string | null) =>
        (await createProduct(A.ctx, { name, unit: "kg", category: "food", defaultSupplierId: sup, vatRate })).id;
      const a = await mk("Carotte fane", "0.20"),
        b = await mk("Navet boule", "0.10"),
        c = await mk("Poireau botte", null),
        d = await mk("Radis rose", null);
      const line = (itemId: string, x: object = {}) => ({ itemId, priceHt: "2.00", ...x });
      const r = await applyPriceList(A.ctx, sup, {
        ...base,
        lines: [line(a, { vatRate: "0.0550" }), line(b), line(c), line(d, { vatRate: null })],
      });
      expect(r.vatSet).toBe(2);
      expect(await Promise.all([a, b, c, d].map(vatOfItem))).toEqual(["0.0550", "0.1000", "0.0550", null]);
      await expect(applyPriceList(A.ctx, sup, { ...base, lines: [line(a, { vatRate: "0.22" })] })).rejects.toThrow();
    });

    it("produits déjà importés : les cases vides se remplissent, rien d'autre ne bouge", async () => {
      const id = async (name: string, o: { vatRate?: string | null; family?: string | null } = {}) =>
        (await createProduct(A.ctx, { name, unit: "pièce", category: "food", ...o })).id;
      const viande = await id("Référence V1", { family: "Viandes et volailles" }),
        verre = await id("Référence V2", { family: "Vaisselle et verrerie" }),
        garde = await id("Aubergine graffiti", { vatRate: "0.10" }),
        inconnu = await id("Référence V3");
      const other = (await createProduct(B.ctx, { name: "Tomate B", unit: "kg", category: "food" })).id;
      const before = await productsWithoutVat(A.ctx);
      const r = await fillProductVat(A.ctx);
      expect(r).toEqual({ filled: before.known, unknown: before.unknown });
      expect(await Promise.all([viande, verre, garde, inconnu, other].map(vatOfItem))).toEqual([
        "0.0550",
        "0.2000",
        "0.1000",
        null,
        null,
      ]);
      expect((await productsWithoutVat(A.ctx)).known).toBe(0);
      const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "product.vat"));
      expect(log.some((l) => l.organizationId === A.ctx.organizationId)).toBe(true);
    });
  });
});
