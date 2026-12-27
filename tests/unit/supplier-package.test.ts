import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import {
  PACKAGE_JSON,
  buildSupplierPackage,
  percentOf,
  readSupplierPackage,
  suppliersSheet,
  SupplierPackageError,
  type SupplierPackageData,
} from "@/lib/purchasing/supplier-package";

const data = (): SupplierPackageData => ({
  format: "altair-fournisseurs",
  version: 1,
  exportedAt: "2026-12-16T20:00:00.000Z",
  suppliers: [
    {
      key: "s1",
      name: "Cave Exemple",
      siret: null,
      vatNumber: null,
      contactName: null,
      email: null,
      orderEmail: "c@cave.example",
      family: "Vins",
      orderNote: null,
      phone: null,
      addressLine: null,
      postalCode: null,
      city: null,
      notes: null,
      paymentTermsDays: null,
      defaultCategory: "beverage",
      minOrderHt: null,
      minOrderQuantity: "24.0000",
      minOrderUnit: "bouteille",
      orderCutoff: "14:00",
      leadTimeDays: 1,
      deliveryDays: [2, 4],
      deliveryFeeMode: "percent",
      deliveryFeeFixed: null,
      deliveryFeePercent: "0.0350",
      deliveryFeeTiers: null,
      paymentNoticeEnabled: true,
      logo: null,
    },
  ],
  items: [],
  offers: [],
  families: [],
});

describe("Paquet « Mes fournisseurs ALTAIR »", () => {
  it("pourcentage stocké en fraction relu sans flottant", () => {
    expect([percentOf("0.0350"), percentOf("0.1000"), percentOf("0.0005")]).toEqual(["3.5", "10", "0.05"]);
  });

  it("tableau lisible : jours, délai, franco en bouteilles, frais, numéro client à saisir", () => {
    const { head, rows } = suppliersSheet(data());
    const row = Object.fromEntries(head.map((h, i) => [h, rows[0]![i]]));
    expect(row).toMatchObject({
      "Jours de livraison": "mardi, jeudi",
      Délai: "J+1",
      "Heure limite": "14:00",
      Franco: "24 bouteilles",
      "Frais de livraison": "3,5 %",
      "Numéro client": "À saisir dans le nouvel établissement",
    });
  });

  it("aller-retour, et refus d'un zip sans données ALTAIR, modifié ou citant un prix orphelin", async () => {
    expect(readSupplierPackage(await buildSupplierPackage(data(), new Map())).data.suppliers[0]!.name).toBe(
      "Cave Exemple",
    );
    expect(() => readSupplierPackage(zipSync({ "autre.txt": strToU8("x") }))).toThrow(SupplierPackageError);
    expect(() => readSupplierPackage(zipSync({ [PACKAGE_JSON]: strToU8("{pas du json") }))).toThrow(/abîmé/);
    const bad = {
      ...data(),
      offers: [
        {
          supplierKey: "s9",
          itemKey: "p1",
          supplierRef: null,
          label: null,
          priceHt: "1",
          contentQuantity: "1",
          contentUnit: "kg",
          priceDate: null,
          hidden: false,
          packLabel: null,
          orderPackSize: null,
        },
      ],
    };
    expect(() => readSupplierPackage(zipSync({ [PACKAGE_JSON]: strToU8(JSON.stringify(bad)) }))).toThrow(/abîmé/);
  });

  it("paliers de frais : montants illisibles ou seuils dans le désordre refusés dès la lecture (C13-224)", () => {
    const read = (deliveryFeeTiers: { from: string; fee: string }[]) => {
      const d = data();
      d.suppliers[0] = { ...d.suppliers[0]!, deliveryFeeMode: "tiers", deliveryFeePercent: null, deliveryFeeTiers };
      return readSupplierPackage(zipSync({ [PACKAGE_JSON]: strToU8(JSON.stringify(d)) })).data.suppliers[0]!;
    };
    const good = [
      { from: "0", fee: "15" },
      { from: "150.00", fee: "0.00" },
    ];
    expect(read(good).deliveryFeeTiers).toEqual(good);
    for (const bad of ["abc", "NaN", "Infinity", "-5", "", "1e9"]) {
      expect(() => read([{ from: bad, fee: "1" }])).toThrow(/modifié/);
      expect(() => read([{ from: "0", fee: bad }])).toThrow(/modifié/);
    }
    expect(() => read([...good].reverse())).toThrow(/modifié/);
  });
});
