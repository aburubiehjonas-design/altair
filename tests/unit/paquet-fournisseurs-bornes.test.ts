import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import {
  buildSupplierPackage,
  imageExt,
  mercurialeSheet,
  PACKAGE_JSON,
  PACKAGE_MAX_BYTES,
  packageSchema,
  percentOf,
  readSupplierPackage,
  slugName,
  suppliersSheet,
  type PackageItem,
  type PackageOffer,
  type PackageSupplier,
  type SupplierPackageData,
} from "@/lib/purchasing/supplier-package";

/** Export des fournisseurs : tableaux et limites de chaque champ, écrits à la main (chantier 12, tour 160). Données fictives. */
const supplier = (o: Partial<PackageSupplier> = {}): PackageSupplier => ({
  key: "s1",
  name: "Cave Exemple",
  siret: null,
  vatNumber: null,
  contactName: null,
  email: null,
  orderEmail: null,
  family: null,
  orderNote: null,
  phone: null,
  addressLine: null,
  postalCode: null,
  city: null,
  notes: null,
  paymentTermsDays: null,
  defaultCategory: "beverage",
  minOrderHt: null,
  minOrderQuantity: null,
  minOrderUnit: null,
  orderCutoff: null,
  leadTimeDays: null,
  deliveryDays: [],
  deliveryFeeMode: "none",
  deliveryFeeFixed: null,
  deliveryFeePercent: null,
  deliveryFeeTiers: null,
  paymentNoticeEnabled: false,
  logo: null,
  ...o,
});
const item = (o: Partial<PackageItem> = {}): PackageItem => ({
  key: "i1",
  name: "Vin rouge",
  unit: "bouteille",
  category: "beverage",
  family: "Vins",
  storageZone: null,
  packLabel: null,
  packSize: null,
  netQuantity: null,
  netUnit: null,
  vatRate: null,
  barcode: null,
  allergens: [],
  allergenTraces: [],
  openedShelfLifeDays: null,
  thawedShelfLifeDays: null,
  defaultSupplierKey: null,
  supplierRef: null,
  ...o,
});
const offer = (o: Partial<PackageOffer> = {}): PackageOffer => ({
  supplierKey: "s1",
  itemKey: "i1",
  supplierRef: null,
  label: null,
  priceHt: "12.5000",
  contentQuantity: "6",
  contentUnit: "bouteille",
  priceDate: "2026-12-03",
  hidden: false,
  packLabel: null,
  orderPackSize: null,
  ...o,
});
const data = (o: Partial<SupplierPackageData> = {}): SupplierPackageData => ({
  format: "altair-fournisseurs",
  version: 1,
  exportedAt: "2026-12-28",
  suppliers: [supplier()],
  items: [item()],
  offers: [offer()],
  families: [],
  ...o,
});

describe("tableau des fournisseurs", () => {
  const cell = (label: string, o: Partial<PackageSupplier>, rest: Partial<SupplierPackageData> = {}) => {
    const { head, rows } = suppliersSheet(data({ suppliers: [supplier(o)], ...rest }));
    return rows[0]![head.indexOf(label)];
  };
  it("jours, délai et logo", () => {
    expect(cell("Jours de livraison", {})).toBe("Tous les jours");
    expect(cell("Jours de livraison", { deliveryDays: [1, 2, 3, 4, 5, 6, 7] })).toBe("Tous les jours");
    expect(String(cell("Jours de livraison", { deliveryDays: [4, 2] })).toLowerCase()).toMatch(/^mar\S*, jeu\S*$/);
    expect([null, 0, 1].map((leadTimeDays) => cell("Délai", { leadTimeDays }))).toEqual([null, "Jour même", "J+1"]);
    expect([cell("Logo", {}), cell("Logo", { logo: "logos/a.png" })]).toEqual(["Non", "Oui"]);
    expect([
      cell("Produits", {}),
      cell("Produits", {}, { offers: [] }),
      cell("Produits", {}, { offers: [offer(), offer()] }),
    ]).toEqual(["1", "0", "2"]);
  });
  it("franco : quantité d'abord, puis montant, sinon rien", () => {
    expect(cell("Franco", { minOrderQuantity: "24.0000", minOrderUnit: "bouteille", minOrderHt: "100" })).toBe(
      "24 bouteilles",
    );
    expect(cell("Franco", { minOrderQuantity: "30.5", minOrderUnit: "L" })).toBe("30,5 litres");
    expect(cell("Franco", { minOrderQuantity: "24", minOrderHt: "150.50" })).toBe("150,5 € HT");
    expect([cell("Franco", { minOrderHt: "0.00" }), cell("Franco", {})]).toEqual(["Sans franco", "Sans franco"]);
  });
  it("frais de livraison selon leur mode", () => {
    const fee = (o: Partial<PackageSupplier>) =>
      cell("Frais de livraison", {
        deliveryFeeFixed: "9.90",
        deliveryFeePercent: "0.035",
        deliveryFeeTiers: [
          { from: "0", fee: "15" },
          { from: "200", fee: "0" },
        ],
        ...o,
      });
    expect((["none", "fixed", "percent", "tiers"] as const).map((deliveryFeeMode) => fee({ deliveryFeeMode }))).toEqual(
      ["Aucun", "9,9 € HT", "3,5 %", "dès 0 € : 15 € ; dès 200 € : 0 €"],
    );
    expect(fee({ deliveryFeeMode: "tiers", deliveryFeeTiers: [] })).toBe("Aucun");
    expect(fee({ deliveryFeeMode: "fixed", deliveryFeeFixed: null })).toBe("Aucun");
    expect(["1", "0.5", "0", "0.12345"].map(percentOf)).toEqual(["100", "50", "0", "12.345"]);
  });
});

