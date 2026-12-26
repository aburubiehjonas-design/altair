import { beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { draftsToFinish } from "@/lib/services/purchasing/orders-lecture";
import { makeTenant, resetTestDatabase } from "./helpers";

// Accueil Achats (Jonas 19/12/2026 : « pourquoi 1 brouillon, j'ai rien ») : un bon ouvert sans produit n'est pas compté,
// un vrai brouillon est listé avec son fournisseur pour avoir un lien direct. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, tomate: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Brouillons");
  const co = await createCompany(A.ctx, { legalName: "Brouillons SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Brouillons" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeur Test", deliveryDays: [1, 2, 3, 4, 5, 6, 7] })).id;
  tomate = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food" })).id;
});

describe("brouillons à finir sur l'accueil Achats", () => {
  it("ignore un bon vide et liste un brouillon avec des produits", async () => {
    await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2030-01-10" });
    expect(await draftsToFinish(A.ctx, [est])).toEqual([]);
    const o = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2030-01-10" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2030-01-10",
      lines: [{ itemId: tomate, amount: "2", unitPriceHt: "3" }],
    });
    const d = await draftsToFinish(A.ctx, [est]);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ id: o, supplierName: "Primeur Test", establishmentId: est, lines: 1 });
  });
});