it("tableau des prix : trié, un prix à zéro est une donnée manquante", () => {
  const { rows } = mercurialeSheet(
    data({
      suppliers: [supplier(), supplier({ key: "s2", name: "Alpha" })],
      items: [item(), item({ key: "i2", name: "Eau" })],
      offers: [
        offer(),
        offer({ itemKey: "i2", priceHt: "0.00", priceDate: null }),
        offer({ supplierKey: "s2" }),
        offer({ supplierKey: "s9", itemKey: "i9" }),
      ],
    }),
  );
  expect(rows.map((r) => [r[0], r[1], r[4], r[8]])).toEqual([
    ["Alpha", "Vin rouge", "12,5", "03/12/2026"],
    ["Cave Exemple", "Eau", "Donnée manquante", null],
    ["Cave Exemple", "Vin rouge", "12,5", "03/12/2026"],
    [null, null, "12,5", "03/12/2026"],
  ]);
});

describe("limites de chaque champ", () => {
  const ok = (o: Partial<SupplierPackageData>) => packageSchema.safeParse(data(o)).success;
  const s = (o: Partial<PackageSupplier>) => ok({ suppliers: [supplier(o)] });
  const i = (o: Partial<PackageItem>) => ok({ items: [item(o)] });
  const x = (n: number) => "x".repeat(n);
  it.each<[string, number, number, (n: number) => boolean]>([
    ["nom", 2, 120, (n) => s({ name: x(n) })],
    ["clé", 1, 20, (n) => s({ key: x(n) })],
    ["SIRET", 14, 14, (n) => s({ siret: "1".repeat(n) })],
    ["TVA", 0, 20, (n) => s({ vatNumber: x(n) })],
    ["contact", 0, 120, (n) => s({ contactName: x(n) })],
    ["e-mail", 0, 200, (n) => s({ email: x(n) })],
    ["e-mails de commande", 0, 1000, (n) => s({ orderEmail: x(n) })],
    ["famille", 0, 60, (n) => s({ family: x(n) })],
    ["cas particulier", 0, 300, (n) => s({ orderNote: x(n) })],
    ["téléphone", 0, 30, (n) => s({ phone: x(n) })],
    ["adresse", 0, 200, (n) => s({ addressLine: x(n) })],
    ["code postal", 0, 10, (n) => s({ postalCode: x(n) })],
    ["ville", 0, 80, (n) => s({ city: x(n) })],
    ["notes", 0, 2000, (n) => s({ notes: x(n) })],
    ["délai de paiement", 0, 365, (n) => s({ paymentTermsDays: n })],
    ["délai de livraison", 0, 60, (n) => s({ leadTimeDays: n })],
    ["jour de livraison", 1, 7, (n) => s({ deliveryDays: [n] })],
    [
      "paliers",
      0,
      20,
      (n) => s({ deliveryFeeTiers: Array.from({ length: Math.max(0, n) }, (_, k) => ({ from: String(k), fee: "1" })) }),
    ],
    ["nom du produit", 1, 200, (n) => i({ name: x(n) })],
    ["unité", 0, 20, (n) => i({ unit: x(n) })],
    ["allergènes", 0, 30, (n) => i({ allergens: Array(Math.max(0, n)).fill("lait") })],
    ["durée après ouverture", 1, 60, (n) => i({ openedShelfLifeDays: n })],
    ["durée après décongélation", 1, 60, (n) => i({ thawedShelfLifeDays: n })],
    ["position", 0, 1000, (n) => ok({ families: [{ family: "Vins", position: n, icon: null, image: null }] })],
  ])("%s : de %i à %i", (_, min, max, accepts) => {
    expect([accepts(min), accepts(max), accepts(max + 1)]).toEqual([true, true, false]);
    if (min > 0) expect(accepts(min - 1)).toBe(false);
  });
  it("montants, heures, dates, images et paliers", () => {
    expect(["1.2345", "1.23456", "-1", "1,5", "12345678901234"].map((minOrderHt) => s({ minOrderHt }))).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(["23:59", "24:00", "9:00"].map((orderCutoff) => s({ orderCutoff }))).toEqual([true, false, false]);
    expect(
      ["logos/a-1.png", "logos/A.png", "autre/a.png", "logos/../a.png", "logos/a.gif"].map((logo) => s({ logo })),
    ).toEqual([true, false, false, false, false]);
    expect(
      ["2026-02-28", "2026-02-30", "28/02/2026"].map((priceDate) => ok({ offers: [offer({ priceDate })] })),
    ).toEqual([true, false, false]);
    const tiers = (...from: string[]) => s({ deliveryFeeTiers: from.map((f) => ({ from: f, fee: "1" })) });
    expect([tiers("0", "100", "200"), tiers("0", "0"), tiers("0", "200", "100")]).toEqual([true, false, false]);
    expect(["0.1", "0.0550", "1", "0.12345"].map((vatRate) => i({ vatRate }))).toEqual([true, true, false, false]);
  });
});

describe("lecture du fichier", () => {
  const zip = (d: unknown, more: Record<string, Uint8Array> = {}) =>
    zipSync({ [PACKAGE_JSON]: strToU8(JSON.stringify(d)), ...more });
  it("aller-retour avec le logo et l'image de catégorie", async () => {
    const d = data({
      suppliers: [supplier({ logo: "logos/cave.png" }), supplier({ key: "s2", logo: "logos/perdu.png" })],
      families: [{ family: "Vins", position: 0, icon: null, image: "categories/vins.webp" }],
    });
    const images = new Map([
      ["logos/cave.png", new Uint8Array([1, 2])],
      ["categories/vins.webp", new Uint8Array([3])],
    ]);
    const back = readSupplierPackage(await buildSupplierPackage(d, images));
    expect(back.data).toEqual(d);
    expect([...back.images].map(([k, v]) => [k, [...v]])).toEqual([
      ["logos/cave.png", [1, 2]],
      ["categories/vins.webp", [3]],
    ]);
  });
  it("doublon, prix sans produit ou sans fournisseur, fichier abîmé ou trop lourd : refusés avec la raison", () => {
    const read = (d: unknown) => () => readSupplierPackage(zip(d));
    expect(read(data({ suppliers: [supplier(), supplier()] }))).toThrow("doublons");
    expect(read(data({ items: [item(), item()] }))).toThrow("doublons");
    expect(read(data({ offers: [offer({ itemKey: "i9" })] }))).toThrow("sans fournisseur ni produit");
    expect(read(data({ offers: [offer({ supplierKey: "s9" })] }))).toThrow("sans fournisseur ni produit");
    expect(read({ ...data(), version: 2 })).toThrow("modifié à la main");
    expect(() => readSupplierPackage(zipSync({ [PACKAGE_JSON]: strToU8("{") }))).toThrow("abîmé");
    expect(() => readSupplierPackage(zipSync({ "autre.txt": strToU8("a") }))).toThrow("déposez le .zip tel");
    expect(() => readSupplierPackage(strToU8("pas un zip"))).toThrow("n'est pas un export");
    expect(() => readSupplierPackage(new Uint8Array(PACKAGE_MAX_BYTES + 1))).toThrow("5 Mo au plus");
    expect(() => readSupplierPackage(new Uint8Array(PACKAGE_MAX_BYTES))).toThrow("n'est pas un export");
  });
  it("nom de fichier et type d'image", () => {
    expect(["Crèmerie d'Été !", "  ", "a".repeat(70)].map(slugName)).toEqual(["cremerie-d-ete", "x", "a".repeat(60)]);
    expect(["image/png", "image/jpeg", "image/webp", "image/gif"].map(imageExt)).toEqual(["png", "jpg", "webp", null]);
  });
});
